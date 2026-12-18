import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { startLocalPostgres } from "../test/local-postgres.js";

const h = vi.hoisted(() => ({
  pool: undefined as Pool | undefined,
  graph: vi.fn(), archive: vi.fn(), personal: vi.fn(),
  acquisitionFailure: false,
}));
// All SQL below runs against an isolated real PostgreSQL with a bounded pool.
// Only Microsoft/network dependencies and the pool destination are replaced.
vi.mock("../lib/d365crm-db.js", async () => {
  const { CaseDatabaseError } = await import("../lib/case-database-error.js");
  return {
    getD365CrmPool: () => h.pool,
    acquireOutlookCaseClient: async () => {
      try {
        if (h.acquisitionFailure) throw new Error("connect ETIMEDOUT private-host");
        return await h.pool!.connect();
      } catch (error) { throw new CaseDatabaseError(error); }
    },
  };
});
vi.mock("../lib/personal-email-triage-store.js", async original => ({
  ...await original<typeof import("../lib/personal-email-triage-store.js")>(),
  getPersonalMailboxConnection: h.personal, verifyPersonalMailboxAccess: vi.fn(),
}));
vi.mock("../lib/support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.test" }));
vi.mock("../lib/graph-mail-read.js", async original => ({
  ...await original<typeof import("../lib/graph-mail-read.js")>(), readGraphMailJson: h.graph,
}));
vi.mock("../lib/case-email-attachment-store.js", () => ({
  archiveGraphEmailAttachments: h.archive,
  listEmailAttachmentRecords: vi.fn(async () => []),
}));
vi.mock("../lib/email-case-intake.js", () => ({ analyzeInboundEmail: vi.fn() }));
vi.mock("../lib/next-step.js", () => ({ suggestNextStep: vi.fn() }));
vi.mock("../lib/outlook-compose-subject.js", () => ({ checkComposeSubject: vi.fn(), ComposeSubjectError: class extends Error {} }));
vi.mock("../lib/logger.js", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { outlookRouter } from "./outlook.js";
import { runTechDeskMigration } from "../lib/crm-techdesk-migrate.js";
import { logger } from "../lib/logger.js";
import { GraphMailReadError } from "../lib/graph-mail-read.js";
import { PersonalMailboxError } from "../lib/personal-email-triage-store.js";

let database: ReturnType<typeof startLocalPostgres>;
let admin: Pool;
const actor = { id: "agent", email: "agent@example.test", firstName: null, lastName: null, profileImageUrl: null };
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = actor; req.log = logger; next(); });
app.use("/api", outlookRouter);
const review = {
  title: "Reviewed machine issue", accountId: "customer", description: "Reviewed details", priority: "MEDIUM",
  category: "Other", newContact: { accountId: "customer", name: "Test Contact", email: "customer@example.test" },
  newAsset: { accountId: "customer", name: "Test Machine", serialNumber: "serial" },
};
function create(id: string, mode = "support", data = review) {
  return request(app).post("/api/outlook/message/create").send({ reference: { messageId: id, mode }, review: data });
}
function link(id: string, caseId: string) {
  return request(app).post("/api/outlook/message/link").send({ messageId: id, mode: "support", caseId });
}
async function counts() {
  const { rows } = await admin.query(`SELECT
    (SELECT count(*)::int FROM crm.techdesk_case) AS cases,
    (SELECT count(*)::int FROM crm.techdesk_contact) AS contacts,
    (SELECT count(*)::int FROM crm.techdesk_asset) AS assets,
    (SELECT count(*)::int FROM crm.techdesk_case_email_attachments) AS evidence`);
  return rows[0];
}

