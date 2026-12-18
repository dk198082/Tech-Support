import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkOutlookSubject } from "./outlook-send-subject.js";
const h = vi.hoisted(() => ({
  connection: vi.fn(), verify: vi.fn(), read: vi.fn(), anchors: vi.fn(), getCase: vi.fn(),
}));
vi.mock("./personal-email-triage-store.js", () => ({ getPersonalMailboxConnection: h.connection, verifyPersonalMailboxAccess: h.verify }));
vi.mock("./support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.com" }));
vi.mock("./graph-mail-read.js", () => ({ readGraphMailJson: h.read }));
vi.mock("./email-attach-store.js", () => ({ getEmailLinkAnchors: h.anchors }));
vi.mock("./case-store.js", () => ({ getCase: h.getCase }));
vi.mock("./outlook-companion.js", () => ({ OutlookError: class extends Error { constructor(public status: number, message: string) { super(message); } } }));
const user = { id: "agent", email: "agent@example.com", firstName: null, lastName: null, profileImageUrl: null };
const input = { conversationId: "conv", mailboxEmail: "agent@example.com", subject: "Re: Installation" };
const anchor = { caseId: "CASE-01069", mailboxEmail: "agent@example.com", graphMessageId: "original", snapshot: { conversationId: "conv", smtpMessageId: "<parent@example.com>" } };
const original = { id: "original", conversationId: "conv", isDraft: false, internetMessageId: "<parent@example.com>", internetMessageHeaders: [] };
beforeEach(() => {
  vi.clearAllMocks();
  h.connection.mockResolvedValue({ mailboxEmail: "agent@example.com", accessToken: "delegated-test-token" });
  h.verify.mockResolvedValue(undefined);
  h.read.mockResolvedValue({ value: [original] });
  h.anchors.mockResolvedValue([anchor]);
  h.getCase.mockResolvedValue({ id: "CASE-01069" });
});
describe("native Outlook send subjects", () => {
  it("adds the durable case ID even when the subject has no tag", async () => {
    expect(await checkOutlookSubject(user, input)).toEqual({ caseId: "CASE-01069", subject: "Re: [CASE-01069] Installation" });
    expect(h.read.mock.calls[0][1].headers.Authorization).toBe("Bearer delegated-test-token");
  });
  it("replaces duplicate/conflicting references using the linked case, not the typed subject", async () => {
    expect((await checkOutlookSubject(user, { ...input, subject: "Re: CASE-1069 [CASE-9876] Installation" })).subject)
      .toBe("Re: [CASE-01069] Installation");
  });
  it("leaves unlinked conversations unchanged even when someone types a case tag", async () => {
    h.anchors.mockResolvedValue([]);
    expect(await checkOutlookSubject(user, { ...input, subject: "Re: [CASE-5555] Hello" }))
      .toEqual({ caseId: null, subject: "Re: [CASE-5555] Hello" });
  });
  it("does not use pending drafts as case links", async () => {
    h.anchors.mockResolvedValue([{ ...anchor, snapshot: { ...anchor.snapshot, sharedDeliveryState: "pending" } }]);
    expect((await checkOutlookSubject(user, input)).caseId).toBeNull();
  });
  it("does not guess when more than one case owns the conversation", async () => {
    h.anchors.mockResolvedValue([anchor, { ...anchor, caseId: "CASE-02000" }]);
    await expect(checkOutlookSubject(user, input)).rejects.toMatchObject({ status: 409 });
  });
  it("matches personal/shared copies by server-fetched SMTP references", async () => {
    h.anchors.mockResolvedValue([{ ...anchor, mailboxEmail: "support@example.com", snapshot: { ...anchor.snapshot, conversationId: "different-shared-id" } }]);
    h.read.mockResolvedValue({ value: [{ ...original, id: "copy", internetMessageHeaders: [{ name: "In-Reply-To", value: "<parent@example.com>" }] }] });
    expect((await checkOutlookSubject(user, input)).caseId).toBe("CASE-01069");
  });
  it("does not pick a case from conflicting SMTP identities", async () => {
    h.anchors.mockResolvedValue([anchor, { ...anchor, caseId: "CASE-02000", mailboxEmail: "support@example.com" }]);
    h.read.mockResolvedValue({ value: [{ ...original, id: "copy" }] });
    await expect(checkOutlookSubject(user, input)).rejects.toMatchObject({ status: 409 });
  });
  it("does not leak another personal mailbox or use app-only permissions", async () => {
    await expect(checkOutlookSubject(user, { ...input, mailboxEmail: "someoneelse@example.com" })).rejects.toMatchObject({ status: 403 });
    expect(h.read).not.toHaveBeenCalled();
  });
  it("checks support mailbox access using this agent's delegated token", async () => {
    await checkOutlookSubject(user, { ...input, mailboxEmail: "support@example.com" });
    expect(h.read.mock.calls[0][0]).toContain("/users/support%40example.com/messages?");
    expect(h.read.mock.calls[0][1].headers.Authorization).toBe("Bearer delegated-test-token");
  });
  it("stops when Graph permissions or connections fail", async () => {
    h.read.mockRejectedValue(new Error("access denied"));
    await expect(checkOutlookSubject(user, input)).rejects.toThrow("access denied");
    expect(h.anchors).not.toHaveBeenCalled();
  });
  it("does not report a partially scanned conversation as unlinked", async () => {
    h.anchors.mockResolvedValue([]);
    h.read.mockResolvedValue({ value: [], "@odata.nextLink": "next" });
    await expect(checkOutlookSubject(user, input)).rejects.toMatchObject({ status: 503 });
  });
  it("stops for a missing linked case", async () => {
    h.getCase.mockResolvedValue(null);
    await expect(checkOutlookSubject(user, input)).rejects.toMatchObject({ status: 409 });
  });
  it("uses the actual ID returned by the case store, not a fabricated padded ID", async () => {
    h.getCase.mockResolvedValue({ id: "CASE-1069" });
    expect(await checkOutlookSubject(user, input)).toEqual({ caseId: "CASE-1069", subject: "Re: [CASE-1069] Installation" });
  });
  it("checks later pages for conflicting case evidence after finding the first case", async () => {
    const next = "https://graph.microsoft.com/v1.0/me/messages?$skiptoken=page2";
    h.read.mockResolvedValueOnce({ value: [original], "@odata.nextLink": next })
      .mockResolvedValueOnce({ value: [{ ...original, id: "second", internetMessageId: "<second@example.com>" }] });
    h.anchors.mockResolvedValue([anchor, { ...anchor, caseId: "CASE-02000", graphMessageId: "second" }]);
    await expect(checkOutlookSubject(user, input)).rejects.toMatchObject({ status: 409 });
    expect(h.read).toHaveBeenCalledTimes(2);
  });
  it("permits an unlinked conversation only after all its pages are checked", async () => {
    h.anchors.mockResolvedValue([]);
    h.read.mockResolvedValueOnce({ value: [original], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/messages?$skiptoken=2" })
      .mockResolvedValueOnce({ value: [{ ...original, id: "second" }] });
    expect(await checkOutlookSubject(user, input)).toEqual({ caseId: null, subject: input.subject });
    expect(h.read).toHaveBeenCalledTimes(2);
  });
  it.each(["https://attacker.example/messages", "https://graph.microsoft.com/v1.0/users/other/messages"])(
    "never forwards a delegated token to an invalid continuation %s", async next => {
      h.read.mockResolvedValueOnce({ value: [original], "@odata.nextLink": next });
      await expect(checkOutlookSubject(user, input)).rejects.toMatchObject({ status: 503 });
      expect(h.read).toHaveBeenCalledTimes(1);
    });
  it("blocks a truncated conversation even if the first page had a case link", async () => {
    let page = 0;
    h.read.mockImplementation(async () => ({ value: [original], "@odata.nextLink": `https://graph.microsoft.com/v1.0/me/messages?$skiptoken=${++page}` }));
    await expect(checkOutlookSubject(user, input)).rejects.toMatchObject({ status: 503 });
    expect(h.read).toHaveBeenCalledTimes(10);
    expect(h.anchors).not.toHaveBeenCalled();
  });
  it("accepts non-draft messages where Microsoft Graph omits internetMessageHeaders", async () => {
    const { internetMessageHeaders: _, ...withoutHeaders } = original;
    h.read.mockResolvedValue({ value: [withoutHeaders] });
    expect(await checkOutlookSubject(user, input)).toEqual({ caseId: "CASE-01069", subject: "Re: [CASE-01069] Installation" });
  });
  it.each([
    { value: [] },
    { value: [{ ...original, isDraft: true }] },
    { value: [{ ...original, conversationId: "wrong" }] },
    { value: [{ ...original, internetMessageHeaders: null }] },
  ])("blocks missing or unverifiable message evidence (%j)", async ({ value }) => {
    h.read.mockResolvedValue({ value });
    await expect(checkOutlookSubject(user, input)).rejects.toMatchObject({ status: 503 });
  });
  it("does not use an unsent draft's SMTP references as accepted evidence", async () => {
    h.read.mockResolvedValue({ value: [original, { ...original, id: "draft", isDraft: true,
      internetMessageHeaders: [{ name: "References", value: "<other@example.com>" }] }] });
    h.anchors.mockResolvedValue([{ ...anchor, caseId: "CASE-02000", mailboxEmail: "support@example.com",
      snapshot: { conversationId: "other", smtpMessageId: "<other@example.com>" } }]);
    expect((await checkOutlookSubject(user, input)).caseId).toBeNull();
  });
  it("blocks without truncating subjects over Outlook's native limit", async () => {
    await expect(checkOutlookSubject(user, { ...input, subject: "Re: " + "a".repeat(250) })).rejects.toMatchObject({ status: 400 });
  });
});
