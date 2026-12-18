import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ connection: vi.fn(), verify: vi.fn(), read: vi.fn(), linked: vi.fn(), getCase: vi.fn() }));
vi.mock("./personal-email-triage-store.js", () => ({ getPersonalMailboxConnection: h.connection, verifyPersonalMailboxAccess: h.verify }));
vi.mock("./support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.com" }));
vi.mock("./graph-mail-read.js", () => ({ readGraphMailJson: h.read }));
vi.mock("./outlook-send-subject.js", () => ({ findOutlookSubjectCaseIds: h.linked }));
vi.mock("./case-store.js", () => ({ getCase: h.getCase }));
vi.mock("./graph-client.js", () => ({ GRAPH_BASE: "https://graph.microsoft.com/v1.0" }));
vi.mock("./outlook-companion.js", () => ({ OutlookError: class extends Error { constructor(public status: number, message: string) { super(message); } } }));
import { checkComposeSubject } from "./outlook-compose-subject.js";
const user = { id: "agent" } as Parameters<typeof checkComposeSubject>[0];
const input = { mailboxEmail: "agent@example.com", conversationId: "thread", subject: "Re: Installation" };
beforeEach(() => {
  vi.resetAllMocks();
  h.connection.mockResolvedValue({ accessToken: "test-delegated", mailboxEmail: "agent@example.com" });
  h.verify.mockResolvedValue(undefined);
  h.read.mockResolvedValue({ value: [{ conversationId: "thread", isDraft: false }] });
  h.linked.mockResolvedValue(["CASE-01069"]);
  h.getCase.mockResolvedValue({ id: "CASE-01069" });
});
describe("native compose subject assistance", () => {
  it("uses the session's delegated link lookup and canonicalizes duplicates", async () => {
    expect(await checkComposeSubject(user, { ...input, subject: "RE: CASE-1069 [CASE-99999] Installation" }))
      .toEqual({ caseId: "CASE-01069", subject: "RE: [CASE-01069] Installation" });
    expect(h.linked).toHaveBeenCalledWith(user, expect.objectContaining({ conversationId: "thread", mailboxEmail: input.mailboxEmail }), true);
  });
  it("resolves the original reply by SMTP identity when no compose conversation ID exists", async () => {
    const { conversationId: _, ...rest } = input;
    expect((await checkComposeSubject(user, { ...rest, inReplyTo: "<source@example.com>" })).caseId).toBe("CASE-01069");
    expect(h.read.mock.calls[0][0]).toContain("internetMessageId");
    expect(h.read.mock.calls[0][1].headers.Authorization).toBe("Bearer test-delegated");
    expect(h.linked).toHaveBeenCalledWith(user, input, true);
  });
  it("uses the verified original's conversation when Outlook's draft has a different conversation ID", async () => {
    expect((await checkComposeSubject(user, { ...input, conversationId: "new-draft-conversation", inReplyTo: "<source@example.com>" })).caseId).toBe("CASE-01069");
    expect(h.linked).toHaveBeenCalledWith(user, input, true);
  });
  it("never uses a typed case number as proof of a case link", async () => {
    h.linked.mockResolvedValue([]);
    const result = await checkComposeSubject(user, { ...input, subject: "Re: [CASE-99999] Hello" });
    expect(result).toEqual({ caseId: null, subject: "Re: [CASE-99999] Hello" });
  });
  it("does not automatically trust the draft conversation when its original cannot be verified", async () => {
    h.read.mockResolvedValue({ value: [] });
    await expect(checkComposeSubject(user, { ...input, inReplyTo: "<missing@example.com>" }))
      .rejects.toMatchObject({ code: "REPLY_NOT_VERIFIED" });
    expect(h.linked).not.toHaveBeenCalled();
  });
  it("permits an explicit case choice without saving or admitting the draft", async () => {
    const result = await checkComposeSubject(user, { mailboxEmail: input.mailboxEmail, subject: "Hello", caseId: "CASE-01069" });
    expect(result.subject).toBe("[CASE-01069] Hello");
    expect(h.read.mock.calls[0][0]).toContain("/me/messages?$select=id");
    expect(h.linked).not.toHaveBeenCalled();
  });
  it("does not allow an explicit case to override a verified different case", async () => {
    await expect(checkComposeSubject(user, { ...input, caseId: "CASE-99999" })).rejects.toMatchObject({ status: 409 });
  });
  it("requires an existing manually selected case", async () => {
    h.linked.mockResolvedValue([]); h.getCase.mockResolvedValue(null);
    await expect(checkComposeSubject(user, { ...input, caseId: "missing" })).rejects.toMatchObject({ status: 404 });
  });
  it("refuses arbitrary mailboxes before reading their metadata", async () => {
    await expect(checkComposeSubject(user, { ...input, mailboxEmail: "stranger@example.com" })).rejects.toMatchObject({ status: 403 });
    expect(h.read).not.toHaveBeenCalled(); expect(h.linked).not.toHaveBeenCalled();
  });
  it("uses delegated support mailbox access even for explicit selection", async () => {
    await checkComposeSubject(user, { mailboxEmail: "support@example.com", subject: "Hello", caseId: "CASE-01069" });
    expect(h.read.mock.calls[0][0]).toContain("/users/support%40example.com/messages?");
  });
  it("does not silently truncate long subjects", async () => {
    await expect(checkComposeSubject(user, { ...input, subject: "x".repeat(250) })).rejects.toMatchObject({ status: 400 });
  });
  it("does not bypass Microsoft access failures", async () => {
    h.verify.mockRejectedValue(new Error("Reconnect Microsoft"));
    await expect(checkComposeSubject(user, input)).rejects.toThrow("Reconnect Microsoft");
    expect(h.linked).not.toHaveBeenCalled();
  });
  it("rejects incomplete or ambiguous original-message metadata", async () => {
    h.read.mockResolvedValue({ value: [], "@odata.nextLink": "next" });
    await expect(checkComposeSubject(user, { ...input, inReplyTo: "<source@example.com>" })).rejects.toMatchObject({ status: 503, code: "REPLY_LOOKUP_INCOMPLETE" });
  });
  it("requires an explicit choice for real multiple-case threads", async () => {
    h.linked.mockResolvedValue(["CASE-01069", "CASE-02000"]);
    await expect(checkComposeSubject(user, input)).rejects.toMatchObject({
      status: 409, code: "CASE_CHOICE_REQUIRED", caseIds: ["CASE-01069", "CASE-02000"],
    });
  });
  it("permits the explicitly chosen linked case without silently choosing the first", async () => {
    h.linked.mockResolvedValue(["CASE-01069", "CASE-02000"]);
    const result = await checkComposeSubject(user, { ...input, caseId: "CASE-02000" });
    expect(result).toEqual({ caseId: "CASE-02000", subject: "Re: [CASE-02000] Installation" });
  });
  it("rejects an unrelated manual choice when the conversation has multiple owners", async () => {
    h.linked.mockResolvedValue(["CASE-01069", "CASE-02000"]);
    await expect(checkComposeSubject(user, { ...input, caseId: "CASE-09999" }))
      .rejects.toMatchObject({ status: 409, code: "CASE_SELECTION_CONFLICT", caseIds: ["CASE-01069", "CASE-02000"] });
  });
  it("deduplicates both received and sent copies of a self-addressed original", async () => {
    h.read.mockResolvedValue({ value: [{ conversationId: "thread" }, { conversationId: "thread" }] });
    await checkComposeSubject(user, { ...input, inReplyTo: "<source@example.com>" });
    expect(h.linked).toHaveBeenCalledOnce();
  });
  it("allows explicit manual case preview after a 503 conversation-verification failure once mailbox access is confirmed", async () => {
    const { OutlookError } = await import("./outlook-companion.js");
    h.linked.mockRejectedValue(new OutlookError(503, "Microsoft did not verify this conversation's message identities."));
    const result = await checkComposeSubject(user, { ...input, caseId: "CASE-01069" });
    expect(result).toEqual({ caseId: "CASE-01069", subject: "Re: [CASE-01069] Installation" });
    expect(h.read).toHaveBeenCalledWith(expect.stringContaining("/me/messages?$select=id&$top=1"), expect.anything());
  });
  it("still rejects automatic lookup on a 503 conversation-verification failure", async () => {
    const { OutlookError } = await import("./outlook-companion.js");
    h.linked.mockRejectedValue(new OutlookError(503, "Microsoft did not verify this conversation's message identities."));
    await expect(checkComposeSubject(user, input)).rejects.toMatchObject({ status: 503 });
  });
  it("never bypasses a 403 mailbox permission error during manual case selection", async () => {
    const { OutlookError } = await import("./outlook-companion.js");
    h.linked.mockRejectedValue(new OutlookError(403, "Forbidden"));
    await expect(checkComposeSubject(user, { ...input, caseId: "CASE-01069" })).rejects.toMatchObject({ status: 403 });
  });
  it("unions case evidence when original SMTP copies have different conversation IDs", async () => {
    h.read.mockResolvedValue({ value: [{ conversationId: "thread" }, { conversationId: "other-copy" }] });
    h.linked.mockImplementation(async (_user, input) => input.conversationId === "thread" ? ["CASE-01069"] : ["CASE-02000"]);
    await expect(checkComposeSubject(user, { ...input, inReplyTo: "<source@example.com>" }))
      .rejects.toMatchObject({ code: "CASE_CHOICE_REQUIRED" });
    expect(h.linked).toHaveBeenCalledTimes(2);
  });
});
