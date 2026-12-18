import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachRecord } from "../lib/email-attach-store.js";
import router from "./email.js";
const h = vi.hoisted(() => ({
  refresh: vi.fn().mockResolvedValue([]), personal: vi.fn(), token: vi.fn(),
  records: [] as AttachRecord[], send: vi.fn(), list: vi.fn().mockResolvedValue([]),
}));
const emails = [{
  id: "case-mail-11111111-1111-4111-8111-111111111111", from: "Owner", fromEmail: "owner@example.test",
  direction: "outbound", timestamp: "2026-10-09T12:00:00Z", subject: "[CASE-1069] Response",
  body: "<p>Response</p><blockquote>All prior replies and forwards</blockquote>", isRead: true, source: "attached",
}];
vi.mock("../lib/email-store", () => ({ getEmailProvider: () => ({ source: "graph", listMessages: h.list }) }));
vi.mock("../lib/case-email-history.js", () => ({ refreshSharedCaseEmails: h.refresh, sendWithSharedCaseHistory: h.send }));
vi.mock("../lib/email-attach-store", async importOriginal => {
  const actual = await importOriginal<typeof import("../lib/email-attach-store.js")>();
  return {
    ...actual, getAttachedEmails: async () => emails, getAttachRecords: async (id: string) => h.records.filter(record => record.caseId === id),
    browseInbox: vi.fn(), upsertAttachment: vi.fn(), fetchMessageSnapshot: vi.fn(),
  };
});
vi.mock("../lib/personal-email-triage-store.js", () => {
  class PersonalMailboxError extends Error { code = "not_connected"; }
  return {
    PersonalMailboxError, verifyPersonalMailboxAccess: vi.fn(),
    getPersonalMailboxConnection: async (agent: string) => {
      h.personal(agent);
      if (agent === "other-agent") throw new PersonalMailboxError("No personal mailbox connection");
      return { accessToken: "fake-own-token", mailboxEmail: "owner@example.test" };
    },
  };
});
const app = express();
app.use(express.json(), (req, _res, next) => {
  Object.assign(req, { user: { id: req.headers["x-fixture-agent"], email: "fixture@example.test" }, isAuthenticated: () => true, log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } });
  next();
});
app.use(router);
beforeEach(() => {
  vi.clearAllMocks(); vi.unstubAllGlobals(); h.records = [];
  h.send.mockResolvedValue({ ...emails[0], caseHistorySaved: true });
});
describe("case reply source authorization", () => {
  const sourceRecord = (mailboxEmail = "owner@example.test"): AttachRecord => ({
    id: "stored-email", caseId: "CASE-1069", mailboxEmail, graphMessageId: emails[0]!.id,
    attachedBy: "owner-agent", attachedAt: "2026-10-09T12:00:00Z",
    snapshot: { ...emails[0], sourceGraphMessageId: "actual-graph-source", smtpMessageId: "<original@example.test>" } as AttachRecord["snapshot"],
  });
  const send = (caseId = "CASE-1069") => request(app).post(`/email/${caseId}/send`).set("x-fixture-agent", "owner-agent")
    .send({ subject: "RE: Installation", body: "Response", toEmail: "customer@example.test", replyToMessageId: emails[0]!.id });
  it("resolves the shared case email ID to the sender's actual Graph message ID", async () => {
    h.records.push(sourceRecord());
    await send().expect(200);
    expect(h.send).toHaveBeenCalledWith("CASE-1069", expect.objectContaining({
      replyToGraphMessageId: "actual-graph-source", senderEmail: "owner@example.test",
    }), "owner-agent");
  });
  it("does not accept an email that belongs to a different case", async () => {
    h.records.push(sourceRecord());
    await send("CASE-2048").expect(400);
    expect(h.send).not.toHaveBeenCalled();
  });
  it("uses only the sender's own mailbox copy for a shared email originally admitted by someone else", async () => {
    h.records.push(sourceRecord("other@example.test"));
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ value: [{ id: "own-copy", internetMessageId: "<original@example.test>" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await send().expect(200);
    expect(h.send).toHaveBeenCalledWith("CASE-1069", expect.objectContaining({ replyToGraphMessageId: "own-copy" }), "owner-agent");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/me/messages?");
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain("other");
  });
});
describe("Shared case email GET", () => {
  it("returns identical full history to the owner and an agent with no personal connection", async () => {
    const owner = await request(app).get("/email/CASE-1069").set("x-fixture-agent", "owner-agent").expect(200);
    const other = await request(app).get("/email/CASE-1069").set("x-fixture-agent", "other-agent").expect(200);
    expect(other.body).toEqual(owner.body);
    expect(other.body[0].body).toContain("<blockquote>All prior replies and forwards</blockquote>");
    expect(h.refresh).toHaveBeenLastCalledWith("CASE-1069", "other-agent", undefined);
    expect(h.refresh).toHaveBeenCalledWith("CASE-1069", "owner-agent", {
      accessToken: "fake-own-token", graphOwner: "me", mailboxEmail: "owner@example.test",
    });
  });
});
