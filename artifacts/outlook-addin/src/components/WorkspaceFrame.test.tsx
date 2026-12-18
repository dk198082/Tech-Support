// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { WorkspaceFrame } from "./WorkspaceFrame";
import { openCaseMessageInOutlook, openLargerView, replyInOutlook } from "@/lib/office-host";

vi.mock("@/lib/companion-api", () => ({ getSessionToken: () => "test-session" }));
vi.mock("@/lib/office-host", () => ({ openCaseMessageInOutlook: vi.fn(), openLargerView: vi.fn(), replyInOutlook: vi.fn() }));
afterEach(cleanup);

describe("original TechDesk workspace frame", () => {
  it("opens the displayed Home or case only on requests from its own trusted frame", () => {
    vi.mocked(openLargerView).mockClear();
    render(<WorkspaceFrame caseId="ORIGINAL-EMAIL-CASE" onDisconnect={vi.fn()} />);
    const iframe = screen.getByTitle("TechDesk workspace") as HTMLIFrameElement;
    const send = (source: Window | null, origin: string, caseId: unknown) => act(() =>
      window.dispatchEvent(new MessageEvent("message", {
        source, origin, data: { type: "techdesk-workspace-open-larger", caseId },
      })));
    send(window, location.origin, "UNTRUSTED");
    send(iframe.contentWindow, "https://untrusted.example", "UNTRUSTED");
    send(iframe.contentWindow, location.origin, {});
    expect(openLargerView).not.toHaveBeenCalled();
    send(iframe.contentWindow, location.origin, null);
    expect(openLargerView).toHaveBeenLastCalledWith(null);
    send(iframe.contentWindow, location.origin, "CURRENT-DISPLAYED-CASE");
    expect(openLargerView).toHaveBeenLastCalledWith("CURRENT-DISPLAYED-CASE");
    expect(screen.getByTitle("TechDesk workspace")).toBe(iframe);
  });
  it("keeps the document mounted while changing cases, without putting credentials in its URL", () => {
    const disconnect = vi.fn();
    const view = render(<WorkspaceFrame caseId="CASE-A" onDisconnect={disconnect} />);
    const iframe = screen.getByTitle("TechDesk workspace") as HTMLIFrameElement;
    const send = vi.spyOn(iframe.contentWindow!, "postMessage");
    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        source: iframe.contentWindow, origin: window.location.origin,
        data: { type: "techdesk-workspace-ready" },
      }));
    });
    expect(send).toHaveBeenCalledWith({
      type: "techdesk-workspace-auth", token: "test-session", caseId: "CASE-A",
    }, window.location.origin);
    view.rerender(<WorkspaceFrame caseId="CASE-B" onDisconnect={disconnect} />);
    expect(screen.getByTitle("TechDesk workspace")).toBe(iframe);
    expect(send).toHaveBeenLastCalledWith({
      type: "techdesk-workspace-select", caseId: "CASE-B",
    }, window.location.origin);
    expect(iframe.getAttribute("src")).toBe("/?outlookWorkspace=1");
  });

  it("does not send session credentials to another window or origin", () => {
    render(<WorkspaceFrame caseId={null} onDisconnect={vi.fn()} />);
    const iframe = screen.getByTitle("TechDesk workspace") as HTMLIFrameElement;
    const send = vi.spyOn(iframe.contentWindow!, "postMessage");
    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        source: window, origin: window.location.origin,
        data: { type: "techdesk-workspace-ready" },
      }));
      window.dispatchEvent(new MessageEvent("message", {
        source: iframe.contentWindow, origin: "https://untrusted.example",
        data: { type: "techdesk-workspace-ready" },
      }));
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("soft-refreshes the selected case after a save without reloading the iframe or session", () => {
    const view = render(<WorkspaceFrame caseId="CASE-A" onDisconnect={vi.fn()} />);
    const iframe = screen.getByTitle("TechDesk workspace") as HTMLIFrameElement;
    const send = vi.spyOn(iframe.contentWindow!, "postMessage");
    act(() => window.dispatchEvent(new MessageEvent("message", {
      source: iframe.contentWindow, origin: location.origin,
      data: { type: "techdesk-workspace-ready" },
    })));
    view.rerender(<WorkspaceFrame caseId="CASE-A" refreshKey={1} onDisconnect={vi.fn()} />);
    expect(screen.getByTitle("TechDesk workspace")).toBe(iframe);
    expect(send).toHaveBeenLastCalledWith({
      type: "techdesk-workspace-select", caseId: "CASE-A", refresh: true,
    }, location.origin);
  });
});

