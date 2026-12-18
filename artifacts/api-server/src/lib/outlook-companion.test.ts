import { beforeEach, describe, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({
  query: vi.fn(), connect: vi.fn(), release: vi.fn(), activity: vi.fn(),
  getCase: vi.fn(async () => ({ id: "CASE-01069" })),
  graph: vi.fn(), save: vi.fn(), anchors: vi.fn(async () => []), archive: vi.fn(),
  personal: vi.fn(async () => ({ accessToken: "test-only-token", mailboxEmail: "agent@example.invalid" })),
}));
vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: () => ({ connect: f.connect }), acquireOutlookCaseClient: f.connect,
}));
vi.mock("./case-store.js", () => ({ getCase: f.getCase, recordCaseActivity: f.activity }));
vi.mock("./graph-client.js", () => ({ GRAPH_BASE: "https://graph.example.invalid/v1.0", getGraphToken: async () => "test-only-shared-token" }));
vi.mock("./support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.invalid" }));
vi.mock("./personal-email-triage-store.js", async original => ({
  ...await original<typeof import("./personal-email-triage-store.js")>(),
  getPersonalMailboxConnection: f.personal, verifyPersonalMailboxAccess: vi.fn(),
}));
vi.mock("./graph-mail-read.js", async (original) => ({
  ...await original<typeof import("./graph-mail-read.js")>(), readGraphMailJson: f.graph,
}));
vi.mock("./email-attach-store.js", () => ({ getEmailLinkAnchors: f.anchors }));
vi.mock("./case-email-evidence.js", () => ({ saveCaseEmailEvidence: f.save }));
vi.mock("./case-email-attachment-store.js", () => ({ archiveGraphEmailAttachments: f.archive }));
vi.mock("./email-store.js", () => ({ normalizeGraphMessage: (raw: Record<string, unknown>, direction: string) => ({
  id: raw.id, direction, subject: raw.subject, from: "Customer", fromEmail: "customer@example.invalid",
  body: "<p>Machine help</p>", isRead: true, attachments: [], __isoTime: "2026-10-30T12:00:00Z",
}) }));
import { quickUpdateCase, readOutlookMessage, admitOutlookMessage, reviewedOutlookOwner, withOutlookMessageLock } from "./outlook-companion";
import { GraphMailReadError } from "./graph-mail-read";
import { PersonalMailboxError } from "./personal-email-triage-store";
const actor = { id: "pilot-agent", email: "agent@example.invalid", firstName: null, lastName: null, profileImageUrl: null };
const row = { assigned_to: "Unassigned", next_action_by: "", modified_at: "Oct 30, 2026 12:00 PM", status: "In Progress" };
const input = {
  assignedTo: "Waiting on Customer", nextActionBy: "2026-11-01T12:00:00Z",
  expectedAssignedTo: "Unassigned", expectedNextActionBy: "", expectedModifiedAt: row.modified_at, note: "Follow up",
};
beforeEach(() => {
  vi.clearAllMocks();
  f.connect.mockResolvedValue({ query: f.query, release: f.release });
  f.query.mockImplementation(async (sql: string) => ({ rows: sql.startsWith("SELECT") ? [{ ...row }] : [] }));
  f.graph.mockResolvedValue({ id: "immutable-id", subject: "Machine help", isDraft: false, from: { emailAddress: { address: "customer@example.invalid" } } });
  f.anchors.mockResolvedValue([]);
});

