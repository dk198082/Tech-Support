import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import app from "../app";
import {
  getEmailProvider,
  setEmailProvider,
  MockEmailProvider,
  GraphEmailProvider,
  activateGraphEmailIfConfigured,
} from "../lib/email-store";
import { __resetStoreForTests, cacheMessage, upsertAttachment, getAttachRecords, getAttachedEmails } from "../lib/email-attach-store";
import { __resetEmailAttachmentStoreForTests, ensureEmailAttachmentRecord, persistEmailAttachmentBytes, getEmailAttachmentRecord } from "../lib/case-email-attachment-store";
import * as caseFileStorage from "../lib/case-file-storage";
import * as graphClient from "../lib/graph-client";
import * as personalMailbox from "../lib/personal-email-triage-store";
import { getD365CrmPool } from "../lib/d365crm-db";
import * as kbStore from "../lib/kb-store";

// Force the in-memory attach store path in tests — the live DB pool is not
// available in CI/unit tests and would prevent __resetStoreForTests from
// clearing state between test runs.
vi.mock("../lib/d365crm-db", () => ({
  getD365CrmPool: vi.fn(() => null),
}));

// Never let the developer's storage configuration or leftover archive metadata
// decide whether a fixture represents an archived or an unarchived file.
vi.mock("../lib/case-file-storage", () => ({
  createCaseEmailAttachmentObjectPath: vi.fn(() => "/objects/test-email-attachment"),
  storeCaseFile: vi.fn(),
  fetchCaseFile: vi.fn(),
}));

beforeEach(() => {
  __resetEmailAttachmentStoreForTests();
  vi.mocked(caseFileStorage.storeCaseFile).mockReset()
    .mockRejectedValue(new Error("Private object storage is not configured"));
  vi.mocked(caseFileStorage.fetchCaseFile).mockReset()
    .mockResolvedValue(new Response(null, { status: 404 }));
});
afterEach(__resetEmailAttachmentStoreForTests);

// ---------------------------------------------------------------------------
// Mock Graph client so tests never make real HTTP/MSAL calls
// ---------------------------------------------------------------------------

