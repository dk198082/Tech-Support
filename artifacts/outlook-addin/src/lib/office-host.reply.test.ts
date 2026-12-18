// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ api: vi.fn(), reply: vi.fn() }));
vi.mock("./office-runtime", () => ({ loadOfficeRuntime: async () => {} }));
vi.mock("./companion-api", () => ({ api: f.api, setSessionToken: vi.fn() }));
import { replyInOutlook } from "./office-host";
const reference = { messageId: "source", mode: "personal" as const };
beforeEach(() => {
  vi.clearAllMocks();
  f.api.mockImplementation(async path => path === "/outlook/config"
    ? { supportMailboxEmail: "support@example.com" } : { caseId: "CASE-01069" });
  Object.assign(window, { Office: {
    onReady: (done: (value: unknown) => void) => done({ host: "Outlook" }),
    context: { mailbox: {
      item: { itemId: "source", subject: "Original subject", displayReplyForm: f.reply },
      userProfile: { emailAddress: "responding-agent@example.com" }, convertToRestId: (id: string) => id,
    } }, MailboxEnums: { RestVersion: { v2_0: "v2.0" } },
  } });
});
it("opens a genuine reply without rewriting the received email or requiring the case creator", async () => {
  await replyInOutlook(reference, "CASE-01069");
  expect(f.reply).toHaveBeenCalledWith({ htmlBody: "" });
  expect(window.Office!.context.mailbox!.item!.subject).toBe("Original subject");
  expect(f.api).toHaveBeenCalledWith("/outlook/message/context", expect.objectContaining({ body: JSON.stringify(reference) }));
});
it("does not reply when the case link changed", async () => {
  await expect(replyInOutlook(reference, "CASE-02000")).rejects.toThrow("no longer linked");
  expect(f.reply).not.toHaveBeenCalled();
});
it("does not reply when the source selection changed", async () => {
  window.Office!.context.mailbox!.item!.itemId = "other";
  await expect(replyInOutlook(reference, "CASE-01069")).rejects.toThrow("selected email changed");
  expect(f.reply).not.toHaveBeenCalled();
});
it("preserves mailbox access errors", async () => {
  f.api.mockRejectedValue(new Error("Mailbox access denied"));
  await expect(replyInOutlook(reference, "CASE-01069")).rejects.toThrow("Mailbox access denied");
  expect(f.reply).not.toHaveBeenCalled();
});