describe("Outlook session lock cleanup", () => {
  beforeEach(() => {
    f.query.mockImplementation(async (sql: string) => ({
      rows: sql.includes("pg_try_advisory_lock") ? [{ locked: true }] : [{ unlocked: true }],
    }));
  });
  it("borrows one client and unlocks before returning it to the pool", async () => {
    await withOutlookMessageLock("SUPPORT@example.test", "item", async client => {
      expect(client.query).toBe(f.query);
      await client.query("BEGIN");
      await client.query("COMMIT");
    });
    expect(f.connect).toHaveBeenCalledOnce();
    expect(f.query).toHaveBeenLastCalledWith("SELECT pg_advisory_unlock(hashtext($1)) AS unlocked", ["outlook:support@example.test:item"]);
    expect(f.release).toHaveBeenCalledExactlyOnceWith(false);
  });
  it("returns a busy response without running the action or retaining a waiter", async () => {
    f.query.mockResolvedValueOnce({ rows: [{ locked: false }] });
    const action = vi.fn();
    await expect(withOutlookMessageLock("support", "item", action)).rejects.toMatchObject({ status: 409 });
    expect(action).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledExactlyOnceWith(false);
  });
  it("destroys the connection when the lock query fails", async () => {
    f.query.mockRejectedValueOnce(new Error("connection lost"));
    await expect(withOutlookMessageLock("support", "item", vi.fn())).rejects.toThrow("case database");
    expect(f.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it("destroys failed transactions rather than returning a session lock to the pool", async () => {
    const failure = new Error("rollback also failed");
    await expect(withOutlookMessageLock("support", "item", async () => { throw failure; })).rejects.toBe(failure);
    expect(f.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it.each(["error", "false"])("discards the client on unlock %s without losing a committed result", async failure => {
    f.query.mockImplementation(async (sql: string) => {
      if (sql.includes("pg_try")) return { rows: [{ locked: true }] };
      if (failure === "error") throw new Error("connection lost at unlock");
      return { rows: [{ unlocked: false }] };
    });
    await expect(withOutlookMessageLock("support", "item", async () => "saved")).resolves.toBe("saved");
    expect(f.release).toHaveBeenCalledExactlyOnceWith(true);
  });
});
describe("Outlook companion authority and quick updates", () => {
  it("defaults non-shortlisted creators to Unassigned without using their account ID", () => {
    expect(reviewedOutlookOwner(undefined, actor)).toBe("Unassigned");
    expect(reviewedOutlookOwner(undefined, { ...actor, email: null })).toBe("Unassigned");
  });
  it("attributes admitted email evidence to the authenticated creator", async () => {
    await admitOutlookMessage(actor, { messageId: "selected-id", mode: "support" }, "CASE-01069");
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({
      caseId: "CASE-01069", attachedBy: actor.id,
    }), undefined);
  });
  it("uses the agent's delegated token for the exact shared-mailbox message", async () => {
    const result = await readOutlookMessage(actor, { messageId: "selected-id", mode: "support" });
    expect(f.personal).toHaveBeenCalledWith(actor.id);
    expect(f.graph).toHaveBeenCalledWith(
      expect.stringContaining("/users/support%40example.invalid/messages/selected-id"),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer test-only-token" }) }),
    );
    expect(result.mailbox.accessToken).toBe("test-only-token");
  });
  it("denies shared mailbox reads without an agent connection before accessing Graph", async () => {
    f.personal.mockRejectedValueOnce(new PersonalMailboxError("not connected", "not_connected"));
    await expect(admitOutlookMessage(actor, { messageId: "private-id", mode: "support" }, "CASE-01069")).rejects.toMatchObject({ status: 403 });
    expect(f.graph).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  });
  it("denies admission when Graph rejects the agent's permission on the shared message", async () => {
    f.graph.mockRejectedValueOnce(new GraphMailReadError(403));
    await expect(admitOutlookMessage(actor, { messageId: "private-id", mode: "support" }, "CASE-01069")).rejects.toMatchObject({ status: 403 });
    expect(f.anchors).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
    expect(f.archive).not.toHaveBeenCalled();
  });
  it("uses only the authenticated agent's delegated personal mailbox", async () => {
    const result = await readOutlookMessage(actor, { messageId: "selected-id", mode: "personal" });
    expect(f.personal).toHaveBeenCalledWith(actor.id);
    expect(f.graph.mock.calls[0]![0]).toContain("/me/messages/selected-id");
    expect(result.mailbox.mailboxEmail).toBe("agent@example.invalid");
  });
  it("rejects unsent drafts before analysis or admission", async () => {
    f.graph.mockResolvedValue({ id: "draft-id", isDraft: true });
    await expect(admitOutlookMessage(actor, { messageId: "draft-id", mode: "support" }, "CASE-01069")).rejects.toMatchObject({ status: 409 });
    expect(f.save).not.toHaveBeenCalled();
  });
  it("stores canonical customer responsibility and activity in the same transaction", async () => {
    await quickUpdateCase("CASE-01069", input, actor);
    const update = f.query.mock.calls.find(([sql]) => sql.startsWith("UPDATE"))!;
    expect(update[1]).toEqual(["CASE-01069", "Customer", input.nextActionBy]);
    expect(f.activity).toHaveBeenCalledWith("CASE-01069", expect.objectContaining({ query: f.query }));
    expect(f.query).toHaveBeenCalledWith("COMMIT");
  });
  it("keeps both fields unchanged on a stale edit", async () => {
    await expect(quickUpdateCase("CASE-01069", { ...input, expectedAssignedTo: "Other" }, actor)).rejects.toMatchObject({ status: 409 });
    expect(f.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE"))).toBe(false);
    expect(f.query).toHaveBeenCalledWith("ROLLBACK");
  });
  it("does not reopen or update closed cases", async () => {
    f.query.mockImplementation(async (sql: string) => ({ rows: sql.startsWith("SELECT") ? [{ ...row, status: "Closed" }] : [] }));
    await expect(quickUpdateCase("CASE-01069", input, actor)).rejects.toMatchObject({ status: 409 });
    expect(f.activity).not.toHaveBeenCalled();
  });
  it("rejects newly assigned unknown employees and invalid due dates", async () => {
    await expect(quickUpdateCase("CASE-01069", { ...input, assignedTo: "unknown@example.invalid" }, actor)).rejects.toMatchObject({ status: 400 });
    await expect(quickUpdateCase("CASE-01069", { ...input, nextActionBy: "not-a-date" }, actor)).rejects.toMatchObject({ status: 400 });
    expect(f.connect).not.toHaveBeenCalled();
  });
});
