import { beforeEach, describe, expect, it, vi } from "vitest";
import { refreshSharedCaseEmails, sendWithSharedCaseHistory } from "./case-email-history.js";
import { getAttachedEmails, findAttachRecordByMessageId } from "./email-attach-store.js";
import type { AttachRecord } from "./email-attach-store.js";

const h = vi.hoisted(() => ({
  records: [] as AttachRecord[], save: vi.fn(), archive: vi.fn(), bytes: vi.fn(),
  db: true, caseExists: true, tokenFails: false, reassignOwner: vi.fn(),
  provider: { source: "graph" as "graph" | "mock", listMessages: vi.fn(), sendMessage: vi.fn() },
}));
vi.mock("./d365crm-db.js", () => ({ getD365CrmPool: () => h.db ? {
  connect: async () => ({ query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() }),
} : null }));
vi.mock("./case-store.js", () => ({
  getCase: async () => h.caseExists ? { id: "CASE-1069" } : null,
  assignOwnerAfterCustomerReply: h.reassignOwner,
  recordCaseActivity: vi.fn(),
}));
vi.mock("./email-store.js", () => ({ getEmailProvider: () => h.provider }));
vi.mock("./support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.test" }));
vi.mock("./graph-client.js", () => ({ getGraphToken: async () => {
  if (h.tokenFails) throw new Error("Microsoft unavailable");
  return "fake-app-token";
} }));
vi.mock("./case-email-attachment-store.js", () => ({
  archiveGraphEmailAttachments: h.archive, persistEmailAttachmentBytes: h.bytes,
  listEmailAttachmentRecords: async () => [], isServerOwnedEmailMailbox: () => true,
}));
vi.mock("./email-attach-store.js", async importOriginal => {
  const actual = await importOriginal<typeof import("./email-attach-store.js")>();
  return {
    ...actual, getAttachRecords: async () => [...h.records],
    upsertAttachment: h.save,
    getAttachedEmails: async () => h.records.filter(r =>
      (r.snapshot as { sharedDeliveryState?: string })?.sharedDeliveryState !== "pending",
    ).map(r => ({ ...r.snapshot!, source: "attached" as const })),
  };
});
const access = { mailboxEmail: "owner@example.test", graphOwner: "me", accessToken: "fake-delegated" };
const input = { senderEmail: access.mailboxEmail, mailboxAccess: access, subject: "[CASE-1069] Test", body: "Response\n\nEarlier conversation", toEmail: "customer@example.test" };
const message = (id: string, timestamp = "2026-10-09T15:00:00Z") => ({
  id, subject: input.subject, body: "<p>Complete response</p><blockquote>Prior reply and forward</blockquote>",
  timestamp, from: "Owner", fromEmail: access.mailboxEmail, direction: "outbound" as const, isRead: true,
});
beforeEach(() => {
  h.records = []; h.db = true; h.caseExists = true; h.tokenFails = false;
  h.reassignOwner.mockReset().mockResolvedValue(null);
  h.provider.source = "graph";
  h.archive.mockReset().mockResolvedValue(undefined);
  h.bytes.mockReset().mockResolvedValue(undefined);
  h.save.mockReset().mockImplementation(async (record: Omit<AttachRecord, "id">) => {
    const existing = h.records.find(r => r.graphMessageId === record.graphMessageId);
    const stored: AttachRecord = existing ?? { ...record, id: `row-${h.records.length}` };
    if (!existing) h.records.push(stored);
    Object.assign(stored, { ...record, snapshot: structuredClone(record.snapshot) });
    return stored;
  });
  h.provider.listMessages.mockReset().mockResolvedValue([]);
  h.provider.sendMessage.mockReset().mockImplementation(async (_caseId, data) => {
    await data.beforeSend?.([]);
    return message(data.caseMessageId);
  });
});
describe("Shared case history independent of viewer mailbox", () => {
  it("persists native draft identifiers before publishing accepted history", async () => {
    h.provider.sendMessage.mockImplementationOnce(async (_caseId, sendInput) => {
      await sendInput.onDraftPrepared({ sourceGraphMessageId: "immutable-draft", conversationId: "native-thread", smtpMessageId: "<sent@example.test>" });
      return message(sendInput.caseMessageId);
    });
    const result = await sendWithSharedCaseHistory("CASE-1069", { ...input, subject: "RE: [CASE-1069] Case - 1069 Installation" }, "owner-agent");
    expect(h.save.mock.calls.some(([record]) => record.snapshot?.sharedDeliveryState === "pending"
      && record.snapshot?.conversationId === "native-thread")).toBe(true);
    expect(result).toMatchObject({
      subject: "RE: [CASE-1069] Installation", sourceGraphMessageId: "immutable-draft",
      conversationId: "native-thread", smtpMessageId: "<sent@example.test>", caseHistorySaved: true,
    });
  });
  it("recovers the owner's old case-tagged emails and exposes the same full history to another agent", async () => {
    h.provider.listMessages.mockImplementation(async (_id, _email, ctx) => ctx.graphOwner === "me" ? [message("old-1"), message("old-2")] : []);
    await refreshSharedCaseEmails("CASE-1069", "owner-agent", access);
    const ownerView = await getAttachedEmails("CASE-1069");
    await refreshSharedCaseEmails("CASE-1069", "other-agent");
    expect(await getAttachedEmails("CASE-1069")).toEqual(ownerView);
    expect(ownerView).toHaveLength(2);
    expect(ownerView[0].body).toContain("<blockquote>Prior reply and forward</blockquote>");
    expect(h.provider.listMessages.mock.calls.at(-1)?.[2].graphOwner).not.toBe("me");
  });
  it("commits a send to the case rather than only returning it to the sender", async () => {
    const sent = await sendWithSharedCaseHistory("CASE-1069", input, "owner-agent");
    expect(sent.caseHistorySaved).toBe(true);
    expect(sent.id).toMatch(/^case-mail-/);
    await refreshSharedCaseEmails("CASE-1069", "other-agent");
    expect((await getAttachedEmails("CASE-1069"))[0]).toMatchObject({ id: sent.id, body: input.body, fromEmail: access.mailboxEmail });
    expect(h.provider.sendMessage.mock.calls[0][1].mailboxAccess).toEqual(access);
  });
  it("archives attachment bytes before dispatch and hides prepared mail until delivery acceptance", async () => {
    h.provider.sendMessage.mockImplementation(async (_id, data) => {
      expect(await getAttachedEmails("CASE-1069")).toEqual([]);
      await data.beforeSend([{ name: "guide.pdf", contentType: "application/pdf", contentBytes: Buffer.from("file").toString("base64") }]);
      expect(h.bytes).toHaveBeenCalledOnce();
      expect(findAttachRecordByMessageId(h.records, data.caseMessageId)).toBeUndefined();
      return message(data.caseMessageId);
    });
    const sent = await sendWithSharedCaseHistory("CASE-1069", input, "owner-agent");
    expect(sent.attachments?.[0]).toMatchObject({ name: "guide.pdf", emailId: sent.id });
    expect(findAttachRecordByMessageId(h.records, sent.id)).toBeDefined();
  });
  it("does not send when shared evidence cannot be prepared", async () => {
    h.save.mockRejectedValue(new Error("DB unavailable"));
    await expect(sendWithSharedCaseHistory("CASE-1069", input, "owner-agent")).rejects.toThrow("DB unavailable");
    expect(h.provider.sendMessage).not.toHaveBeenCalled();
  });
  it("does not report a failed send or resend when delivery succeeded but final history publication failed", async () => {
    h.provider.sendMessage.mockImplementation(async (_id, data) => {
      h.save.mockRejectedValue(new Error("DB temporarily unavailable"));
      return message(data.caseMessageId);
    });
    const sent = await sendWithSharedCaseHistory("CASE-1069", input, "owner-agent");
    expect(sent.caseHistorySaved).toBe(false);
    expect(h.provider.sendMessage).toHaveBeenCalledOnce();
    expect(await getAttachedEmails("CASE-1069")).toEqual([]);
    h.save.mockImplementation(async record => {
      const stored = h.records[0]; Object.assign(stored, record); return stored;
    });
    h.provider.listMessages.mockImplementation(async (_id, _email, ctx) => ctx.graphOwner === "me"
      ? [{ ...message(sent.id), sharedCaseMessageId: sent.id, sourceGraphMessageId: "native-sent" }]
      : []);
    await refreshSharedCaseEmails("CASE-1069", "owner-agent", access);
    expect((await getAttachedEmails("CASE-1069"))[0].id).toBe(sent.id);
    expect(h.provider.sendMessage).toHaveBeenCalledOnce();
  });
  it("does not duplicate a saved send when its Sent Items copy arrives", async () => {
    const sent = await sendWithSharedCaseHistory("CASE-1069", input, "owner-agent");
    h.provider.listMessages.mockImplementation(async (_id, _email, ctx) => ctx.graphOwner === "me"
      ? [{ ...message(sent.id), sourceGraphMessageId: "native-id", sharedCaseMessageId: sent.id, smtpMessageId: "<smtp1>" }]
      : [{ ...message("shared-copy"), smtpMessageId: "<smtp1>" }]);
    await refreshSharedCaseEmails("CASE-1069", "owner-agent", access);
    expect(h.records).toHaveLength(1);
  });
  it("does not read mail for unknown cases or require an available live mailbox for retained history", async () => {
    h.caseExists = false;
    await refreshSharedCaseEmails("CASE-NOT-REAL", "agent", access);
    expect(h.provider.listMessages).not.toHaveBeenCalled();
    h.caseExists = true; h.tokenFails = true;
    await refreshSharedCaseEmails("CASE-1069", "other-agent");
    expect(h.provider.listMessages).not.toHaveBeenCalled();
  });
  it("never archives a failed transport as a delivered case email", async () => {
    h.provider.sendMessage.mockRejectedValue(new Error("Transport rejected"));
    await expect(sendWithSharedCaseHistory("CASE-1069", input, "owner-agent")).rejects.toThrow("Transport rejected");
    expect(await getAttachedEmails("CASE-1069")).toEqual([]);
  });
  it("returns responsibility to the case owner when a new inbound case email arrives", async () => {
    h.provider.listMessages.mockResolvedValue([
      { ...message("customer-reply"), direction: "inbound", fromEmail: "contact@example.test" },
      { ...message("owner-send"), direction: "outbound", fromEmail: access.mailboxEmail },
    ]);
    await refreshSharedCaseEmails("CASE-1069", "owner-agent", access);
    expect(h.reassignOwner).toHaveBeenCalledOnce();
    expect(h.reassignOwner).toHaveBeenCalledWith("CASE-1069", "contact@example.test", expect.any(Object));
    expect(h.records).toHaveLength(2);
  });
});