beforeAll(async () => {
  database = startLocalPostgres();
  h.pool = database.pool(2);
  admin = database.pool(2);
  await admin.query(`CREATE SCHEMA crm;
    CREATE TABLE crm.systemuser (fullname text, internalemailaddress text, domainname text,
      isdisabled boolean, isintegrationuser boolean, islicensed boolean);
    CREATE TABLE crm.contact (contactid uuid, emailaddress1 text);`);
  expect(await runTechDeskMigration()).toBe(true);
  // Keep requests overlapping long enough to exercise real pool contention.
  await admin.query(`CREATE FUNCTION crm.slow_test_insert() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(0.025); RETURN NEW; END $$;
    CREATE TRIGGER slow_insert BEFORE INSERT ON crm.techdesk_case FOR EACH ROW EXECUTE FUNCTION crm.slow_test_insert();`);
}, 20_000);
afterAll(async () => {
  await h.pool?.end();
  await admin?.end();
  database?.stop();
});
beforeEach(async () => {
  vi.clearAllMocks();
  h.acquisitionFailure = false;
  await admin.query(`TRUNCATE crm.techdesk_case, crm.techdesk_contact, crm.techdesk_asset, crm.techdesk_case_email_attachments;
    DROP TRIGGER IF EXISTS fail_evidence ON crm.techdesk_case_email_attachments;
    DROP TRIGGER IF EXISTS fail_case ON crm.techdesk_case;`);
  h.personal.mockResolvedValue({ accessToken: "test-token", mailboxEmail: actor.email });
  h.graph.mockImplementation(async (url: string) => {
    const id = decodeURIComponent(url.split("/messages/")[1].split("?")[0]);
    return {
      id, subject: "Machine issue", body: { contentType: "html", content: "<p>Help</p>" },
      from: { emailAddress: { address: "customer@example.test", name: "Customer" } },
      receivedDateTime: "2026-11-16T12:00:00Z", internetMessageId: `<${id}@example.test>`,
      hasAttachments: true, attachments: [{ id: "file", name: "test.pdf", size: 10, contentType: "application/pdf" }],
    };
  });
  // Would time out if archival still ran while holding the sole free client.
  h.archive.mockImplementation(async () => { await h.pool!.query("SELECT 1"); });
});

