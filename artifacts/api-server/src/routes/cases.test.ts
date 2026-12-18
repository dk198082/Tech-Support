/**
 * Case API route tests.
 *
 * The D365CRM pool is mocked at module level so the tests run without a live
 * database.  The mock maintains an in-memory array of cases (initialised from
 * seed data) and dispatches based on the SQL string, following the same
 * pattern as crm-d365db-pagination.test.ts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import { parseEmailTimestamp } from "../lib/email-utils";
import { MockEmailProvider, setEmailProvider } from "../lib/email-store";
import { activateLiveProvider, resetCrmProvider } from "../lib/crm-store";
import { insertCaseWithRecords } from "../lib/crm-d365db-cases";

// Mock the AI summariser so tests never make real OpenAI calls.
vi.mock("../lib/ai-summarizer", () => ({
  summariseEmail: vi.fn().mockResolvedValue({ prose: null, entities: null }),
  summariseLatestUpdate: vi.fn().mockResolvedValue("The customer confirmed receipt of the replacement part and is testing the fix."),
}));

// ---------------------------------------------------------------------------
// Seed rows in DB column format (snake_case)
// ---------------------------------------------------------------------------

function makeSeedRows() {
  return [
    {
      id: "CASE-1042",
      title: "Machine not powering on after firmware update",
      status: "In Progress",
      priority: "CRITICAL",
      sla_seconds_remaining: 45 * 60,
      category: "Hardware",
      assigned_to: "J. Martinez",
      created_at: "2023-10-24T00:00:00Z",
      resolved_at: null,
      resolved_in_minutes: null,
    },
    {
      id: "CASE-1038",
      title: "Login error for all users after SSO migration",
      status: "In Progress",
      priority: "HIGH",
      sla_seconds_remaining: 3 * 3600 + 20 * 60,
      category: "Authentication",
      assigned_to: "S. Nguyen",
      created_at: "2023-10-23T00:00:00Z",
      resolved_at: null,
      resolved_in_minutes: null,
    },
    {
      id: "CASE-1035",
      title: "Configuration drift causing intermittent 502 errors",
      status: "In Progress",
      priority: "MEDIUM",
      sla_seconds_remaining: 24 * 3600 + 4 * 3600,
      category: "Network / Infrastructure",
      assigned_to: "R. Okonkwo",
      created_at: "2023-10-22T00:00:00Z",
      resolved_at: null,
      resolved_in_minutes: null,
    },
    {
      id: "CASE-1031",
      title: "Software installation blocked by group policy",
      status: "In Progress",
      priority: "MEDIUM",
      sla_seconds_remaining: 2 * 24 * 3600,
      category: "Software",
      assigned_to: "J. Martinez",
      created_at: "2023-10-21T00:00:00Z",
      resolved_at: null,
      resolved_in_minutes: null,
    },
    {
      id: "CASE-1029",
      title: "Replacement parts request for failed PSU",
      status: "New/Unassigned",
      priority: "LOW",
      sla_seconds_remaining: 2 * 24 * 3600 + 6 * 3600,
      category: "Hardware",
      assigned_to: "Unassigned",
      created_at: "2023-10-20T00:00:00Z",
      resolved_at: null,
      resolved_in_minutes: null,
    },
    {
      id: "CASE-1025",
      title: "Training request: Advanced reporting module",
      status: "Pending Resolution",
      priority: "LOW",
      sla_seconds_remaining: 4 * 24 * 3600 + 2 * 3600,
      category: "Training",
      assigned_to: "P. Adams",
      created_at: "2023-10-18T00:00:00Z",
      resolved_at: null,
      resolved_in_minutes: null,
    },
    {
      id: "CASE-1021",
      title: "Firmware update deployment for edge devices",
      status: "In Progress",
      priority: "LOW",
      sla_seconds_remaining: 5 * 24 * 3600 + 3600,
      category: "Firmware",
      assigned_to: "T. Osei",
      created_at: "2023-10-17T00:00:00Z",
      resolved_at: null,
      resolved_in_minutes: null,
    },
    {
      id: "CASE-1018",
      title: "General query: Billing cycle clarification",
      status: "Closed",
      priority: "LOW",
      sla_seconds_remaining: 6 * 24 * 3600,
      category: "Billing",
      assigned_to: "J. Martinez",
      created_at: "2023-10-15T00:00:00Z",
      resolved_at: "2023-10-15T02:30:00Z",
      resolved_in_minutes: 150,
    },
  ];
}

// ---------------------------------------------------------------------------
// Mock pool — smart dispatcher on SQL content
// ---------------------------------------------------------------------------

type MockRow = Record<string, unknown>;
let mockCases: MockRow[] = makeSeedRows();
let mockLogRows: MockRow[] = [];
let mockContacts: MockRow[] = [];
let mockAssets: MockRow[] = [];

/** Extract numeric suffix from CASE-NNNN id for ordering (mirrors real DB sort). */
function numericCaseId(id: unknown): number {
  const m = String(id).match(/(\d+)$/);
  return m ? parseInt(m[1], 10) : 0;
}