describe("compact Outlook reply bridge", () => {
  const reference = { messageId: "email-A", mode: "personal" as const };
  const source = { caseId: "CASE-A", reference, subject: "Printer offline" };
  function boot(caseId: string | null, reply: typeof source | null) {
    const view = render(<WorkspaceFrame caseId={caseId} reply={reply} onDisconnect={vi.fn()} />);
    const iframe = screen.getByTitle("TechDesk workspace") as HTMLIFrameElement;
    const post = vi.spyOn(iframe.contentWindow!, "postMessage");
    const send = (data: unknown, from: Window | null = iframe.contentWindow, origin = location.origin) =>
      act(() => { window.dispatchEvent(new MessageEvent("message", { source: from, origin, data })); });
    send({ type: "techdesk-workspace-ready" });
    const states = () => post.mock.calls.map(c => c[0] as any).filter(m => m.type === "techdesk-workspace-reply-state");
    return { view, iframe, post, send, states };
  }

  it("publishes availability with the explicit source case after each handshake", () => {
    const { send, states } = boot("CASE-A", source);
    expect(states().at(-1)).toEqual({ type: "techdesk-workspace-reply-state", available: true, caseId: "CASE-A", selectedMessageId: "email-A", subject: "Printer offline", busy: false, status: "" });
    send({ type: "techdesk-workspace-ready" });
    expect(states().length).toBeGreaterThan(1);
  });

  it("is unavailable while another case is displayed and ignores reply requests for it", () => {
    vi.mocked(replyInOutlook).mockClear();
    const { send, states } = boot("CASE-OTHER", source);
    expect(states().at(-1)).toMatchObject({ available: false, caseId: null });
    send({ type: "techdesk-workspace-reply", caseId: "CASE-A" });
    send({ type: "techdesk-workspace-reply", caseId: "CASE-OTHER" });
    expect(replyInOutlook).not.toHaveBeenCalled();
  });

  it("rejects wrong origin, wrong window and stale case before using verified replyInOutlook", async () => {
    vi.mocked(replyInOutlook).mockReset().mockResolvedValue(undefined);
    const { send, states } = boot("CASE-A", source);
    send({ type: "techdesk-workspace-reply", caseId: "CASE-A" }, window);
    send({ type: "techdesk-workspace-reply", caseId: "CASE-A" }, undefined, "https://untrusted.example");
    send({ type: "techdesk-workspace-reply", caseId: "CASE-STALE" });
    expect(replyInOutlook).not.toHaveBeenCalled();
    send({ type: "techdesk-workspace-reply", caseId: "CASE-A" });
    expect(replyInOutlook).toHaveBeenCalledWith(reference, "CASE-A");
    expect(states().at(-1)).toMatchObject({ busy: true });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(states().at(-1)).toMatchObject({ busy: false, status: expect.stringMatching(/Open TechDesk in the reply's compose window/) });
  });

  it("resets on a linked-email change and never shows the old completion", async () => {
    let finish!: () => void;
    vi.mocked(replyInOutlook).mockReset().mockReturnValue(new Promise<void>(r => { finish = r; }));
    const { view, send, states } = boot("CASE-A", source);
    send({ type: "techdesk-workspace-reply", caseId: "CASE-A" });
    const next = { caseId: "CASE-B", reference: { messageId: "email-B", mode: "personal" as const }, subject: "VPN" };
    view.rerender(<WorkspaceFrame caseId="CASE-B" reply={next} onDisconnect={vi.fn()} />);
    expect(states().at(-1)).toMatchObject({ caseId: "CASE-B", busy: false, status: "" });
    await act(async () => { finish(); await Promise.resolve(); await Promise.resolve(); });
    expect(states().at(-1)).toMatchObject({ caseId: "CASE-B", busy: false, status: "" });
  });

  it("propagates open-message success and unsupported-client fallback status even when browsing another case", async () => {
    vi.mocked(openCaseMessageInOutlook)
      .mockReset()
      .mockResolvedValueOnce("Opened the selected email in Outlook. Click Reply there.")
      .mockRejectedValueOnce(new Error("This Outlook client cannot jump directly to \"Calibration\". Select it in Outlook."));

    const { post, send } = boot("CASE-OTHER", source);
    const openStates = () => post.mock.calls
      .map(c => c[0] as any)
      .filter(m => m.type === "techdesk-workspace-open-message-state");

    send({ type: "techdesk-workspace-open-message", caseId: "CASE-OTHER", messageId: "msg-other-1", subject: "Calibration" });
    expect(openCaseMessageInOutlook).toHaveBeenCalledWith("msg-other-1", "Calibration");
    expect(openStates().at(-1)).toEqual({
      type: "techdesk-workspace-open-message-state",
      caseId: "CASE-OTHER",
      busy: true,
      status: "",
    });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(openStates().at(-1)).toEqual({
      type: "techdesk-workspace-open-message-state",
      caseId: "CASE-OTHER",
      busy: false,
      status: "Opened the selected email in Outlook. Click Reply there.",
    });

    send({ type: "techdesk-workspace-open-message", caseId: "CASE-OTHER", messageId: "msg-other-2", subject: "Calibration" });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(openStates().at(-1)).toEqual({
      type: "techdesk-workspace-open-message-state",
      caseId: "CASE-OTHER",
      busy: false,
      status: "This Outlook client cannot jump directly to \"Calibration\". Select it in Outlook.",
    });
  });
});