describe("Outlook reviewed intake under bounded real PostgreSQL pool pressure", () => {
  it("creates distinct messages with just one available connection and no nested acquisitions", async () => {
    const occupied = await h.pool!.connect();
    const connect = vi.spyOn(h.pool!, "connect");
    try {
      const responses = await Promise.all(Array.from({ length: 12 }, (_, i) => create(`message-${i}`, i % 2 ? "personal" : "support")));
      expect(responses.map(r => r.status)).toEqual(Array(12).fill(201));
      expect(new Set(responses.map(r => r.body.caseId)).size).toBe(12);
      expect(await counts()).toEqual({ cases: 12, contacts: 12, assets: 12, evidence: 12 });
      expect(h.graph).toHaveBeenCalledTimes(12);
      // One lock connection plus one post-lock archive query per request.
      expect(connect).toHaveBeenCalledTimes(24);
    } finally { connect.mockRestore(); occupied.release(); }
  });

  it("deduplicates concurrent creates including contact/asset and evidence", async () => {
    const responses = await Promise.all(Array.from({ length: 8 }, () => create("same")));
    expect(responses.some(r => r.status === 201)).toBe(true);
    expect(responses.every(r => [201, 409].includes(r.status))).toBe(true);
    expect(await counts()).toEqual({ cases: 1, contacts: 1, assets: 1, evidence: 1 });
    const retry = await create("same");
    expect(retry.status).toBe(201);
    expect(await counts()).toEqual({ cases: 1, contacts: 1, assets: 1, evidence: 1 });
  });

  it("respects another session's message lock without holding a pool slot waiting", async () => {
    const other = await admin.connect();
    const key = "outlook:support@example.test:locked";
    try {
      await other.query("SELECT pg_advisory_lock(hashtext($1))", [key]);
      expect((await create("locked")).status).toBe(409);
      expect((await create("unrelated")).status).toBe(201);
    } finally { await other.query("SELECT pg_advisory_unlock(hashtext($1))", [key]); other.release(); }
    expect((await create("locked")).status).toBe(201);
    const locks = await admin.query("SELECT * FROM pg_locks WHERE locktype='advisory'");
    expect(locks.rows).toHaveLength(0);
  });

  it("resumes committed creation after evidence failure without duplicating new records", async () => {
    await admin.query(`CREATE OR REPLACE FUNCTION crm.reject_test_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'private SQL detail'; END $$;
      CREATE TRIGGER fail_evidence BEFORE INSERT ON crm.techdesk_case_email_attachments
      FOR EACH ROW EXECUTE FUNCTION crm.reject_test_write();`);
    const failed = await create("partial");
    expect(failed.status).toBe(503);
    expect(failed.body.caseId).toMatch(/^CASE-/);
    expect(failed.body.error).toContain("Retry here to resume");
    expect(await counts()).toEqual({ cases: 1, contacts: 1, assets: 1, evidence: 0 });
    await admin.query("DROP TRIGGER fail_evidence ON crm.techdesk_case_email_attachments");
    const retried = await create("partial");
    expect(retried.status).toBe(201);
    expect(retried.body.caseId).toBe(failed.body.caseId);
    expect(await counts()).toEqual({ cases: 1, contacts: 1, assets: 1, evidence: 1 });
  });

  it("rolls back contacts and assets when case insertion fails", async () => {
    await admin.query(`CREATE OR REPLACE FUNCTION crm.reject_test_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'private SQL detail'; END $$;
      CREATE TRIGGER fail_case BEFORE INSERT ON crm.techdesk_case FOR EACH ROW EXECUTE FUNCTION crm.reject_test_write();`);
    const failed = await create("rollback");
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: "The case database is temporarily unavailable. Please try again." });
    expect(await counts()).toEqual({ cases: 0, contacts: 0, assets: 0, evidence: 0 });
    await admin.query("DROP TRIGGER fail_case ON crm.techdesk_case");
    expect((await create("rollback")).status).toBe(201);
  });

  it("retries archival after evidence committed without creating another case", async () => {
    h.archive.mockRejectedValueOnce(new Error("storage unavailable"));
    const failed = await create("archive-retry");
    expect(failed.status).toBe(503);
    expect(await counts()).toEqual({ cases: 1, contacts: 1, assets: 1, evidence: 1 });
    const retried = await create("archive-retry");
    expect(retried.status).toBe(201);
    expect(retried.body.caseId).toBe(failed.body.caseId);
    expect(await counts()).toEqual({ cases: 1, contacts: 1, assets: 1, evidence: 1 });
  });

  it("keeps concurrent create/link decisions on one case and rejects a different linked case", async () => {
    const existing = await create("existing");
    const results = await Promise.all([create("race"), link("race", existing.body.caseId)]);
    expect(results.every(r => [200, 201, 409].includes(r.status))).toBe(true);
    const { rows } = await admin.query("SELECT DISTINCT case_id FROM crm.techdesk_case_email_attachments WHERE graph_message_id='race'");
    expect(rows).toHaveLength(1);
    const linked = await link("manual-link", existing.body.caseId);
    expect(linked.status).toBe(200);
    const countBefore = await counts();
    expect((await create("manual-link")).status).toBe(409);
    expect(await counts()).toEqual(countBefore);
  });

  it("reports exhausted pool and connection failures without Microsoft reconnect advice or driver details", async () => {
    const clients = await Promise.all([h.pool!.connect(), h.pool!.connect()]);
    try {
      const failed = await create("pool-full");
      expect(failed.status).toBe(503);
      expect(failed.body).toEqual({ error: "The case database is temporarily unavailable. Please try again." });
    } finally { clients.forEach(c => c.release()); }
    h.acquisitionFailure = true;
    const failed = await create("connect-failure");
    expect(failed.status).toBe(503);
    expect(failed.body.error).toContain("case database");
    expect(JSON.stringify(failed.body)).not.toMatch(/private|ETIMEDOUT|Microsoft/);
    expect(await counts()).toEqual({ cases: 0, contacts: 0, assets: 0, evidence: 0 });
  });

  it("preserves mailbox authorization and distinguishes Microsoft failures", async () => {
    h.graph.mockRejectedValueOnce(new GraphMailReadError(403));
    expect((await create("forbidden")).status).toBe(403);
    h.graph.mockRejectedValueOnce(new GraphMailReadError(503));
    const unavailable = await create("graph-unavailable");
    expect(unavailable.body.error).toContain("Microsoft mail is temporarily unavailable");
    h.personal.mockRejectedValueOnce(new Error("token storage database timeout"));
    const unknown = await create("token-storage-failure");
    expect(unknown.status).toBe(503);
    expect(unknown.body.error).not.toContain("Microsoft");
    h.personal.mockRejectedValueOnce(new PersonalMailboxError("not connected", "not_connected"));
    expect((await create("not-connected")).status).toBe(403);
    expect(await counts()).toEqual({ cases: 0, contacts: 0, assets: 0, evidence: 0 });
  });
});
