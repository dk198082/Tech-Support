import { beforeEach, describe, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({
  api: vi.fn(async () => ({ supportMailboxEmail: "support@example.invalid" })),
  dialog: vi.fn(), reply: vi.fn(), confirm: vi.fn(() => true), browser: vi.fn(),
  close: vi.fn(),
  handlers: new Map<string, (arg: { origin?: string; message?: string }) => void>(),
}));
vi.mock("./companion-api", () => ({ api: f.api, setSessionToken: vi.fn() }));
import { initializeOffice, insertReply, onDialogSaved, onMessageChanged, openCaseMessageInOutlook, openCompanionDialog, openFullCase, openHomePage, openLargerView } from "./office-host";

beforeEach(() => {
  vi.clearAllMocks();
  f.handlers.clear();
  f.confirm.mockReturnValue(true);
  const mockWindow = {
    confirm: f.confirm, setTimeout, clearTimeout, open: vi.fn(), dispatchEvent: vi.fn(),
    Office: {
      onReady: (fn: (info: { host: string }) => void) => fn({ host: "Outlook" }),
      context: {
        requirements: { isSetSupported: () => true },
        mailbox: {
          item: { itemId: "original", subject: "Service question", displayReplyForm: f.reply },
          addHandlerAsync: (_event: string, _callback: unknown, done: (result: unknown) => void) => done({ status: "failed" }),
          removeHandlerAsync: vi.fn(),
          userProfile: { emailAddress: "agent@example.invalid" },
          convertToRestId: (id: string) => id,
        },
        ui: {
          openBrowserWindow: f.browser,
          displayDialogAsync: (_url: string, _options: unknown, done: (result: unknown) => void) => {
            f.dialog(_url, _options);
            done({ status: "succeeded", value: {
              close: f.close,
              addEventHandler: (event: string, callback: (arg: { origin?: string; message?: string }) => void) => f.handlers.set(event, callback),
            } });
          },
        },
      },
      MailboxEnums: { RestVersion: { v2_0: "v2.0" } },
      EventType: { DialogEventReceived: "close", DialogMessageReceived: "message" },
    },
  };
  vi.stubGlobal("window", mockWindow);
  vi.stubGlobal("location", { origin: "https://techdesk.example" });
});

it("opens larger Home and case views through Outlook without passing session credentials", () => {
  openLargerView(null);
  expect(f.browser).toHaveBeenLastCalledWith(new URL("/", location.origin).href);
  openLargerView("CASE A&1");
  expect(f.browser).toHaveBeenLastCalledWith(new URL("/?caseId=CASE%20A%261", location.origin).href);
});
describe("Office host boundaries", () => {
  it("follows the local Outlook selection even if ItemChanged registration fails", async () => {
    vi.useFakeTimers();
    const changed = vi.fn();
    const off = onMessageChanged(changed);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(changed).toHaveBeenCalledOnce();
      window.Office!.context.mailbox!.item!.itemId = "another-email";
      await vi.advanceTimersByTimeAsync(1501);
      expect(changed).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(3000);
      expect(changed).toHaveBeenCalledTimes(2);
      off();
      window.Office!.context.mailbox!.item!.itemId = "third-email";
      await vi.advanceTimersByTimeAsync(1501);
      expect(changed).toHaveBeenCalledTimes(2);
    } finally { off(); vi.useRealTimers(); }
  });
  it("detects the Outlook runtime", async () => expect(await initializeOffice()).toBe(true));
  it("does not insert case text into a different selected email", async () => {
    await expect(insertReply("Reviewed draft", { messageId: "different", mode: "personal" })).rejects.toThrow("selected Outlook message changed");
    expect(f.reply).not.toHaveBeenCalled();
  });
  it("does not claim insertion after the agent cancels", async () => {
    f.confirm.mockReturnValue(false);
    await expect(insertReply("Reviewed draft", { messageId: "original", mode: "personal" })).rejects.toThrow("cancelled");
    expect(f.reply).not.toHaveBeenCalled();
  });
  it("escapes inserted text and opens a native reply without sending", async () => {
    await insertReply("<untrusted>\nReview this", { messageId: "original", mode: "personal" });
    expect(f.reply).toHaveBeenCalledWith({ htmlBody: "<div>&lt;untrusted&gt;<br>Review this</div><br>" });
  });
  it("opens the full case in the Office-supported external browser", () => {
    openFullCase("CASE-01069");
    expect(f.browser).toHaveBeenCalledWith("https://techdesk.example/?caseId=CASE-01069");
  });
  it("opens Home in a separate Office-supported window without a case selection", () => {
    openHomePage();
    expect(f.browser).toHaveBeenCalledWith("https://techdesk.example/");
  });
  it("binds a creation save to its original email and closes the completed dialog", async () => {
    const saved = vi.fn();
    const off = onDialogSaved(saved);
    const reference = { messageId: "original", mode: "personal" as const };
    await openCompanionDialog("create", undefined, reference);
    const binding = new URL(f.dialog.mock.calls[0][0]).searchParams.get("binding");
    const message = JSON.stringify({ type: "saved", caseId: "CASE-NEW", binding });
    f.handlers.get("message")!({ origin: "https://untrusted.example", message });
    expect(saved).not.toHaveBeenCalled();
    expect(f.close).not.toHaveBeenCalled();
    f.handlers.get("message")!({ origin: location.origin, message });
    expect(saved).toHaveBeenCalledWith("CASE-NEW", reference);
    expect(f.close).toHaveBeenCalledOnce();
    off();
  });
  it("opens only one nonmodal dialog at a time", async () => {
    await openCompanionDialog("create", undefined, { messageId: "original", mode: "personal" });
    expect(f.dialog).toHaveBeenCalledWith(
      expect.stringContaining("/companion/create?messageId=original"),
      expect.objectContaining({ promptBeforeOpen: false }),
    );
    await expect(openCompanionDialog("resolve", "CASE-01069")).rejects.toThrow("Close the current");
    expect(f.dialog).toHaveBeenCalledOnce();
  });
  it("opens a specific authorized case message in Outlook via displayMessageForm when supported", async () => {
    const displayMessageForm = vi.fn();
    window.Office!.context.mailbox!.convertToEwsId = (id: string) => `ews:${id}`;
    window.Office!.context.mailbox!.displayMessageForm = displayMessageForm;
    const msg = await openCaseMessageInOutlook("rest-msg-2", "Calibration report");
    expect(displayMessageForm).toHaveBeenCalledWith("ews:rest-msg-2");
    expect(msg).toContain("Opened the selected email in Outlook");
  });
  it("explains the fallback clearly when displayMessageForm is unsupported", async () => {
    await expect(openCaseMessageInOutlook("rest-msg-2", "Calibration report")).rejects.toThrow(/Select it in Outlook/);
  });
});