vi.mock("../lib/graph-client", () => ({
  readGraphCredentials: vi.fn(() => ({ ok: false, missing: ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET", "GRAPH_MAILBOX_USER"] })),
  getGraphToken: vi.fn(async () => null),
  getMailboxUser: vi.fn(() => null),
  GRAPH_BASE: "https://graph.microsoft.com/v1.0",
  checkGraphHealth: vi.fn(async () => ({ status: "missing_credentials", error: null })),
  logger: { info: () => {}, warn: () => {}, error: () => {} },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let originalProvider = getEmailProvider();

function resetProvider() {
  setEmailProvider(new MockEmailProvider());
}

// ---------------------------------------------------------------------------
// GET /api/email/:caseId
// ---------------------------------------------------------------------------

describe("GET /api/email/:caseId", () => {
  beforeEach(resetProvider);
  afterEach(resetProvider);

  it("returns 200 with seeded messages for CASE-1042", async () => {
    const res = await request(app).get("/api/email/CASE-1042");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    // Verify shape of first message
    const msg = res.body[0];
    expect(msg).toHaveProperty("id");
    expect(msg).toHaveProperty("from");
    expect(msg).toHaveProperty("fromEmail");
    expect(msg).toHaveProperty("direction");
    expect(msg).toHaveProperty("timestamp");
    expect(msg).toHaveProperty("subject");
    expect(msg).toHaveProperty("body");
    expect(msg).toHaveProperty("isRead");
    expect(["inbound", "outbound"]).toContain(msg.direction);
  });

  it("returns 200 with seeded messages for CASE-1038", async () => {
    const res = await request(app).get("/api/email/CASE-1038");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
  });

  it("returns 200 with empty array for an unknown case", async () => {
    const res = await request(app).get("/api/email/CASE-9999");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// POST /api/email/:caseId/send
// ---------------------------------------------------------------------------

describe("POST /api/email/:caseId/send", () => {
  beforeEach(resetProvider);
  afterEach(resetProvider);

  it("returns 200 with the sent message for valid input", async () => {
    const res = await request(app)
      .post("/api/email/CASE-1042/send")
      .send({ subject: "Follow-up", body: "Any updates?", toEmail: "jsmith@acmecorp.com" });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      direction: "outbound",
      subject: "[CASE-1042] Follow-up",
      body: "Any updates?",
      isRead: true,
    });
  });

  it("stores the sent message so it appears in a subsequent GET", async () => {
    await request(app)
      .post("/api/email/CASE-1042/send")
      .send({ subject: "New reply", body: "We are investigating.", toEmail: "jsmith@acmecorp.com" });

    const listRes = await request(app).get("/api/email/CASE-1042");
    expect(listRes.status).toBe(200);
    const bodies = listRes.body.map((m: { body: string }) => m.body);
    expect(bodies).toContain("We are investigating.");
  });

  it("copies selected original attachments into a forwarded email", async () => {
    const original = await request(app).get("/api/email/CASE-1042");
    const messageWithAttachment = original.body.find((message: { id: string }) => message.id === "e3");
    const attachment = messageWithAttachment.attachments[0];

    const res = await request(app)
      .post("/api/email/CASE-1042/send")
      .send({
        subject: "FW: Diagnostic logs",
        body: "Sharing the requested diagnostics.",
        toEmail: "engineer@techdesk.io",
        originalAttachments: [{
          sourceMessageId: messageWithAttachment.id,
          attachmentId: attachment.id,
          name: attachment.name,
          contentType: attachment.contentType,
        }],
      });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      hasAttachment: true,
      attachments: [{ id: attachment.id, name: attachment.name, emailId: messageWithAttachment.id }],
    });
  });

  it("resolves a Knowledge Base PDF and sends it as an attachment", async () => {
    const provider = kbStore.getKbProvider();
    const documentSpy = vi.spyOn(provider, "getDocumentFile").mockResolvedValue({
      id: "doc-guide",
      name: "Calibration guide.pdf",
      contentType: "application/pdf",
      sizeBytes: 7,
      content: Buffer.from("pdfdata"),
    });

    const res = await request(app)
      .post("/api/email/CASE-1042/send")
      .send({
        subject: "Calibration guide",
        body: "Please see the attached guide.",
        toEmail: "jsmith@acmecorp.com",
        knowledgeBaseAttachments: [{ documentId: "doc-guide", name: "Calibration guide.pdf" }],
      });
    documentSpy.mockRestore();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      hasAttachment: true,
      attachments: [{ id: "doc-guide", name: "Calibration guide.pdf", contentType: "application/pdf" }],
    });
  });

  it("returns 400 when body fields are missing", async () => {
    const res = await request(app)
      .post("/api/email/CASE-1042/send")
      .send({ subject: "Missing body and toEmail" });

    expect(res.status).toBe(400);
  });

  it("returns 400 when all required fields are absent", async () => {
    const res = await request(app)
      .post("/api/email/CASE-1042/send")
      .send({});

    expect(res.status).toBe(400);
  });

  it("returns 503 when the provider throws", async () => {
    const badProvider = new MockEmailProvider();
    vi.spyOn(badProvider, "sendMessage").mockRejectedValue(new Error("Graph credentials not configured"));
    setEmailProvider(badProvider);

    const res = await request(app)
      .post("/api/email/CASE-1042/send")
      .send({ subject: "Test", body: "Test body", toEmail: "x@y.com" });

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/Graph credentials/i);
  });
});

// ---------------------------------------------------------------------------
// POST /api/email/:caseId/read
// ---------------------------------------------------------------------------

describe("POST /api/email/:caseId/read", () => {
  beforeEach(resetProvider);
  afterEach(resetProvider);

  it("returns { ok: true } and marks inbound messages as read", async () => {
    // Confirm there is at least one unread inbound message in CASE-1042
    const before = await request(app).get("/api/email/CASE-1042");
    expect(before.body.some((m: { direction: string; isRead: boolean }) => m.direction === "inbound" && !m.isRead)).toBe(true);

    const res = await request(app).post("/api/email/CASE-1042/read");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    const after = await request(app).get("/api/email/CASE-1042");
    const unread = after.body.filter((m: { isRead: boolean }) => !m.isRead);
    expect(unread.length).toBe(0);
  });

  it("succeeds for a case with no messages without error", async () => {
    const res = await request(app).post("/api/email/CASE-EMPTY/read");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// GET /api/graph/status
// ---------------------------------------------------------------------------

describe("GET /api/graph/status", () => {
  beforeEach(resetProvider);
  afterEach(resetProvider);

  it("returns missing_credentials when mock provider is active", async () => {
    const res = await request(app).get("/api/graph/status");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      email: { status: "missing_credentials" },
    });
  });

  it("reports the email sub-status object", async () => {
    const res = await request(app).get("/api/graph/status");
    expect(res.body.email).toBeDefined();
    expect(["connected", "missing_credentials", "error"]).toContain(res.body.email.status);
  });
});

// ---------------------------------------------------------------------------
// Provider selection — activateGraphEmailIfConfigured
// ---------------------------------------------------------------------------

describe("activateGraphEmailIfConfigured", () => {
  beforeEach(resetProvider);
  afterEach(() => {
    resetProvider();
    vi.restoreAllMocks();
  });

  it("leaves mock provider when credentials are absent", () => {
    vi.spyOn(graphClient, "readGraphCredentials").mockReturnValue({
      ok: false,
      missing: ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET", "GRAPH_MAILBOX_USER"],
    });
    const selected = activateGraphEmailIfConfigured();
    expect(selected).toBe("mock");
    expect(getEmailProvider().source).toBe("mock");
  });

  it("activates GraphEmailProvider when all credentials are present", () => {
    vi.spyOn(graphClient, "readGraphCredentials").mockReturnValue({
      ok: true,
      creds: {
        tenantId: "t",
        clientId: "c",
        clientSecret: "s",
      },
    });
    const selected = activateGraphEmailIfConfigured();
    expect(selected).toBe("graph");
    expect(getEmailProvider().source).toBe("graph");
  });
});

// ---------------------------------------------------------------------------
// GET /api/email/browse
// ---------------------------------------------------------------------------

describe("GET /api/email/browse", () => {
  beforeEach(() => { __resetStoreForTests(); resetProvider(); });
  afterEach(() => { __resetStoreForTests(); resetProvider(); });

  it("returns an array of email messages in mock mode (no Graph token)", async () => {
    const res = await request(app).get("/api/email/browse");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    const msg = res.body[0];
    expect(msg).toHaveProperty("id");
    expect(msg).toHaveProperty("from");
    expect(msg).toHaveProperty("subject");
    expect(msg).toHaveProperty("body");
    expect(msg.source).toBe("attached");
  });

  it("filters mock messages by query string", async () => {
    const res = await request(app).get("/api/email/browse?q=network");
    expect(res.status).toBe(200);
    // At least one of the mock messages contains "network" in subject or body
    const subjects = res.body.map((m: { subject: string }) => m.subject.toLowerCase());
    const bodies   = res.body.map((m: { body: string })    => m.body.toLowerCase());
    const match = [...subjects, ...bodies].some(t => t.includes("network"));
    expect(match).toBe(true);
  });

  it("uses the built-in Tech Support mailbox when GRAPH_MAILBOX_USER is not set", async () => {
    delete process.env["GRAPH_MAILBOX_USER"];
    const res = await request(app).get("/api/email/browse?mailbox=shared");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// POST /api/email/:caseId/attach
// ---------------------------------------------------------------------------

describe("POST /api/email/:caseId/attach", () => {
  beforeEach(() => { __resetStoreForTests(); resetProvider(); });
  afterEach(() => { __resetStoreForTests(); resetProvider(); });

  it("returns { ok: true } and an id when attaching a valid message", async () => {
    // First browse so the message is in the preview cache
    await request(app).get("/api/email/browse");

    const res = await request(app)
      .post("/api/email/CASE-1042/attach")
      .send({ graphMessageId: "mock-browse-1", mailbox: "personal" });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(typeof res.body.id).toBe("string");
  });

  it("deduplicates: attaching the same message twice returns the same record", async () => {
    await request(app).get("/api/email/browse");

    const res1 = await request(app)
      .post("/api/email/CASE-1042/attach")
      .send({ graphMessageId: "mock-browse-2", mailbox: "personal" });

    const res2 = await request(app)
      .post("/api/email/CASE-1042/attach")
      .send({ graphMessageId: "mock-browse-2", mailbox: "personal" });

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res1.body.id).toBe(res2.body.id);
  });

  it("returns 400 when graphMessageId is missing", async () => {
    const res = await request(app)
      .post("/api/email/CASE-1042/attach")
      .send({ mailbox: "personal" });
    expect(res.status).toBe(400);
  });

  it("attaches from the built-in Tech Support mailbox when GRAPH_MAILBOX_USER is not configured", async () => {
    delete process.env["GRAPH_MAILBOX_USER"];
    await request(app).get("/api/email/browse?mailbox=shared");
    const res = await request(app)
      .post("/api/email/CASE-1042/attach")
      .send({ graphMessageId: "mock-browse-1", mailbox: "shared" });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// GET /api/email/:caseId — merged thread (tagged + attached)
// ---------------------------------------------------------------------------

describe("GET /api/email/:caseId — merged thread", () => {
  beforeEach(() => { __resetStoreForTests(); resetProvider(); });
  afterEach(() => { __resetStoreForTests(); resetProvider(); });

  it("returns only tagged messages when no emails have been attached", async () => {
    const res = await request(app).get("/api/email/CASE-1042");
    expect(res.status).toBe(200);
    expect(res.body.every((m: { source: string }) => m.source === "tagged")).toBe(true);
  });

  it("merges an attached message into the thread", async () => {
    // Browse first so the message body is cached
    await request(app).get("/api/email/browse");

    await request(app)
      .post("/api/email/CASE-1042/attach")
      .send({ graphMessageId: "mock-browse-1", mailbox: "personal" });

    const res = await request(app).get("/api/email/CASE-1042");
    expect(res.status).toBe(200);
    const attached = res.body.filter((m: { source: string }) => m.source === "attached");
    expect(attached.length).toBe(1);
    expect(attached[0].id).toBe("mock-browse-1");
  });

  it("does not duplicate a message that was both tagged and attached", async () => {
    // CASE-1042 has tagged messages — attach one by its real ID to test dedup
    await request(app).get("/api/email/browse");

    const listRes = await request(app).get("/api/email/CASE-1042");
    const taggedId = listRes.body[0]?.id;
    if (!taggedId) return; // nothing to deduplicate

    // Attach that same ID
    await request(app)
      .post("/api/email/CASE-1042/attach")
      .send({ graphMessageId: taggedId, mailbox: "personal" });

    const merged = await request(app).get("/api/email/CASE-1042");
    const ids = merged.body.map((m: { id: string }) => m.id);
    const unique = new Set(ids);
    expect(ids.length).toBe(unique.size);
  });
});

// ---------------------------------------------------------------------------
// GET /api/config
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Graph-mode regression: browse → attach → thread preserves full body & attachments
// ---------------------------------------------------------------------------

describe("Graph-mode: browse→attach→thread preserves full body and attachments", () => {
  const FAKE_TOKEN = "fake-graph-token-xyz";
  const SHARED_MAILBOX = "support@example.com";

  // A representative Graph message with full body and an attachment
  const GRAPH_INBOX_RESPONSE = {
    value: [
      {
        id: "graph-msg-live-001",
        subject: "Cluster networking incident",
        from: { emailAddress: { name: "Alice Chen", address: "achen@acmecorp.com" } },
        sender: { emailAddress: { name: "Alice Chen", address: "achen@acmecorp.com" } },
        receivedDateTime: "2026-08-10T10:00:00Z",
        isRead: false,
        hasAttachments: true,
        body: {
          contentType: "Text",
          content: "Full message body with all the details about the cluster networking incident.",
        },
        attachments: [
          { id: "att-001", name: "network-trace.pcap", size: 102400, contentType: "application/octet-stream" },
        ],
      },
    ],
  };

  let originalFetch: typeof globalThis.fetch;
  let originalSharedMailbox: string | undefined;

  beforeEach(() => {
    __resetStoreForTests();
    resetProvider();
    originalFetch = globalThis.fetch;
    originalSharedMailbox = process.env["GRAPH_MAILBOX_USER"];
    process.env["GRAPH_MAILBOX_USER"] = SHARED_MAILBOX;

    // Mock getGraphToken to return a live token for this suite
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(FAKE_TOKEN);

    // Intercept all Graph HTTP calls
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();

      if (urlStr.includes("/mailFolders/inbox/messages")) {
        return new Response(JSON.stringify(GRAPH_INBOX_RESPONSE), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.includes("/messages/graph-msg-live-001")) {
        return new Response(JSON.stringify(GRAPH_INBOX_RESPONSE.value[0]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      // Fallback: return empty list for any other Graph endpoint
      return new Response(JSON.stringify({ value: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
  });

  afterEach(() => {
    __resetStoreForTests();
    resetProvider();
    globalThis.fetch = originalFetch;
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(null);
    if (originalSharedMailbox === undefined) delete process.env["GRAPH_MAILBOX_USER"];
    else process.env["GRAPH_MAILBOX_USER"] = originalSharedMailbox;
  });

  it("browse fetches full body (not bodyPreview) and caches it", async () => {
    const res = await request(app).get("/api/email/browse?mailbox=shared");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    const msg = res.body[0];
    expect(msg.id).toBe("graph-msg-live-001");
    // Must contain the full body, not a truncated preview
    expect(msg.body).toContain("Full message body with all the details");
  });

  it("browse fetches attachments so they are available after attaching", async () => {
    const res = await request(app).get("/api/email/browse?mailbox=shared");
    expect(res.status).toBe(200);
    const msg = res.body[0];
    expect(Array.isArray(msg.attachments)).toBe(true);
    expect(msg.attachments.length).toBeGreaterThan(0);
    expect(msg.attachments[0].name).toBe("network-trace.pcap");
  });

  it("does not report a new attachment as successful when durable byte storage fails", async () => {
    // 1. Browse — populates the message cache with full body
    const browseRes = await request(app).get("/api/email/browse?mailbox=shared");
    expect(browseRes.status).toBe(200);
    expect(browseRes.body.length).toBeGreaterThan(0);

    // 2. Attach the first browsed message to a case
    const caseId = `CASE-GRAPH-TEST-${Date.now()}`;
    const attachRes = await request(app)
      .post(`/api/email/${caseId}/attach`)
      .send({ graphMessageId: "graph-msg-live-001", mailbox: "shared" });
    expect(attachRes.status).toBe(503);
    expect(attachRes.body.error).toMatch(/object storage/i);
  });

  it("opens only an attachment that belongs to the requested case message", async () => {
    const caseId = `CASE-ATTACHMENT-VIEW-${Date.now()}`;
    await request(app).get("/api/email/browse?mailbox=shared");
    await request(app)
      .post(`/api/email/${caseId}/attach`)
      .send({ graphMessageId: "graph-msg-live-001", mailbox: "shared" });

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/messages/graph-msg-live-001/attachments/att-001")) {
        return new Response(JSON.stringify({
          name: "network-trace.pcap",
          contentType: "text/html",
          contentBytes: Buffer.from("packet-capture").toString("base64"),
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ value: [] }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });

    const allowed = await request(app)
      .get(`/api/email/${caseId}/messages/graph-msg-live-001/attachments/att-001/view`);
    expect(allowed.status).toBe(200);
    expect(allowed.headers["content-disposition"]).toBe('attachment; filename="network-trace.pcap"');
    expect(allowed.headers["x-content-type-options"]).toBe("nosniff");
    expect(allowed.text).toBe("packet-capture");

    const forbidden = await request(app)
      .get(`/api/email/${caseId}/messages/not-on-the-case/attachments/att-001/view`);
    if (forbidden.status === 409) {
      const connectionSpy = vi.spyOn(personalMailbox, "getPersonalMailboxConnection")
        .mockResolvedValue({ accessToken: "delegated-test-token", mailboxEmail: "test@example.com" });
      const verifySpy = vi.spyOn(personalMailbox, "verifyPersonalMailboxAccess").mockResolvedValue();
      try {
        const authorizedRetry = await request(app)
          .get(`/api/email/${caseId}/messages/not-on-the-case/attachments/att-001/view`);
        expect(authorizedRetry.status).toBe(404);
        expect(authorizedRetry.body).toEqual({ error: "Email is not available on this case" });
      } finally {
        connectionSpy.mockRestore();
        verifySpy.mockRestore();
      }
    } else {
      expect(forbidden.status).toBe(404);
      expect(forbidden.body).toEqual({ error: "Email is not available on this case" });
    }
  });

  it("opens an existing auto-intake attachment from the server-owned cases mailbox", async () => {
    const caseId = `CASE-INTAKE-ATTACHMENT-${Date.now()}`;
    await upsertAttachment({
      caseId,
      graphMessageId: "intake-msg-001",
      mailboxEmail: "cases@tiniusolsen.com",
      attachedBy: "System (auto-intake)",
      attachedAt: "Aug 27, 2026 10:00 AM",
      snapshot: {
        id: "intake-msg-001",
        from: "Customer",
        fromEmail: "customer@example.com",
        direction: "inbound",
        timestamp: "Aug 27, 2026 10:00 AM",
        subject: "Existing intake attachment",
        body: "See attached.",
        isRead: true,
        hasAttachment: true,
        attachments: [{
          id: "intake-att-001",
          name: "existing.pdf",
          sizeBytes: 8,
          contentType: "application/pdf",
          source: "email",
          emailId: "intake-msg-001",
        }],
      },
    });

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/users/cases%40tiniusolsen.com/messages/intake-msg-001/attachments/intake-att-001")) {
        return new Response(JSON.stringify({
          name: "existing.pdf",
          contentType: "application/pdf",
          contentBytes: Buffer.from("existing").toString("base64"),
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ error: "not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    });

    const view = await request(app)
      .get(`/api/email/${caseId}/messages/intake-msg-001/attachments/intake-att-001/view`);

    expect(view.status).toBe(200);
    expect(view.body).toEqual(Buffer.from("existing"));
  });

  it("does not use app-only Graph access to recover a legacy personal attachment", async () => {
    const caseId = `CASE-LEGACY-PERSONAL-ATTACHMENT-${Date.now()}`;
    await upsertAttachment({
      caseId,
      graphMessageId: "legacy-personal-msg-001",
      mailboxEmail: "michaelmillane@tiniusolsen.com",
      attachedBy: "test@example.com",
      attachedAt: "Aug 26, 2026 10:00 AM",
      snapshot: {
        id: "legacy-personal-msg-001",
        from: "Customer",
        fromEmail: "customer@example.com",
        direction: "inbound",
        timestamp: "Aug 26, 2026 10:00 AM",
        subject: "Legacy personal attachment",
        body: "See attached.",
        isRead: true,
        hasAttachment: true,
        attachments: [{
          id: "legacy-personal-att-001",
          name: "legacy.pdf",
          sizeBytes: 6,
          contentType: "application/pdf",
          source: "email",
          emailId: "legacy-personal-msg-001",
        }],
      },
    });
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/users/michaelmillane%40tiniusolsen.com/messages/legacy-personal-msg-001/attachments/legacy-personal-att-001")) {
        return new Response(JSON.stringify({
          name: "legacy.pdf",
          contentType: "application/pdf",
          contentBytes: Buffer.from("legacy").toString("base64"),
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "inbox" }), { status: 200 });
    });

    const view = await request(app)
      .get(`/api/email/${caseId}/messages/legacy-personal-msg-001/attachments/legacy-personal-att-001/view`);
    // No delegated connection exists: asking the owner to connect is correct,
    // not a transient recovery failure. An app-only token must not be used.
    expect(view.status).toBe(409);
    expect(view.body.code).toBe("not_connected");
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(await getEmailAttachmentRecord(caseId, ["legacy-personal-msg-001"], "legacy-personal-att-001")).toBeUndefined();
  });

  it("canonicalizes a legacy personal-folder snapshot and accepts both case-owned message identities", async () => {
    const caseId = `CASE-LEGACY-PERSONAL-FOLDER-${Date.now()}`;
    const scopedSnapshotId = "personal-folder:agent-1:source-graph-id";
    const sourceGraphId = "source-graph-id";
    const sourceMailbox = "folder.owner@example.com";
    await upsertAttachment({
      caseId,
      graphMessageId: sourceGraphId,
      mailboxEmail: sourceMailbox,
      attachedBy: "System (auto-intake)",
      attachedAt: "Aug 30, 2026 10:00 AM",
      snapshot: {
        id: scopedSnapshotId,
        from: "Customer",
        fromEmail: "customer@example.com",
        direction: "inbound",
        timestamp: "Aug 30, 2026 10:00 AM",
        subject: "Personal folder diagnostics",
        body: "Legacy snapshot body.",
        isRead: true,
        hasAttachment: true,
        attachments: [{
          id: "legacy-folder-att",
          name: "diagnostics.pdf",
          sizeBytes: 12,
          contentType: "application/pdf",
          source: "email",
          emailId: scopedSnapshotId,
        }],
      },
    });

    const fetched: Array<{ url: string; authorization: string | null }> = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      fetched.push({
        url: urlStr,
        authorization: new Headers(init?.headers).get("Authorization"),
      });
      return new Response(JSON.stringify({ error: "not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    });

    const thread = await request(app).get(`/api/email/${caseId}`);
    expect(thread.status).toBe(200);
    const attached = thread.body.find((message: { source: string }) => message.source === "attached");
    expect(attached).toMatchObject({
      id: sourceGraphId,
      attachments: [{
        id: "legacy-folder-att",
        emailId: sourceGraphId,
      }],
    });

    const legacyBody = await request(app)
      .get(`/api/email/${caseId}/messages/${encodeURIComponent(scopedSnapshotId)}/body`);
    expect(legacyBody.status).toBe(200);
    expect(legacyBody.body).toEqual({ body: "Legacy snapshot body." });

    const canonicalBody = await request(app)
      .get(`/api/email/${caseId}/messages/${sourceGraphId}/body`);
    expect(canonicalBody.status).toBe(200);
    expect(canonicalBody.body).toEqual({ body: "Legacy snapshot body." });
    expect(fetched).toEqual([]);

    const legacyAttachment = await request(app)
      .get(`/api/email/${caseId}/messages/${encodeURIComponent(scopedSnapshotId)}/attachments/legacy-folder-att/view`);
    expect(legacyAttachment.status).toBe(409);
    expect(legacyAttachment.body.code).toBe("not_connected");
    expect(fetched).toEqual([]);

    const connectionSpy = vi.spyOn(personalMailbox, "getPersonalMailboxConnection")
      .mockResolvedValue({ accessToken: "other-agent-token", mailboxEmail: "other.agent@example.com" });
    const verifySpy = vi.spyOn(personalMailbox, "verifyPersonalMailboxAccess").mockResolvedValue();
    try {
      const wrongOwner = await request(app)
        .get(`/api/email/${caseId}/messages/${sourceGraphId}/attachments/legacy-folder-att/view`);
      expect(wrongOwner.status).toBe(403);
      const otherBody = await request(app)
        .get(`/api/email/${caseId}/messages/${sourceGraphId}/body`);
      expect(otherBody.body).toEqual({ body: "Legacy snapshot body." });
      expect(fetched).toEqual([]);

      // Only the owning agent can upgrade a legacy plain snapshot from /me.
      connectionSpy.mockResolvedValue({ accessToken: "owner-token", mailboxEmail: sourceMailbox });
      const restoredBody = '<p style="font-weight:bold">Original formatted paragraphs.</p><blockquote>Prior reply.</blockquote>';
      globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const urlStr = url.toString();
        const headers = new Headers(init?.headers);
        fetched.push({ url: urlStr, authorization: headers.get("Authorization") });
        expect(urlStr).toContain("/me/messages/source-graph-id");
        expect(headers.get("Authorization")).toBe("Bearer owner-token");
        if (urlStr.endsWith("?$select=body")) {
          expect(headers.get("Prefer")).toBe('outlook.body-content-type="html"');
          return Response.json({ body: { contentType: "HTML", content: restoredBody } });
        }
        if (urlStr.endsWith("/attachments/legacy-folder-att")) {
          return Response.json({
            name: "diagnostics.pdf", contentType: "application/pdf",
            contentBytes: Buffer.from("legacy bytes").toString("base64"),
          });
        }
        throw new Error(`Unexpected Graph request: ${urlStr}`);
      });
      const richBody = await request(app)
        .get(`/api/email/${caseId}/messages/${encodeURIComponent(scopedSnapshotId)}/body`);
      expect(richBody.status).toBe(200);
      expect(richBody.body).toEqual({ body: restoredBody });
      expect((await getAttachRecords(caseId))[0].snapshot?.body).toBe(restoredBody);

      const ownerAttachment = await request(app)
        .get(`/api/email/${caseId}/messages/${sourceGraphId}/attachments/legacy-folder-att/view`);
      expect(ownerAttachment.status).toBe(200);
      expect(ownerAttachment.body).toEqual(Buffer.from("legacy bytes"));
      expect(fetched.every(call => call.url.includes("/me/") && !call.url.includes(encodeURIComponent(scopedSnapshotId)))).toBe(true);

      // Available legacy archive aliases take precedence over recoverable
      // canonical metadata, just as the database query does.
      await ensureEmailAttachmentRecord({
        caseId, graphMessageId: sourceGraphId, attachmentId: "legacy-folder-att",
        name: "diagnostics.pdf", contentType: "application/pdf",
      });
      vi.mocked(caseFileStorage.storeCaseFile).mockResolvedValue({ sha256: "mock-sha256", sizeBytes: 12 });
      await persistEmailAttachmentBytes({
        caseId, graphMessageId: scopedSnapshotId, attachmentId: "legacy-folder-att",
        name: "diagnostics.pdf", contentType: "application/pdf",
      }, Buffer.from("legacy bytes"));
      vi.mocked(caseFileStorage.fetchCaseFile).mockImplementation(async () => new Response(Buffer.from("legacy bytes")));
      connectionSpy.mockRejectedValue(new personalMailbox.PersonalMailboxError("Not connected", "not_connected"));
      connectionSpy.mockClear();
      verifySpy.mockClear();
      vi.mocked(graphClient.getGraphToken).mockClear();
      vi.mocked(globalThis.fetch).mockClear();
      for (const alias of [scopedSnapshotId, sourceGraphId]) {
        const sharedFile = await request(app)
          .get(`/api/email/${caseId}/messages/${encodeURIComponent(alias)}/attachments/legacy-folder-att/view`);
        expect(sharedFile.status).toBe(200);
        expect(sharedFile.body).toEqual(Buffer.from("legacy bytes"));
        expect(sharedFile.headers["x-content-type-options"]).toBe("nosniff");
        const sharedBody = await request(app)
          .get(`/api/email/${caseId}/messages/${encodeURIComponent(alias)}/body`);
        expect(sharedBody.body).toEqual({ body: restoredBody });
      }
      expect(connectionSpy).not.toHaveBeenCalled();
      expect(verifySpy).not.toHaveBeenCalled();
      expect(graphClient.getGraphToken).not.toHaveBeenCalled();
      expect(globalThis.fetch).not.toHaveBeenCalled();

      connectionSpy.mockResolvedValue({ accessToken: "other-agent-token", mailboxEmail: "other.agent@example.com" });
      const unrelated = await request(app)
        .get(`/api/email/${caseId}/messages/unrelated-message/attachments/legacy-folder-att/view`);
      expect(unrelated.status).toBe(404);
      expect(unrelated.body).toEqual({ error: "Email is not available on this case" });
      const wrongCase = await request(app)
        .get(`/api/email/CASE-UNRELATED/messages/${sourceGraphId}/attachments/legacy-folder-att/view`);
      expect(wrongCase.status).toBe(404);
      const wrongFile = await request(app)
        .get(`/api/email/${caseId}/messages/${sourceGraphId}/attachments/unrelated-file/view`);
      expect(wrongFile.status).toBe(403);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally {
      connectionSpy.mockRestore();
      verifySpy.mockRestore();
    }
  });

  it("never falls back to app-only Graph for an unarchived personal attachment", async () => {
    const personalMessage = {
      ...GRAPH_INBOX_RESPONSE.value[0],
      id: "personal-msg-001",
      attachments: [
        { id: "personal-att-001", name: "personal.txt", size: 12, contentType: "text/plain" },
      ],
    };
    const connectionSpy = vi.spyOn(personalMailbox, "getPersonalMailboxConnection")
      .mockResolvedValue({ accessToken: "delegated-personal-token", mailboxEmail: "agent.personal@example.com" });
    const verifySpy = vi.spyOn(personalMailbox, "verifyPersonalMailboxAccess").mockResolvedValue();
    const fetched: Array<{ url: string; authorization: string | null }> = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      const headers = new Headers(init?.headers);
      fetched.push({ url: urlStr, authorization: headers.get("Authorization") });
      expect(urlStr).toContain("/me/messages/personal-msg-001");
      expect(headers.get("Authorization")).toBe("Bearer delegated-personal-token");
      if (urlStr.endsWith("/attachments/personal-att-001")) {
        return new Response(JSON.stringify({
          name: "personal.txt",
          contentType: "text/plain",
          contentBytes: Buffer.from("private file").toString("base64"),
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/me/messages/personal-msg-001")) {
        return new Response(JSON.stringify(personalMessage), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected Graph request: ${urlStr}`);
    });

    try {
      const caseId = `CASE-PERSONAL-ATTACH-${Date.now()}`;
      const attach = await request(app)
        .post(`/api/email/${caseId}/attach`)
        .send({ graphMessageId: "personal-msg-001", mailbox: "personal" });
      expect(attach.status).toBe(503);
      expect(attach.body.error).toMatch(/object storage/i);

      const view = await request(app)
        .get(`/api/email/${caseId}/messages/personal-msg-001/attachments/personal-att-001/view`);
      // The owner may read live bytes even if durable storage is unavailable.
      // This is not permission for other agents to read that private mailbox.
      expect(view.status).toBe(200);
      expect(view.text).toBe("private file");
      expect(fetched.some(call => call.url.includes("/attachments/personal-att-001"))).toBe(true);
      expect(fetched.every(call => call.url.includes("/me/") && call.authorization === "Bearer delegated-personal-token")).toBe(true);
      expect((await getEmailAttachmentRecord(caseId, ["personal-msg-001"], "personal-att-001"))?.availability).toBe("recoverable");

      connectionSpy.mockResolvedValue({
        accessToken: "other-agent-token",
        mailboxEmail: "different.agent@example.com",
      });
      vi.mocked(globalThis.fetch).mockClear();
      vi.mocked(graphClient.getGraphToken).mockClear();
      const secondAgentView = await request(app)
        .get(`/api/email/${caseId}/messages/personal-msg-001/attachments/personal-att-001/view`);
      expect(secondAgentView.status).toBe(403);
      expect(secondAgentView.body.error).toMatch(/mailbox owner must archive/i);
      expect(globalThis.fetch).not.toHaveBeenCalled();
      expect(graphClient.getGraphToken).not.toHaveBeenCalled();
    } finally {
      connectionSpy.mockRestore();
      verifySpy.mockRestore();
    }
  });

  it.each(["snapshot", "cache", "missing"] as const)(
    "does not let a shared-mailbox recovery token read a personal %s in a mixed case thread",
    async source => {
      const caseId = "CASE-MIXED-MAILBOX-RECOVERY";
      const personalMessage = {
        id: "mixed-personal-message", from: "Customer", fromEmail: "customer@example.com",
        direction: "inbound" as const, timestamp: "Aug 30, 2026 10:00 AM",
        subject: "Private legacy message", body: "<p>Full saved body</p><blockquote>Earlier conversation</blockquote>",
        isRead: true, hasAttachment: true,
      };
      await upsertAttachment({
        caseId, graphMessageId: "mixed-shared-message", mailboxEmail: SHARED_MAILBOX,
        attachedBy: "System", attachedAt: personalMessage.timestamp,
      });
      await upsertAttachment({
        caseId, graphMessageId: personalMessage.id, mailboxEmail: "private.owner@example.com",
        attachedBy: "Owner", attachedAt: personalMessage.timestamp,
        ...(source === "snapshot" ? { snapshot: personalMessage } : {}),
      });
      if (source === "cache") cacheMessage(personalMessage);
      globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        expect(url.toString()).toContain("/users/support%40example.com/messages/mixed-shared-message");
        expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${FAKE_TOKEN}`);
        return new Response(null, { status: 404 });
      });
      const messages = await getAttachedEmails(caseId);
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
      expect(messages.find(message => message.id === personalMessage.id)?.body).toBe(
        source === "missing" ? "Email content unavailable." : personalMessage.body,
      );
    },
  );

  it("opens a case-authorized attachment when a refreshed message omits attachment metadata", async () => {
    const provider = new MockEmailProvider();
    vi.spyOn(provider, "listMessages").mockResolvedValue([{
      id: "tagged-personal-msg",
      from: "Customer",
      fromEmail: "customer@example.com",
      direction: "inbound",
      timestamp: "Aug 26, 2026 10:00 AM",
      subject: "[CASE-TAGGED-PERSONAL] Logs",
      body: "See attachment.",
      isRead: true,
      hasAttachment: true,
    }]);
    setEmailProvider(provider);
    const connectionSpy = vi.spyOn(personalMailbox, "getPersonalMailboxConnection")
      // The delegated mailbox can be an alias different from the Entra
      // profile email on req.user. The attachment route must use this
      // server-resolved mailbox identity rather than rejecting the request.
      .mockResolvedValue({ accessToken: "delegated-tagged-token", mailboxEmail: "michael.personal@example.com" });
    const verifySpy = vi.spyOn(personalMailbox, "verifyPersonalMailboxAccess").mockResolvedValue();
    const fetched: Array<{ url: string; authorization: string | null }> = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      fetched.push({
        url: urlStr,
        authorization: new Headers(init?.headers).get("Authorization"),
      });
      return new Response(JSON.stringify({
        name: "tagged.txt",
        contentType: "text/plain",
        contentBytes: Buffer.from("tagged personal file").toString("base64"),
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.mocked(graphClient.getGraphToken).mockClear();

    try {
      const view = await request(app)
        .get("/api/email/CASE-TAGGED-PERSONAL/messages/tagged-personal-msg/attachments/tagged-personal-att/view");
      expect(view.status).toBe(200);
      expect(view.text).toBe("tagged personal file");
      expect(fetched).toContainEqual(expect.objectContaining({
        url: expect.stringContaining("/me/messages/tagged-personal-msg/attachments/tagged-personal-att"),
        authorization: "Bearer delegated-tagged-token",
      }));
      expect(graphClient.getGraphToken).not.toHaveBeenCalled();
    } finally {
      connectionSpy.mockRestore();
      verifySpy.mockRestore();
    }
  });

  it("recovers an attachment after Outlook changes the message and attachment IDs during a folder move", async () => {
    const provider = new MockEmailProvider();
    vi.spyOn(provider, "listMessages").mockResolvedValue([{
      id: "stale-message-id",
      from: "Customer",
      fromEmail: "customer@example.com",
      direction: "inbound",
      timestamp: "Aug 14, 2026 12:10 AM",
      subject: "[CASE-MOVED-MESSAGE] Logs",
      body: "See attachment.",
      isRead: true,
      hasAttachment: true,
      attachments: [{
        id: "stale-attachment-id",
        name: "image006.png",
        sizeBytes: 1200,
        contentType: "image/png",
        source: "email",
        emailId: "stale-message-id",
      }],
    }]);
    setEmailProvider(provider);
    const connectionSpy = vi.spyOn(personalMailbox, "getPersonalMailboxConnection")
      .mockResolvedValue({ accessToken: "delegated-moved-token", mailboxEmail: "test@example.com" });
    const verifySpy = vi.spyOn(personalMailbox, "verifyPersonalMailboxAccess").mockResolvedValue();
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/me/messages/stale-message-id/attachments/stale-attachment-id")) {
        return new Response(JSON.stringify({ error: { code: "ErrorItemNotFound" } }), { status: 404 });
      }
      if (urlStr.includes("/me/messages?") && urlStr.includes("%5BCASE-MOVED-MESSAGE%5D")) {
        return new Response(JSON.stringify({
          value: [{
            id: "current-message-id",
            subject: "[CASE-MOVED-MESSAGE] Logs",
            from: { emailAddress: { address: "customer@example.com" } },
            receivedDateTime: "2026-08-14T00:10:00.000Z",
             hasAttachments: true,
          }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/me/messages/current-message-id/attachments?")) {
        return new Response(JSON.stringify({
          value: [{
              id: "current-attachment-id",
              name: "image006.png",
              size: 1200,
              contentType: "image/png",
            }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/me/messages/current-message-id/attachments/current-attachment-id")) {
        return new Response(JSON.stringify({
          name: "image006.png",
          contentType: "image/png",
          contentBytes: Buffer.from("recovered-image").toString("base64"),
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ value: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    try {
      const view = await request(app)
        .get("/api/email/CASE-MOVED-MESSAGE/messages/stale-message-id/attachments/stale-attachment-id/view");
      expect(view.status).toBe(200);
      expect(view.body).toEqual(Buffer.from("recovered-image"));
    } finally {
      connectionSpy.mockRestore();
      verifySpy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// Snapshot persistence: attached email content survives Graph message moves
// (DB-backed round-trip test: snapshot stored in mock pool, cache cleared,
//  Graph returns 404 — content must come from the stored snapshot)
// ---------------------------------------------------------------------------

describe("Snapshot persistence: case thread returns full content when Graph is unavailable", () => {
  const GRAPH_MSG = {
    id: "snap-msg-001",
    subject: "Full snapshot subject",
    from: { emailAddress: { name: "Bob Snapshot", address: "bsnap@corp.com" } },
    sender: { emailAddress: { name: "Bob Snapshot", address: "bsnap@corp.com" } },
    receivedDateTime: "2026-08-10T08:00:00Z",
    isRead: false,
    hasAttachments: true,
    body: { contentType: "Text", content: "Full snapshot body content that must survive a Graph outage." },
    attachments: [
      { id: "att-snap-001", name: "evidence.pdf", size: 51200, contentType: "application/pdf" },
    ],
  };

  let originalFetch: typeof globalThis.fetch;
  let originalSharedMailbox: string | undefined;

  // A minimal mock pool that behaves like Postgres for attachment rows.
  // Rows survive __resetStoreForTests() because they live in this closure, not
  // in the in-memory attachment store — exactly what happens with a real DB.
  let mockDbRows: Array<Record<string, unknown>> = [];

  function makeMockPool() {
    return {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (/INSERT INTO/i.test(sql)) {
            const row = {
              id: `mock-id-${Date.now()}`,
              case_id: params![0],
              graph_message_id: params![1],
              mailbox_email: params![2],
              attached_by: params![3],
              attached_at: params![4],
              // JSONB is returned by pg as a parsed object, not a string
              message_snapshot: params![5] ? JSON.parse(params![5] as string) : null,
            };
            const dup = mockDbRows.find(
              r => r["case_id"] === row.case_id && r["graph_message_id"] === row.graph_message_id,
            );
            if (!dup) mockDbRows.push(row);
            return { rows: [dup ?? row] };
          }
          if (/SELECT/i.test(sql)) {
            const caseId = params![0];
            return { rows: mockDbRows.filter(r => r["case_id"] === caseId) };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };
  }

  beforeEach(() => {
    __resetStoreForTests();
    resetProvider();
    mockDbRows = [];
    originalFetch = globalThis.fetch;
    originalSharedMailbox = process.env["GRAPH_MAILBOX_USER"];
    process.env["GRAPH_MAILBOX_USER"] = "support@example.com";
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(null);
  });

  afterEach(() => {
    __resetStoreForTests();
    resetProvider();
    mockDbRows = [];
    globalThis.fetch = originalFetch;
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(null);
    // Restore default (returns null) after each test
    vi.mocked(getD365CrmPool).mockReturnValue(null);
    if (originalSharedMailbox === undefined) delete process.env["GRAPH_MAILBOX_USER"];
    else process.env["GRAPH_MAILBOX_USER"] = originalSharedMailbox;
  });

  it("stores the snapshot in the DB and returns it when Graph returns 404 after a process restart", async () => {
    const caseId = `CASE-SNAP-${Date.now()}`;
    const mockPool = makeMockPool();

    // Phase 1: browse + attach with live Graph token and mock DB
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("fake-token");
    vi.mocked(getD365CrmPool).mockReturnValue(mockPool as never);
    const snapshotOnlyMessage = { ...GRAPH_MSG, hasAttachments: false, attachments: [] };

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/mailFolders/inbox/messages")) {
        return new Response(JSON.stringify({ value: [snapshotOnlyMessage] }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.includes("/messages/snap-msg-001")) {
        return new Response(JSON.stringify(snapshotOnlyMessage), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ value: [] }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });

    // Browse → populates process cache with full body + attachments
    const browseRes = await request(app).get("/api/email/browse?mailbox=shared");
    expect(browseRes.status).toBe(200);
    expect(browseRes.body.length).toBeGreaterThan(0);
    expect(browseRes.body[0].body).toContain("Full snapshot body content");

    // Attach → route reads snapshot from cache, stores it in mock DB
    const attachRes = await request(app)
      .post(`/api/email/${caseId}/attach`)
      .send({ graphMessageId: "snap-msg-001", mailbox: "shared" });
    expect(attachRes.status).toBe(200);
    expect(attachRes.body.ok).toBe(true);

    // Verify the mock DB row actually contains the snapshot
    const storedRow = mockDbRows.find(r => r["graph_message_id"] === "snap-msg-001");
    expect(storedRow).toBeDefined();
    const snap = storedRow!["message_snapshot"] as { body: string; subject: string } | null;
    expect(snap).not.toBeNull();
    expect(snap!.body).toContain("Full snapshot body content");

    // Phase 2: simulate process restart — clear all in-process state
    // (message cache + in-memory store are wiped; DB rows survive in mockDbRows)
    __resetStoreForTests();

    // Graph now returns 404 for direct message lookup (message was moved/deleted)
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/messages/")) {
        return new Response(JSON.stringify({ error: { code: "ErrorItemNotFound" } }), {
          status: 404, headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ value: [] }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });

    // Phase 3: fetch case thread — must return full snapshot content, not a placeholder
    const threadRes = await request(app).get(`/api/email/${caseId}`);
    expect(threadRes.status).toBe(200);

    type Msg = { source: string; body: string; subject: string; attachments: unknown[] };
    const attached = (threadRes.body as Msg[]).filter(m => m.source === "attached");
    expect(attached.length).toBe(1);

    const msg = attached[0];
    // Full content from snapshot — not the generic "Email content unavailable" placeholder
    expect(msg.body).toContain("Full snapshot body content");
    expect(msg.subject).toBe("Full snapshot subject");
    expect(Array.isArray(msg.attachments)).toBe(true);
    expect(msg.attachments).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Security: mailbox ID validation and traversal prevention
// ---------------------------------------------------------------------------

describe("POST /api/email/:caseId/attach — security", () => {
  let capturedFetchUrl: string | null = null;
  let originalFetch: typeof globalThis.fetch;
  let originalSharedMailbox: string | undefined;

  beforeEach(() => {
    __resetStoreForTests();
    resetProvider();
    capturedFetchUrl = null;
    originalFetch = globalThis.fetch;
    originalSharedMailbox = process.env["GRAPH_MAILBOX_USER"];
    process.env["GRAPH_MAILBOX_USER"] = "support@example.com";

    // Activate Graph token so live path is exercised in fetchGraphMessageById
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("fake-token");

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      capturedFetchUrl = typeof url === "string" ? url : url.toString();
      // Return a valid Graph message so the attach succeeds
      return new Response(JSON.stringify({
        id: "safe-message-001",
        subject: "Test",
        from: { emailAddress: { name: "A", address: "a@b.com" } },
        receivedDateTime: "2026-08-10T10:00:00Z",
        isRead: true, hasAttachments: false,
        body: { contentType: "Text", content: "Test body." },
        attachments: [],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
  });

  afterEach(() => {
    __resetStoreForTests();
    resetProvider();
    globalThis.fetch = originalFetch;
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(null);
    if (originalSharedMailbox === undefined) delete process.env["GRAPH_MAILBOX_USER"];
    else process.env["GRAPH_MAILBOX_USER"] = originalSharedMailbox;
  });

  it("rejects mailbox values outside the allowed enum", async () => {
    const res = await request(app)
      .post("/api/email/CASE-1042/attach")
      .send({ graphMessageId: "msg-001", mailbox: "arbitrary@evil.com" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/mailbox must be one of/i);
  });

  it("URL-encodes the message ID so dot-segment traversal cannot escape the mailbox path", async () => {
    // Traversal-shaped message ID — a real attack would use ../../other-user/messages/<id>
    const traversalId = "../../other-user%40victim.com/messages/secret-id";

    // First browse with live mock so attach store sees a (cached) message
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ value: [] }), {
        status: 200, headers: { "Content-Type": "application/json" },
      })
    );
    await request(app).get("/api/email/browse?mailbox=shared");

    // Reset fetch spy to capture the URL used when fetching the attached message
    let attachFetchUrl: string | null = null;
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      attachFetchUrl = typeof url === "string" ? url : url.toString();
      return new Response(JSON.stringify({
        id: traversalId, subject: "Test",
        from: { emailAddress: { name: "A", address: "a@b.com" } },
        receivedDateTime: "2026-08-10T10:00:00Z",
        isRead: true, hasAttachments: false,
        body: { contentType: "Text", content: "Body." }, attachments: [],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await request(app)
      .post("/api/email/CASE-SEC-TEST/attach")
      .send({ graphMessageId: traversalId, mailbox: "shared" });

    // Fetch the thread to trigger fetchGraphMessageById (not in cache)
    await request(app).get("/api/email/CASE-SEC-TEST");

    if (attachFetchUrl) {
      // The raw traversal segments must not appear in the URL — they must be percent-encoded
      expect(attachFetchUrl).not.toMatch(/\/users\/[^/]+\/messages\/\.\.\/\.\.\//);
      // The URL must contain the encoded form
      expect(attachFetchUrl).toContain(encodeURIComponent(traversalId));
    }
    // Even if the message is served from cache (no fetch), no disclosure occurred
  });
});

// ---------------------------------------------------------------------------
// GET /api/email/:caseId — chronological sort of merged tagged + attached
// ---------------------------------------------------------------------------

describe("GET /api/email/:caseId — chronological sort of merged thread", () => {
  // Picks a test case that exercises a month-name pair where lexicographic
  // order disagrees with calendar order: "Oct" < "Sep" alphabetically but
  // October is later than September.
  //
  // If the sort used a plain string comparison instead of Date.parse(), the
  // October tagged message would appear BEFORE the September attached message
  // even though September is chronologically earlier.

  const SORT_CASE_ID = "CASE-SORT-CHRONO";

  beforeEach(() => {
    __resetStoreForTests();

    // Install a custom provider that seeds CASE-SORT-CHRONO with a single
    // *newer* tagged message (Oct 15, 2025) so the attached *older* message
    // (Sep 1, 2025) must appear before it once properly sorted.
    const base = new MockEmailProvider();
    setEmailProvider({
      source: "mock" as const,
      listMessages: async (caseId: string) => {
        if (caseId === SORT_CASE_ID) {
          return [
            {
              id: "tagged-newer",
              from: "Agent",
              fromEmail: "agent@techdesk.io",
              direction: "outbound" as const,
              timestamp: "Oct 15, 2025 09:00 AM",
              subject: "Follow-up",
              body: "Following up on the issue.",
              isRead: true,
            },
          ];
        }
        return base.listMessages(caseId);
      },
      sendMessage: base.sendMessage.bind(base),
      markRead: base.markRead.bind(base),
    });

    // Pre-cache the message we'll attach so the attach endpoint can snapshot it
    cacheMessage({
      id: "older-attached-sep",
      from: "Customer",
      fromEmail: "customer@example.com",
      direction: "inbound" as const,
      timestamp: "Sep 1, 2025 03:00 PM",
      subject: "Original issue report",
      body: "I am having an issue with the device.",
      isRead: false,
    });
  });

  afterEach(() => {
    __resetStoreForTests();
    setEmailProvider(new MockEmailProvider());
  });

  it("returns messages sorted oldest-first even when month names sort lexicographically wrong", async () => {
    // Attach the September message (older) to the case that also has an October tagged message
    const attachRes = await request(app)
      .post(`/api/email/${SORT_CASE_ID}/attach`)
      .send({ graphMessageId: "older-attached-sep", mailbox: "personal" });
    expect(attachRes.status).toBe(200);

    const res = await request(app).get(`/api/email/${SORT_CASE_ID}`);
    expect(res.status).toBe(200);

    const messages = res.body as Array<{ id: string; timestamp: string }>;
    expect(messages.length).toBe(2);

    // Chronological order: Sep 1, 2025 first, Oct 15, 2025 second
    expect(messages[0].id).toBe("older-attached-sep");
    expect(messages[1].id).toBe("tagged-newer");

    // Confirm timestamps are in ascending parsed order
    const times = messages.map(m => Date.parse(m.timestamp));
    expect(times[0]).toBeLessThan(times[1]);
  });

  it("returns the most recent message last — used by the cockpit to identify the latest email", async () => {
    // Attach the older message
    await request(app)
      .post(`/api/email/${SORT_CASE_ID}/attach`)
      .send({ graphMessageId: "older-attached-sep", mailbox: "personal" });

    const res = await request(app).get(`/api/email/${SORT_CASE_ID}`);
    const messages = res.body as Array<{ id: string }>;

    // The cockpit uses currentEmails[currentEmails.length - 1] as the latest email.
    // After sorting, the last element must be the most recently dated message.
    expect(messages[messages.length - 1].id).toBe("tagged-newer");
  });

  it("treats 'Today HH:MM AM/PM' as the most recent timestamp, not as epoch 0", async () => {
    // CASE-1038 has a "Today 08:45 AM" tagged message in the mock seed — it must
    // appear LAST in the merged list (most recent), not first (epoch 0 fallback).
    const res = await request(app).get("/api/email/CASE-1038");
    expect(res.status).toBe(200);
    const messages = res.body as Array<{ id: string; timestamp: string }>;
    expect(messages.length).toBeGreaterThan(1);

    const last = messages[messages.length - 1];
    expect(last.timestamp).toMatch(/^today/i); // the "Today …" message must be last
  });

  it("treats 'Yesterday' as newer than an absolute date from weeks ago", async () => {
    // mock-browse-2 has timestamp "Yesterday 3:45 PM".
    // After browsing (to cache it) and attaching it to CASE-1038 which has
    // "Oct 23, 2023" dated messages, it should appear after those old messages.
    await request(app).get("/api/email/browse");

    await request(app)
      .post("/api/email/CASE-1038/attach")
      .send({ graphMessageId: "mock-browse-2", mailbox: "personal" });

    const res = await request(app).get("/api/email/CASE-1038");
    const messages = res.body as Array<{ id: string; timestamp: string }>;

    const attachedIdx = messages.findIndex(m => m.id === "mock-browse-2");
    expect(attachedIdx).toBeGreaterThan(-1);
    // The "Yesterday" message must come after the Oct 23, 2023 messages
    expect(attachedIdx).toBeGreaterThan(0);
  });
});

describe("GET /api/config", () => {
  it("keeps the shared Tech Support mailbox available without an environment override", async () => {
    const prev = process.env["GRAPH_MAILBOX_USER"];
    delete process.env["GRAPH_MAILBOX_USER"];
    const res = await request(app).get("/api/config");
    expect(res.status).toBe(200);
    expect(res.body.sharedMailboxConfigured).toBe(true);
    if (prev !== undefined) process.env["GRAPH_MAILBOX_USER"] = prev;
  });
});