function mockQuery(sql: string, params?: unknown[]) {
  const s = sql.trim();

  // ── case log — check before techdesk_case patterns to avoid false matches
  if (s.includes("techdesk_case_log")) {
    if (s.includes("INSERT INTO")) {
      const [id, case_id, type, actor, timestamp, description] = params as string[];
      const row = { id, case_id, type, actor, timestamp, description };
      mockLogRows.push(row);
      return Promise.resolve({ rows: [row] });
    }
    return Promise.resolve({ rows: mockLogRows });
  }

  // ── list all cases — SELECT with ORDER BY, no WHERE id, no UPDATE, no INSERT
  if (s.includes("ORDER BY") && !s.includes("WHERE id = $1") && !s.includes("UPDATE") && !s.includes("INSERT")) {
    const sorted = [...mockCases].sort((a, b) => numericCaseId(b["id"]) - numericCaseId(a["id"]));
    return Promise.resolve({ rows: sorted });
  }

  // ── get by ID (SELECT ... WHERE id = $1 LIMIT 1)
  if (s.includes("FROM crm.techdesk_case") && s.includes("WHERE id = $1") && s.includes("LIMIT 1")) {
    const id = params?.[0];
    const found = mockCases.find(c => c["id"] === id);
    return Promise.resolve({ rows: found ? [found] : [] });
  }

  // ── resolve case (UPDATE with resolved_at)
  if (s.includes("UPDATE") && s.includes("resolved_at")) {
    const values = params as unknown[];
    const hasResolutionData = s.includes("resolution_data = $3");
    const reservesEmail = s.includes("resolution_email_status = 'claimed'");
    const [category, resolvedInMinutes] = values as [string, number];
    const id = values[reservesEmail ? 4 : hasResolutionData ? 3 : 2] as string;
    const idx = mockCases.findIndex(c => c["id"] === id);
    if (idx === -1) return Promise.resolve({ rows: [] });
    const current = mockCases[idx];
    if (current["status"] === "Closed"
      || (reservesEmail
        ? current["resolution_email_status"] != null && current["resolution_email_status"] !== "failed"
        : current["resolution_email_status"] != null)) return Promise.resolve({ rows: [] });
    mockCases[idx] = {
      ...mockCases[idx],
      category,
      resolved_at: "Oct 24, 2023 09:00 AM",
      resolved_in_minutes: resolvedInMinutes,
      ...(hasResolutionData
        ? {
            resolution_data: JSON.parse(values[2] as string),
            status: JSON.parse(values[2] as string).type === "confirmed" ? "Closed" : "Pending Resolution",
          }
        : {}),
      ...(reservesEmail ? {
        resolution_email_status: "claimed",
        resolution_email_hash: values[3],
        resolution_email_error: null,
      } : {}),
    };
    return Promise.resolve({ rows: [mockCases[idx]] });
  }

  // ── resolution email claim / delivery CAS
  if (s.startsWith("UPDATE") && s.includes("SET resolution_email_status = 'claimed'")) {
    const [id, hash] = params as [string, string];
    const row = mockCases.find(c => c["id"] === id);
    if (row && row["status"] === "Pending Resolution" && row["resolution_email_status"] == null) {
      row["resolution_email_status"] = "claimed";
      row["resolution_email_hash"] = hash;
      row["resolution_email_error"] = null;
      return Promise.resolve({ rows: [{ resolution_email_status: "claimed" }] });
    }
    return Promise.resolve({ rows: [] });
  }
  if (s.startsWith("SELECT") && s.includes("resolution_email_status")) {
    const row = mockCases.find(c => c["id"] === params?.[0]);
    return Promise.resolve({ rows: row ? [{
      resolution_email_status: row["resolution_email_status"] ?? null,
      resolution_email_hash: row["resolution_email_hash"] ?? null,
    }] : [] });
  }
  if (s.startsWith("UPDATE") && s.includes("resolution_email_status = 'sent'")) {
    const [id, hash] = params as [string, string];
    const row = mockCases.find(c => c["id"] === id);
    if (row && row["resolution_email_status"] === "claimed" && row["resolution_email_hash"] === hash) {
      row["resolution_email_status"] = "sent";
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  }
  if (s.startsWith("UPDATE") && s.includes("resolution_email_status = CASE")) {
    const [id, hash, unknown, error] = params as [string, string, boolean, string];
    const row = mockCases.find(c => c["id"] === id);
    if (row && row["resolution_email_status"] === "claimed" && row["resolution_email_hash"] === hash) {
      row["resolution_email_status"] = unknown ? "unknown" : "failed";
      row["resolution_email_hash"] = hash;
      row["resolution_email_error"] = error;
    }
    return Promise.resolve({ rows: [] });
  }

  // ── patch case (UPDATE status / assigned_to) — no resolved_at
  if (s.startsWith("UPDATE") && s.includes("techdesk_case")) {
    // Last param is always the WHERE id value
    const id = (params as unknown[])[params!.length - 1];
    const idx = mockCases.findIndex(c => c["id"] === id);
    if (idx === -1) return Promise.resolve({ rows: [] });

    const valueFor = (column: string): unknown => {
      const match = s.match(new RegExp(`${column}\\s*=\\s*\\$(\\d+)`));
      return match ? (params as unknown[])[Number(match[1]) - 1] : undefined;
    };
    const hasStatus = s.includes("status =");
    const hasOwner = s.includes("owner =");
    const hasAssignee = s.includes("assigned_to =");
    const hasNextActionBy = s.includes("next_action_by =");
    const hasAiSummary = s.includes("ai_summary =");
    const hasLatestUpdate = s.includes("latest_update =");

    const patchableColumns = [
      "account_id",
      "contact_id",
      "asset_id",
      "priority",
      "status",
      "category",
      "owner",
      "assigned_to",
      "next_action_by",
    ];
    const persistedPatch = Object.fromEntries(
      patchableColumns
        .map(column => [column, valueFor(column)] as const)
        .filter((entry): entry is readonly [string, {} | null] => entry[1] !== undefined),
    );
    mockCases[idx] = { ...mockCases[idx], ...persistedPatch };
    if (
      s.includes("status = CASE WHEN status IN ('New/Unassigned', 'Assigned') THEN 'In Progress' ELSE status END")
      && mockCases[idx]["status"] === "New/Unassigned"
      && mockCases[idx]["assigned_to"] !== "Unassigned"
    ) {
      mockCases[idx]["status"] = "In Progress";
    }
    if (hasAiSummary) {
      mockCases[idx] = {
        ...mockCases[idx],
        ai_summary: (params as unknown[])[0] as string,
        ai_summary_is_manual: s.includes("ai_summary_is_manual = TRUE"),
      };
    }
    if (hasLatestUpdate) {
      const sourceEmailId = (params as unknown[])[1] as string | null;
      const sourceEmailTimestamp = (params as unknown[])[2] as string | null;
      const sourceEmailAt = typeof sourceEmailTimestamp === "string"
        ? new Date(parseEmailTimestamp(sourceEmailTimestamp)).toISOString()
        : null;
      const isManualUpdate = s.includes("latest_update_is_manual = TRUE");
      const isNewerThanManual = !mockCases[idx]["latest_update_is_manual"] ||
        (
          mockCases[idx]["latest_update_email_id"] !== sourceEmailId &&
          typeof sourceEmailAt === "string" &&
          typeof mockCases[idx]["latest_update_email_at"] === "string" &&
          sourceEmailAt > mockCases[idx]["latest_update_email_at"]
        );
      if (!isManualUpdate && !isNewerThanManual) {
        return Promise.resolve({ rows: [] });
      }
      mockCases[idx] = {
        ...mockCases[idx],
        latest_update: (params as unknown[])[0] as string,
        latest_update_is_manual: isManualUpdate,
        latest_update_email_id: sourceEmailId,
        latest_update_email_at: sourceEmailAt,
      };
    }
    if (s.includes("resolution_data = NULL")) {
      mockCases[idx]["resolution_data"] = null;
    }

    return Promise.resolve({ rows: [mockCases[idx]] });
  }

  // ── update latest_update field — new summarise-latest endpoint
  if (s.includes("latest_update") && s.includes("UPDATE")) {
    const [, id] = params as [string, string];
    const found = mockCases.find(c => c["id"] === id);
    if (!found) return Promise.resolve({ rows: [] });
    found["latest_update"] = (params as [string, string])[0];
    return Promise.resolve({ rows: [found] });
  }

  // ── transaction control and advisory lock — no-ops in mock
  if (s === "BEGIN" || s === "COMMIT" || s === "ROLLBACK" || s.includes("pg_advisory_xact_lock")) {
    return Promise.resolve({ rows: [] });
  }

  if (s.includes("WHERE source_email_key = $1")) {
    const found = mockCases.find(c => c["source_email_key"] === params?.[0]);
    return Promise.resolve({ rows: found ? [found] : [] });
  }

  if (s.includes("FROM crm.techdesk_contact") && s.includes("WHERE id = $1")) {
    const found = mockContacts.find(c => c["id"] === params?.[0]);
    return Promise.resolve({ rows: found ? [found] : [] });
  }

  if (s.includes("FROM crm.techdesk_asset") && s.includes("WHERE id = $1")) {
    const found = mockAssets.find(c => c["id"] === params?.[0]);
    return Promise.resolve({ rows: found ? [found] : [] });
  }

  if (s.includes("INSERT INTO") && s.includes("techdesk_contact")) {
    const [accountId, name, phone, email] = params as string[];
    const row = {
      id: `td-contact-${mockContacts.length + 1}`,
      account_id: accountId,
      name,
      phone,
      email,
    };
    mockContacts.push(row);
    return Promise.resolve({ rows: [row] });
  }

  if (s.includes("INSERT INTO") && s.includes("techdesk_asset")) {
    const [accountId, name, serialNumber] = params as string[];
    const row = {
      id: `td-asset-${mockAssets.length + 1}`,
      account_id: accountId,
      name,
      serial_number: serialNumber,
    };
    mockAssets.push(row);
    return Promise.resolve({ rows: [row] });
  }

  // ── insert case (CTE + INSERT INTO)
  if (s.includes("INSERT INTO") && s.includes("techdesk_case")) {
    const p = params as unknown[];
    const createdAt = new Date("2023-10-24T09:00:00");
    const nextActionDue = new Date(createdAt.getTime() + Number(p[5]) * 1_000);
    const pad = (value: number) => String(value).padStart(2, "0");
    const maxId = mockCases.reduce((m, c) => Math.max(m, numericCaseId(c["id"])), 1042);
    const newRow: MockRow = {
      id: `CASE-${String(maxId + 1).padStart(5, "0")}`,
      title: p[0],
      account_id: p[1],
      contact_id: p[2],
      asset_id: p[3] ?? null,
      priority: p[4],
      status: "New/Unassigned",
      sla_seconds_remaining: p[5],
      next_action_by: `${nextActionDue.getFullYear()}-${pad(nextActionDue.getMonth() + 1)}-${pad(nextActionDue.getDate())}T${pad(nextActionDue.getHours())}:${pad(nextActionDue.getMinutes())}`,
      category: p[7],
      description: p[8],
      owner: p[9] ?? "Unassigned",
      assigned_to: p[10] ?? "Unassigned",
      source_email_key: p[12] ?? null,
      created_at: "Oct 24, 2023 09:00 AM",
      modified_at: "Oct 24, 2023 09:00 AM",
      resolved_at: null,
      resolved_in_minutes: null,
    };
    mockCases.unshift(newRow);
    return Promise.resolve({ rows: [newRow] });
  }

  return Promise.resolve({ rows: [] });
}

function makeMockPool() {
  const client = {
    query: vi.fn((sql: string, params?: unknown[]) => mockQuery(sql, params)),
    release: vi.fn(),
  };
  return {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn((sql: string, params?: unknown[]) => mockQuery(sql, params)),
    _client: client,
  };
}

let currentPool: ReturnType<typeof makeMockPool> | null = null;

vi.mock("../lib/d365crm-db", () => ({
  getD365CrmPool: () => currentPool,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockCases = makeSeedRows();
  mockLogRows = [];
  mockContacts = [];
  mockAssets = [];
  currentPool = makeMockPool();
  activateLiveProvider({
    source: "live",
    importedAt: null,
    listAccounts: () => [],
    listContacts: () => mockContacts as any,
    listAssets: () => [],
    listServiceLocations: () => [],
  });
  // App startup may select Graph when workspace credentials are available.
  // These case-route tests need deterministic, case-owned email records.
  setEmailProvider(new MockEmailProvider());
});

afterEach(() => {
  currentPool = null;
  resetCrmProvider();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// GET /api/stats
// ---------------------------------------------------------------------------

describe("GET /api/stats", () => {
  it("returns 200 with all required fields", async () => {
    const res = await request(app).get("/api/stats");
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("byStatus");
    expect(res.body).toHaveProperty("slaBreaches");
    expect(res.body).toHaveProperty("byAssignee");
    expect(res.body).toHaveProperty("mttrByCategory");
    expect(res.body).toHaveProperty("weeklyCaseVolume");
    expect(res.body).toHaveProperty("kbArticlesThisWeek");
    expect(res.body).toHaveProperty("overallAvgMttrMinutes");
    expect(res.body).toHaveProperty("lastUpdated");
  });

  it("counts each status correctly from seed data", async () => {
    const res = await request(app).get("/api/stats");
    expect(res.status).toBe(200);
    // Seed has 5 × In Progress, 1 × New/Unassigned,
    // 1 × Pending Resolution, 1 × Closed
    const { byStatus } = res.body as { byStatus: Record<string, number> };
    expect(byStatus["In Progress"]).toBe(5);
    expect(byStatus["Closed"]).toBe(1);
    expect(byStatus["New/Unassigned"]).toBe(1);
  });

  it("includes CASE-1042 in slaBreaches (45 min remaining)", async () => {
    const res = await request(app).get("/api/stats");
    expect(res.status).toBe(200);
    const breaches = res.body.slaBreaches as Array<{ caseId: string }>;
    expect(breaches.some((b) => b.caseId === "CASE-1042")).toBe(true);
  });

  it("excludes Closed cases from slaBreaches even when slaSecondsRemaining < 3600", async () => {
    // CASE-1018 is Closed — should never appear in breach list
    const res = await request(app).get("/api/stats");
    const breaches = res.body.slaBreaches as Array<{ caseId: string }>;
    expect(breaches.some((b) => b.caseId === "CASE-1018")).toBe(false);
  });

  it("does not include a case with exactly 3600s remaining in slaBreaches", async () => {
    // seed CASE-1038 has 3*3600+20*60 > 3600 so already excluded
    // CASE-1042 has 45*60 = 2700 < 3600 so it IS included — confirms the strict-less-than filter
    const res = await request(app).get("/api/stats");
    const breaches = res.body.slaBreaches as Array<{ caseId: string; slaSecondsRemaining: number }>;
    for (const b of breaches) {
      expect(b.slaSecondsRemaining).toBeLessThan(3600);
    }
  });

  it("counts open cases per assignee correctly", async () => {
    const res = await request(app).get("/api/stats");
    const { byAssignee } = res.body as { byAssignee: Record<string, number> };
    // J. Martinez has CASE-1042 and CASE-1031 (both In Progress)
    // CASE-1018 is Closed so it is excluded → 2 open
    expect(byAssignee["J. Martinez"]).toBe(2);
  });

  it("excludes Closed cases from byAssignee counts", async () => {
    const res = await request(app).get("/api/stats");
    const { byAssignee } = res.body as { byAssignee: Record<string, number> };
    // If Closed cases were counted, J.Martinez would be 3 (1042, 1031, 1018)
    expect(byAssignee["J. Martinez"]).toBeLessThanOrEqual(2);
  });

  it("returns overallAvgMttrMinutes > 0", async () => {
    const res = await request(app).get("/api/stats");
    expect(res.body.overallAvgMttrMinutes).toBeGreaterThan(0);
  });

  it("returns 12 ordered weeks of opened, closed, and end-of-week backlog counts", async () => {
    const res = await request(app).get("/api/stats");
    expect(res.status).toBe(200);
    const weekly = res.body.weeklyCaseVolume as Array<{
      weekStart: string;
      opened: number;
      closed: number;
      openBacklog: number;
    }>;

    expect(weekly).toHaveLength(12);
    expect(weekly.every(point =>
      Number.isInteger(point.opened) &&
      Number.isInteger(point.closed) &&
      Number.isInteger(point.openBacklog),
    )).toBe(true);
    expect(weekly.map(point => new Date(point.weekStart).getTime())).toEqual(
      [...weekly]
        .map(point => new Date(point.weekStart).getTime())
        .sort((a, b) => a - b),
    );
    expect(weekly.at(-1)).toMatchObject({
      opened: 2,
      closed: 0,
      openBacklog: 7,
    });
    expect(weekly.at(-2)).toMatchObject({
      opened: 5,
      closed: 0,
      openBacklog: 5,
    });
    expect(weekly.at(-3)).toMatchObject({
      opened: 1,
      closed: 1,
      openBacklog: 0,
    });
  });

  it("reflects a status change after PATCH", async () => {
    // Change CASE-1042 from 'In Progress' to 'Closed'
    await request(app)
      .patch("/api/cases/CASE-1042")
      .send({ status: "Closed" })
      .expect(200);

    const res = await request(app).get("/api/stats");
    const { byStatus } = res.body as { byStatus: Record<string, number> };
    expect(byStatus["Closed"]).toBe(2);
    expect(byStatus["In Progress"]).toBe(4);
  });

  it("removes case from slaBreaches after it is closed", async () => {
    await request(app)
      .patch("/api/cases/CASE-1042")
      .send({ status: "Closed" })
      .expect(200);

    const res = await request(app).get("/api/stats");
    const breaches = res.body.slaBreaches as Array<{ caseId: string }>;
    expect(breaches.some((b) => b.caseId === "CASE-1042")).toBe(false);
  });

  it("returns kbArticlesThisWeek as a non-negative integer", async () => {
    const res = await request(app).get("/api/stats");
    expect(typeof res.body.kbArticlesThisWeek).toBe("number");
    expect(res.body.kbArticlesThisWeek).toBeGreaterThanOrEqual(0);
  });
});

// ---------------------------------------------------------------------------
// PATCH /api/cases/:caseId
// ---------------------------------------------------------------------------

describe("asset customer precedence", () => {
  it.each(["create", "edit"])("persists the asset's customer when agents %s a case", async operation => {
    activateLiveProvider({
      source: "live", importedAt: null,
      listAccounts: () => [{ id: "account-001", name: "Inferred Customer" }, { id: "account-002", name: "Asset Customer" }],
      listContacts: () => [{ id: "contact-001", accountId: "account-001", name: "Other Customer Contact", phone: "" }],
      listAssets: () => [{ id: "asset-002", accountId: "account-002", name: "Machine B", serialNumber: "SN-B" }],
      listServiceLocations: () => [],
    });
    const selection = { accountId: "account-001", contactId: "contact-001", assetId: "asset-002" };
    const changed = operation === "create"
      ? await request(app).post("/api/cases").send({ title: "Asset-selected customer", ...selection })
      : await request(app).patch("/api/cases/CASE-1042").send(selection);
    expect(changed.status).toBe(operation === "create" ? 201 : 200);
    expect(changed.body.accountId).toBe("account-002");
    expect(changed.body.contactId).toBeNull();
    const fetched = await request(app).get(`/api/cases/${operation === "create" ? changed.body.caseId : "CASE-1042"}`);
    expect(fetched.body).toMatchObject({ accountId: "account-002", assetId: "asset-002", contactId: null });
  });
});

describe("PATCH /api/cases/:caseId", () => {
  it("persists every editable case field and returns the same values after a fresh fetch", async () => {
    const edits = {
      accountId: "account-002",
      contactId: "contact-002",
      assetId: null,
      priority: "HIGH",
      status: "Solution Identified",
      category: "Configuration",
      owner: "owner@example.com",
      assignedTo: "assignee@example.com",
      nextActionBy: "2026-09-03T14:30",
    };

    const updated = await request(app)
      .patch("/api/cases/CASE-1042")
      .send(edits);
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ caseId: "CASE-1042", ...edits });

    const reloaded = await request(app).get("/api/cases/CASE-1042");
    expect(reloaded.status).toBe(200);
    expect(reloaded.body).toMatchObject({
      id: "CASE-1042",
      ...edits,
    });
  });

  it("updates priority and returns the updated record", async () => {
    const res = await request(app)
      .patch("/api/cases/CASE-1042")
      .send({ priority: "CRITICAL" });
    expect(res.status).toBe(200);
    expect(res.body.caseId).toBe("CASE-1042");
    expect(res.body.priority).toBe("CRITICAL");
  });

  it("updates status and returns the updated record", async () => {
    const res = await request(app)
      .patch("/api/cases/CASE-1042")
      .send({ status: "Closed" });
    expect(res.status).toBe(200);
    expect(res.body.caseId).toBe("CASE-1042");
    expect(res.body.status).toBe("Closed");
  });

  it("updates assignedTo and returns the updated record", async () => {
    const res = await request(app)
      .patch("/api/cases/CASE-1029")
      .send({ assignedTo: "J. Martinez" });
    expect(res.status).toBe(200);
    expect(res.body.assignedTo).toBe("J. Martinez");
    expect(res.body.status).toBe("In Progress");
  });

  it("updates owner and returns the updated owner", async () => {
    const res = await request(app)
      .patch("/api/cases/CASE-1042")
      .send({ owner: "Bobby Tait" });
    expect(res.status).toBe(200);
    expect(res.body.caseId).toBe("CASE-1042");
    expect(res.body.owner).toBe("Bobby Tait");
  });

  it("updates nextActionBy and returns it in the response", async () => {
    const value = "2026-09-01T10:00";
    const res = await request(app)
      .patch("/api/cases/CASE-1035")
      .send({ nextActionBy: value });
    expect(res.status).toBe(200);
    expect(res.body.caseId).toBe("CASE-1035");
    expect(res.body.nextActionBy).toBe(value);
  });

  it("persists a manually edited AI Summary", async () => {
    const value = "Agent-corrected intake context.";
    const res = await request(app)
      .patch("/api/cases/CASE-1042")
      .send({ aiSummary: value });

    expect(res.status).toBe(200);
    expect(res.body.aiSummary).toBe(value);
    const reloaded = await request(app).get("/api/cases/CASE-1042");
    expect(reloaded.body.aiSummary).toBe(value);
    expect(mockLogRows).toContainEqual(expect.objectContaining({
      case_id: "CASE-1042",
      type: "system",
      description: "Case Summary updated.",
    }));
  });

  it("persists a manually edited Latest Update with its source email", async () => {
    const value = "Agent-confirmed next step is a remote diagnostic session.";
    const res = await request(app)
      .patch("/api/cases/CASE-1042")
      .send({
        latestUpdate: value,
        latestUpdateEmailId: "message-1042",
        latestUpdateEmailAt: "2026-08-20T12:00:00.000Z",
      });

    expect(res.status).toBe(200);
    expect(res.body.latestUpdate).toBe(value);
    expect(res.body.latestUpdateIsManual).toBe(true);
    expect(res.body.latestUpdateEmailId).toBe("message-1042");
    expect(res.body.latestUpdateEmailAt).toBe("2026-08-20T12:00:00.000Z");
    const reloaded = await request(app).get("/api/cases/CASE-1042");
    expect(reloaded.body.latestUpdate).toBe(value);
    expect(reloaded.body.latestUpdateIsManual).toBe(true);
    expect(mockLogRows).toHaveLength(0);
  });

  it("lets a newer AI-generated update replace an earlier manual Latest Update", async () => {
    await request(app)
      .patch("/api/cases/CASE-1042")
      .send({
        latestUpdate: "Agent wording for the previous email.",
        latestUpdateEmailId: "e2",
        latestUpdateEmailAt: "Oct 24, 2023 10:30 AM",
      })
      .expect(200);

    const generated = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({
        subject: "New diagnostic result",
        body: "The customer uploaded the requested log bundle for analysis.",
        emailId: "e3",
        emailTimestamp: "Oct 25, 2023 08:30 AM",
      })
      .expect(200);

    const reloaded = await request(app).get("/api/cases/CASE-1042");
    expect(reloaded.body.latestUpdate).toBe(generated.body.latestUpdate);
    expect(reloaded.body.latestUpdateIsManual).toBe(false);
    expect(reloaded.body.latestUpdateEmailId).toBe("e3");
    expect(reloaded.body.latestUpdateEmailAt).toBe("2023-10-25T08:30:00.000Z");
  });

  it("does not let an older email overwrite a manual Latest Update", async () => {
    await request(app)
      .patch("/api/cases/CASE-1042")
      .send({
        latestUpdate: "Agent wording for the newest email.",
        latestUpdateEmailId: "e3",
        latestUpdateEmailAt: "Oct 25, 2023 08:30 AM",
      })
      .expect(200);

    const stale = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({
        subject: "Earlier update",
        body: "This email arrived before the agent's manual update.",
        emailId: "e2",
        emailTimestamp: "Oct 24, 2023 10:30 AM",
      })
      .expect(200);

    expect(stale.body.applied).toBe(false);
    const reloaded = await request(app).get("/api/cases/CASE-1042");
    expect(reloaded.body.latestUpdate).toBe("Agent wording for the newest email.");
    expect(reloaded.body.latestUpdateIsManual).toBe(true);
    expect(mockLogRows).toHaveLength(0);
  });

  it("compares cockpit display timestamps chronologically", async () => {
    await request(app)
      .patch("/api/cases/CASE-1042")
      .send({
        latestUpdate: "Agent wording for the 2:00 PM email.",
        latestUpdateEmailId: "e2",
        latestUpdateEmailAt: "Oct 24, 2023 10:30 AM",
      })
      .expect(200);

    const generated = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({
        subject: "Later update",
        body: "The customer sent a message one hour after the manual update.",
        emailId: "e3",
        emailTimestamp: "Oct 25, 2023 08:30 AM",
      })
      .expect(200);

    expect(generated.body.applied).toBe(true);
    const reloaded = await request(app).get("/api/cases/CASE-1042");
    expect(reloaded.body.latestUpdateIsManual).toBe(false);
    expect(reloaded.body.latestUpdateEmailAt).toMatch(/T.*Z$/);
  });

  it("rejects an email ID that is not part of the target case", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({
        subject: "Unrelated case update",
        body: "This must not replace the active case update.",
        emailId: "not-a-case-email",
        emailTimestamp: "Oct 25, 2023 08:30 AM",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/does not belong/i);
    expect(aiSummarizer.summariseLatestUpdate).not.toHaveBeenCalled();
  });

  it("rejects a forged timestamp instead of treating a case email as newer", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({
        subject: "Forged later update",
        body: "The browser must not be able to promote this message.",
        emailId: "e2",
        emailTimestamp: "2099-01-01T00:00:00.000Z",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/does not match/i);
    expect(aiSummarizer.summariseLatestUpdate).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown case ID", async () => {
    const res = await request(app)
      .patch("/api/cases/CASE-9999")
      .send({ status: "Closed" });
    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty("error");
  });

  it("accepts an empty patch body without error", async () => {
    const res = await request(app)
      .patch("/api/cases/CASE-1042")
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.caseId).toBe("CASE-1042");
  });
});

// ---------------------------------------------------------------------------
// GET /api/cases — list all cases
// ---------------------------------------------------------------------------

describe("GET /api/cases", () => {
  it("returns 200 with an array of cases", async () => {
    const res = await request(app).get("/api/cases");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(8); // 8 seed rows
  });

  it("includes all required fields on each case", async () => {
    const res = await request(app).get("/api/cases");
    const first = res.body[0] as Record<string, unknown>;
    expect(first).toHaveProperty("id");
    expect(first).toHaveProperty("title");
    expect(first).toHaveProperty("status");
    expect(first).toHaveProperty("priority");
    expect(first).toHaveProperty("slaSecondsRemaining");
    expect(first).toHaveProperty("category");
    expect(first).toHaveProperty("assignedTo");
  });

  it("returns cases ordered newest first (CASE-1042 first)", async () => {
    const res = await request(app).get("/api/cases");
    expect(res.body[0].id).toBe("CASE-1042");
  });

  it("returns 503 when the DB pool is unavailable", async () => {
    currentPool = null;
    const res = await request(app).get("/api/cases");
    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty("error");
  });
});

// ---------------------------------------------------------------------------
// GET /api/cases/:caseId — fetch a single case
// ---------------------------------------------------------------------------

describe("GET /api/cases/:caseId", () => {
  it("returns 200 with the correct case for a known ID", async () => {
    const res = await request(app).get("/api/cases/CASE-1042");
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("CASE-1042");
    expect(res.body.priority).toBe("CRITICAL");
    expect(res.body.assignedTo).toBe("J. Martinez");
  });

  it("returns 404 for an unknown case ID", async () => {
    const res = await request(app).get("/api/cases/CASE-9999");
    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty("error");
  });

  it("returns 503 when the DB pool is unavailable", async () => {
    currentPool = null;
    const res = await request(app).get("/api/cases/CASE-1042");
    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty("error");
  });
});

// ---------------------------------------------------------------------------
// POST /api/cases — manual case creation
// ---------------------------------------------------------------------------

describe("POST /api/cases", () => {
  it("creates a case with only title and account", async () => {
    const res = await request(app)
      .post("/api/cases")
      .send({
        title: "Case without a known contact",
        accountId: "account-001",
      });

    expect(res.status).toBe(201);
    expect(res.body.title).toBe("Case without a known contact");
    expect(res.body.accountId).toBe("account-001");
    expect(res.body.contactId).toBeNull();
    expect(res.body.priority).toBe("MEDIUM");
    expect(res.body.category).toBe("Other");
    expect(res.body.description).toBe("");

    const insertSql = currentPool!._client.query.mock.calls
      .map(([sql]) => String(sql))
      .find(sql => sql.includes("INSERT INTO") && sql.includes("techdesk_case"));
    expect(insertSql).toContain("$7::double precision");

    const reloaded = await request(app).get(`/api/cases/${res.body.caseId}`);
    expect(reloaded.status).toBe(200);
    expect(reloaded.body.nextActionBy).toBe("2023-10-25T09:00");
  });

  it("persists Assigned To and the independent next-action person", async () => {
    const res = await request(app)
      .post("/api/cases")
      .send({
        title: "Case with explicit responsibility",
        accountId: "account-001",
        owner: "owner@example.com",
        assignedTo: "next-action@example.com",
      });

    expect(res.status).toBe(201);
    expect(res.body.owner).toBe("owner@example.com");
    expect(res.body.assignedTo).toBe("next-action@example.com");

    const reloaded = await request(app).get(`/api/cases/${res.body.caseId}`);
    expect(reloaded.status).toBe(200);
    expect(reloaded.body.owner).toBe("owner@example.com");
    expect(reloaded.body.assignedTo).toBe("next-action@example.com");
  });

  it("creates a contact and asset in the same transaction as the case", async () => {
    const res = await request(app)
      .post("/api/cases")
      .send({
        title: "Case with new records",
        accountId: "account-001",
        newContact: {
          accountId: "account-001",
          name: "Jordan Lee",
          phone: "+1 555 0100",
          email: "jordan@example.com",
        },
        newAsset: {
          accountId: "account-001",
          name: "Model 5ST",
          serialNumber: "SN-12345",
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.contact).toMatchObject({ id: "td-contact-1", name: "Jordan Lee" });
    expect(res.body.asset).toMatchObject({ id: "td-asset-1", name: "Model 5ST" });
    expect(res.body.contactId).toBe("td-contact-1");
    expect(res.body.assetId).toBe("td-asset-1");

    const statements = currentPool!._client.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(statements.indexOf("BEGIN")).toBeLessThan(statements.findIndex(sql => sql.includes("techdesk_contact")));
    expect(statements.findIndex(sql => sql.includes("techdesk_case"))).toBeLessThan(statements.indexOf("COMMIT"));
  });

  it("rolls back new records when case insertion fails", async () => {
    const pool = currentPool!;
    const originalQuery = pool._client.query;
    pool._client.query = vi.fn((sql: string, params?: unknown[]) => {
      if (String(sql).includes("INSERT INTO") && String(sql).includes("techdesk_case")) {
        return Promise.reject(new Error("case insert failed"));
      }
      return originalQuery(sql, params);
    });

    const res = await request(app)
      .post("/api/cases")
      .send({
        title: "Failing atomic case",
        accountId: "account-001",
        newContact: { accountId: "account-001", name: "Unused Contact" },
        newAsset: { accountId: "account-001", name: "Unused Asset", serialNumber: "SN-FAIL" },
      });

    expect(res.status).toBe(503);
    expect(pool._client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(pool._client.query).not.toHaveBeenCalledWith("COMMIT");
  });
});

describe("atomic case creation retries", () => {
  it("returns the existing linked records without inserting duplicates", async () => {
    const input = {
      title: "Retried intake",
      accountId: "account-001",
      contactId: null,
      assetId: null,
      priority: "MEDIUM",
      category: "Other",
      description: "Retry after downstream failure",
      sourceEmailKey: "support:message-1",
      newContact: { accountId: "account-001", name: "Jordan Lee" },
      newAsset: { accountId: "account-001", name: "Model 5ST", serialNumber: "SN-12345" },
    };

    const first = await insertCaseWithRecords(input);
    const second = await insertCaseWithRecords(input);

    expect(second.case.id).toBe(first.case.id);
    expect(second.contact?.id).toBe(first.case.contactId);
    expect(second.asset?.id).toBe(first.case.assetId);
    expect(mockContacts).toHaveLength(1);
    expect(mockAssets).toHaveLength(1);
    const contactInserts = currentPool!._client.query.mock.calls
      .filter(([sql]) => String(sql).includes("INSERT INTO") && String(sql).includes("techdesk_contact"));
    const assetInserts = currentPool!._client.query.mock.calls
      .filter(([sql]) => String(sql).includes("INSERT INTO") && String(sql).includes("techdesk_asset"));
    expect(contactInserts).toHaveLength(1);
    expect(assetInserts).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// GET /api/cases/:caseId/log — case activity log
// ---------------------------------------------------------------------------

describe("GET /api/cases/:caseId/log", () => {
  it("returns 200 with an empty array when no log entries exist", async () => {
    const res = await request(app).get("/api/cases/CASE-1042/log");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(0);
  });

  it("returns log entries with correct shape when the DB has rows", async () => {
    // Override the mock to return a sample log row for CASE-1042
    const pool = currentPool!;
    const originalQuery = pool._client.query;
    pool._client.query = vi.fn((sql: string, params?: unknown[]) => {
      if (String(sql).includes("techdesk_case_log")) {
        return Promise.resolve({
          rows: [
            {
              id: "log-001",
              case_id: "CASE-1042",
              type: "note",
              actor: "J. Martinez",
              timestamp: "2023-10-24T10:00:00Z",
              description: "Initial investigation started",
            },
          ],
        });
      }
      return originalQuery.call(pool._client, sql, params);
    }) as typeof originalQuery;

    const res = await request(app).get("/api/cases/CASE-1042/log");
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    const entry = res.body[0] as Record<string, unknown>;
    expect(entry.id).toBe("log-001");
    expect(entry.caseId).toBe("CASE-1042");
    expect(entry.type).toBe("note");
    expect(entry.actor).toBe("J. Martinez");
    expect(entry).toHaveProperty("timestamp");
    expect(entry).toHaveProperty("description");
  });

  it("returns mixed legacy timestamps newest first", async () => {
    mockLogRows = [
      {
        id: "log-old",
        case_id: "CASE-1042",
        type: "note",
        actor: "Agent",
        timestamp: "Aug 20, 2026 9:15 AM",
        description: "Older note",
      },
      {
        id: "log-new",
        case_id: "CASE-1042",
        type: "system",
        actor: "AI",
        timestamp: "2026-08-21T14:30:00.000Z",
        description: "Newer update",
      },
    ];

    const res = await request(app).get("/api/cases/CASE-1042/log");
    expect(res.status).toBe(200);
    expect(res.body.map((entry: { id: string }) => entry.id)).toEqual(["log-new", "log-old"]);
  });

  it("uses an epoch embedded in a legacy log ID instead of treating Today as current", async () => {
    mockLogRows = [
      {
        id: "legacy-1787149373150",
        case_id: "CASE-1042",
        type: "system",
        actor: "Agent",
        timestamp: "Today 7:52 PM",
        description: "Historical entry",
      },
      {
        id: "log-CASE-1042-1787769896898",
        case_id: "CASE-1042",
        type: "system",
        actor: "Agent",
        timestamp: "2026-08-26T18:44:56.898Z",
        description: "Current summary edit",
      },
    ];

    const res = await request(app).get("/api/cases/CASE-1042/log");
    expect(res.status).toBe(200);
    expect(res.body.map((entry: { id: string }) => entry.id)).toEqual([
      "log-CASE-1042-1787769896898",
      "legacy-1787149373150",
    ]);
  });

  it("returns 503 when the DB pool is unavailable", async () => {
    currentPool = null;
    const res = await request(app).get("/api/cases/CASE-1042/log");
    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty("error");
  });
});

// ---------------------------------------------------------------------------
// POST /api/cases/:caseId/resolve
// ---------------------------------------------------------------------------

describe("POST /api/cases/:caseId/resolve", () => {
  it("records a resolution and returns resolvedAt", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-1042/resolve")
      .send({ category: "Hardware", resolvedInMinutes: 180 });
    expect(res.status).toBe(200);
    expect(res.body.caseId).toBe("CASE-1042");
    expect(res.body).toHaveProperty("resolvedAt");
    expect(typeof res.body.resolvedAt).toBe("string");
  });

  it.each(["confirmed", "no_response"])("persists %s resolution with the correct stage and clears it when reopened", async type => {
    const confirmedResolution = {
      type,
      summary: "Replaced the failed drive",
      steps: [{ id: "step-1", text: "Install replacement drive" }],
      confirmedAt: "2024-10-24T09:00:00Z",
      saveToKB: true,
      sendEmail: false,
      rootCause: "Drive failure",
    };
    const resolved = await request(app)
      .post("/api/cases/CASE-1042/resolve")
      .send({ category: "Hardware", resolvedInMinutes: 180, confirmedResolution });
    expect(resolved.status).toBe(200);

    const fetched = await request(app).get("/api/cases/CASE-1042");
    expect(fetched.status).toBe(200);
    expect(fetched.body.resolutionData).toEqual(confirmedResolution);
    expect(fetched.body.status).toBe(type === "confirmed" ? "Closed" : "Pending Resolution");

    const reopened = await request(app)
      .patch("/api/cases/CASE-1042")
      .send({ status: "In Progress" });
    expect(reopened.status).toBe(200);
    const afterReopen = await request(app).get("/api/cases/CASE-1042");
    expect(afterReopen.body.resolutionData).toBeNull();
  });

  it("returns 400 when resolvedInMinutes is missing", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-1042/resolve")
      .send({ category: "Hardware" });
    expect(res.status).toBe(400);
  });

  it("returns 400 when resolvedInMinutes is negative", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-1042/resolve")
      .send({ category: "Hardware", resolvedInMinutes: -1 });
    expect(res.status).toBe(400);
  });

  it("returns 404 for an unknown case ID", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-9999/resolve")
      .send({ category: "Hardware", resolvedInMinutes: 180 });
    expect(res.status).toBe(404);
  });

  it("blends resolved case into mttrByCategory in subsequent stats call", async () => {
    await request(app)
      .post("/api/cases/CASE-1042/resolve")
      .send({ category: "Hardware", resolvedInMinutes: 60 })
      .expect(200);

    const statsRes = await request(app).get("/api/stats");
    const mttr = statsRes.body.mttrByCategory as Array<{
      category: string;
      avgMinutes: number;
      caseCount: number;
    }>;
    const hw = mttr.find((m) => m.category === "Hardware");
    expect(hw).toBeDefined();
    // Blended with historical baseline of 312min × 14 cases + 60min × 1 = caseCount 15
    expect(hw!.caseCount).toBeGreaterThan(14);
    // Blended average should be lower than 312 due to the short resolution
    expect(hw!.avgMinutes).toBeLessThan(312);
  });
});

describe("resolution email preview and delivery", () => {
  const resolution = {
    type: "confirmed",
    summary: "Replaced the failed drive",
    steps: [{ id: "step-1", text: "Install replacement drive" }],
    confirmedAt: "2024-10-24T09:00:00Z",
    saveToKB: false,
    sendEmail: true,
    rootCause: "Drive failure",
  };

  function linkContact(email = "john.smith@example.com") {
    const row = mockCases.find(c => c["id"] === "CASE-1042")!;
    row["contact_id"] = "contact-resolution";
    mockContacts.push({
      id: "contact-resolution",
      name: "John Smith",
      email,
      accountId: "account-1",
    });
  }

  function resolveWithEmail(previewToken?: string, acknowledged = true) {
    return request(app).post("/api/cases/CASE-1042/resolve").send({
      category: "Hardware",
      resolvedInMinutes: 180,
      confirmedResolution: resolution,
      ...(previewToken !== undefined
        ? { resolutionEmailAcknowledgment: { acknowledged, previewToken } }
        : {}),
    });
  }

  it("previews the linked external contact with deterministic sender, recipient, subject, body, and token", async () => {
    linkContact();
    const res = await request(app).get("/api/cases/CASE-1042/resolution-email-preview");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      fromEmail: "technicalsupport@tiniusolsen.com",
      toEmail: "john.smith@example.com",
      toName: "John Smith",
      subject: "[CASE-1042] Case resolved",
      body: expect.stringContaining("Hello John Smith"),
    });
    expect(res.body.previewToken).toMatch(/^[a-f0-9]{64}$/);
  });

  it.each([
    ["missing", ""],
    ["internal", "agent@tiniusolsen.com"],
    ["fallback domain", "agent@techdesk.io"],
    ["invalid", "not-an-email"],
  ])("returns a null token and cannot send for %s contact", async (_label, email) => {
    linkContact(email);
    const preview = await request(app).get("/api/cases/CASE-1042/resolution-email-preview");
    expect(preview.body.previewToken).toBeNull();
    const provider = new MockEmailProvider();
    const send = vi.spyOn(provider, "sendMessage");
    setEmailProvider(provider);
    const result = await resolveWithEmail();
    expect(result.status).toBe(400);
    expect(send).not.toHaveBeenCalled();
    expect((await request(app).get("/api/cases/CASE-1042")).body.status).toBe("In Progress");
  });

  it("rejects absent, unacknowledged, and tampered acknowledgements without resolving or sending", async () => {
    linkContact();
    const provider = new MockEmailProvider();
    const send = vi.spyOn(provider, "sendMessage");
    setEmailProvider(provider);
    const preview = await request(app).get("/api/cases/CASE-1042/resolution-email-preview");
    for (const body of [
      { confirmedResolution: resolution },
      { confirmedResolution: resolution, resolutionEmailAcknowledgment: { acknowledged: false, previewToken: preview.body.previewToken } },
      { confirmedResolution: resolution, resolutionEmailAcknowledgment: { acknowledged: true, previewToken: "tampered" } },
    ]) {
      const result = await request(app).post("/api/cases/CASE-1042/resolve").send({
        category: "Hardware", resolvedInMinutes: 180, ...body,
      });
      expect(result.status).toBe(400);
    }
    expect(send).not.toHaveBeenCalled();
    expect((await request(app).get("/api/cases/CASE-1042")).body.status).toBe("In Progress");
  });

  it("accepts a valid acknowledgement and sends exactly once from the support mailbox", async () => {
    linkContact();
    const provider = new MockEmailProvider();
    const send = vi.spyOn(provider, "sendMessage");
    setEmailProvider(provider);
    const preview = await request(app).get("/api/cases/CASE-1042/resolution-email-preview");
    const result = await resolveWithEmail(preview.body.previewToken);
    expect(result.status).toBe(200);
    expect(result.body.delivery).toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("CASE-1042", expect.objectContaining({
      senderEmail: "technicalsupport@tiniusolsen.com",
      toEmail: "john.smith@example.com",
      subject: "[CASE-1042] Case resolved",
    }));
  });

  it("claims concurrent sends once and does not resend the losing request", async () => {
    linkContact();
    const provider = new MockEmailProvider();
    const send = vi.spyOn(provider, "sendMessage");
    setEmailProvider(provider);
    const preview = await request(app).get("/api/cases/CASE-1042/resolution-email-preview");
    const [first, second] = await Promise.all([
      resolveWithEmail(preview.body.previewToken),
      resolveWithEmail(preview.body.previewToken),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect([first.body.delivery, second.body.delivery]).toContain("sent");
    expect([first, second].every((response) =>
      ["sent", "already_sent", "unknown"].includes(response.body.delivery)
        || (response.status === 409 && response.body.error === "closed"),
    )).toBe(true);
  });

  it.each([
    ["explicit rejection", new Error("Graph sendMail failed (403): Forbidden"), "failed"],
    ["network ambiguity", new Error("fetch failed: socket reset"), "unknown"],
    ["provider error", new Error("Graph sendMail failed (503): Service unavailable"), "unknown"],
  ])("reports %s distinctly", async (_label, error, delivery) => {
    linkContact();
    const provider = new MockEmailProvider();
    vi.spyOn(provider, "sendMessage").mockRejectedValue(error);
    setEmailProvider(provider);
    const preview = await request(app).get("/api/cases/CASE-1042/resolution-email-preview");
    const result = await resolveWithEmail(preview.body.previewToken);
    expect(result.status).toBe(200);
    expect(result.body.delivery).toBe(delivery);
  });

  it("returns 409 for a Closed case before attempting resolution email", async () => {
    const row = mockCases.find(c => c["id"] === "CASE-1018")!;
    row["contact_id"] = "contact-resolution";
    mockContacts.push({ id: "contact-resolution", name: "John Smith", email: "john.smith@example.com" });
    const provider = new MockEmailProvider();
    const send = vi.spyOn(provider, "sendMessage");
    setEmailProvider(provider);
    const preview = await request(app).get("/api/cases/CASE-1018/resolution-email-preview");
    const result = await request(app).post("/api/cases/CASE-1018/resolve").send({
      category: "Billing", resolvedInMinutes: 10, confirmedResolution: resolution,
      resolutionEmailAcknowledgment: { acknowledged: true, previewToken: preview.body.previewToken },
    });
    expect(result.status).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// POST /api/cases/:caseId/summarise-latest — LLM status summary of latest email
// ---------------------------------------------------------------------------

import * as aiSummarizer from "../lib/ai-summarizer";

describe("POST /api/cases/:caseId/summarise-latest", () => {
  beforeEach(() => {
    mockCases = makeSeedRows();
    mockLogRows = [];
    currentPool = makeMockPool();
    vi.mocked(aiSummarizer.summariseLatestUpdate).mockResolvedValue(
      "The customer confirmed receipt of the replacement part and is testing the fix.",
    );
  });

  afterEach(() => {
    currentPool = null;
    vi.restoreAllMocks();
  });

  it("returns 200 with latestUpdate when AI is configured and case exists", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({ subject: "RE: Machine issue", body: "Update: the part arrived." });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("latestUpdate");
    expect(typeof res.body.latestUpdate).toBe("string");
    expect(res.body.latestUpdate.length).toBeGreaterThan(0);
    expect(mockLogRows).toHaveLength(0);
  });

  it("returns 503 when AI summariser returns null (provider not configured)", async () => {
    vi.mocked(aiSummarizer.summariseLatestUpdate).mockResolvedValue(null);

    const res = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({ subject: "Test", body: "Some email body." });

    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty("error");
  });

  it("returns 503 when the database pool is unavailable", async () => {
    currentPool = null; // simulate no DB

    const res = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({ subject: "Test", body: "Some email body." });

    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty("error");
  });

  it("returns 400 when subject is missing from request body", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({ body: "Some email body without a subject." });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty("error");
  });

  it("returns 400 when body is missing from request body", async () => {
    const res = await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({ subject: "RE: Something" });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty("error");
  });

  it("passes the correct subject and body to summariseLatestUpdate", async () => {
    const spy = vi.mocked(aiSummarizer.summariseLatestUpdate);

    await request(app)
      .post("/api/cases/CASE-1042/summarise-latest")
      .send({ subject: "Follow-up on ticket", body: "Parts have arrived. Testing underway." });

    expect(spy).toHaveBeenCalledWith({
      subject: "Follow-up on ticket",
      bodyText: "Parts have arrived. Testing underway.",
    });
  });
});
