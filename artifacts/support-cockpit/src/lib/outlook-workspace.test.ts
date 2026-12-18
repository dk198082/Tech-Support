import { afterEach, describe, expect, it, vi } from "vitest";

const originalParent = window.parent;
afterEach(() => {
  Object.defineProperty(window, "parent", { configurable: true, value: originalParent });
  history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("isolated Outlook workspace", () => {
  it("does not alter the normal desktop fetch or selection", async () => {
    const originalFetch = window.fetch;
    const bridge = await import("./outlook-workspace");
    await bridge.initializeOutlookWorkspace();
    expect(bridge.isOutlookWorkspace()).toBe(false);
    expect(bridge.outlookWorkspacePath("/accounts")).toBe("/accounts");
    expect(bridge.outlookWorkspacePath("/dashboard")).toBe("/dashboard");
    expect(bridge.outlookWorkspacePath("/")).toBe("/");
    expect(window.fetch).toBe(originalFetch);
    expect(bridge.getOutlookSelection()).toBeUndefined();
    const post = vi.spyOn(window, "postMessage");
    bridge.requestOutlookLargerView(null);
    expect(post).not.toHaveBeenCalled();
    post.mockRestore();
  });

  it("requires the parent origin and window, and sends tokens only to this app's API", async () => {
    history.replaceState({}, "", "/?outlookWorkspace=1");
    const parent = { postMessage: vi.fn() };
    Object.defineProperty(window, "parent", { configurable: true, value: parent });
    const fetch = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    const bridge = await import("./outlook-workspace");
    expect(bridge.outlookWorkspacePath("/accounts")).toBe("/accounts?outlookWorkspace=1");
    expect(bridge.outlookWorkspacePath("/dashboard")).toBe("/dashboard?outlookWorkspace=1");
    expect(bridge.outlookWorkspacePath("/")).toBe("/?outlookWorkspace=1");
    expect(bridge.outlookWorkspacePath("/?caseId=CASE-1069#details"))
      .toBe("/?caseId=CASE-1069&outlookWorkspace=1#details");
    expect(bridge.outlookWorkspacePath("/?outlookWorkspace=1")).toBe("/?outlookWorkspace=1");
    expect(bridge.outlookWorkspacePath("https://untrusted.example/")).toBe("https://untrusted.example/");
    expect(bridge.outlookWorkspacePath("//untrusted.example/")).toBe("//untrusted.example/");
    let connected = false;
    const boot = bridge.initializeOutlookWorkspace().then(() => { connected = true; });
    const auth = { type: "techdesk-workspace-auth", token: "test-session", caseId: "CASE-1069" };
    window.dispatchEvent(new MessageEvent("message", { origin: "https://untrusted.example", source: parent as unknown as Window, data: auth }));
    window.dispatchEvent(new MessageEvent("message", { origin: location.origin, source: window, data: auth }));
    await Promise.resolve();
    expect(connected).toBe(false);
    window.dispatchEvent(new MessageEvent("message", { origin: location.origin, source: parent as unknown as Window, data: auth }));
    await boot;
    expect(bridge.getOutlookSelection()).toBe("CASE-1069");
    bridge.requestOutlookLargerView(null);
    expect(parent.postMessage).toHaveBeenLastCalledWith({
      type: "techdesk-workspace-open-larger", caseId: null,
    }, location.origin);
    bridge.requestOutlookLargerView("CASE-OTHER");
    expect(parent.postMessage).toHaveBeenLastCalledWith({
      type: "techdesk-workspace-open-larger", caseId: "CASE-OTHER",
    }, location.origin);
    await window.fetch("/api/auth/user");
    expect(new Headers(fetch.mock.calls[0][1].headers).get("Authorization")).toBe("Bearer test-session");
    await window.fetch("https://untrusted.example/api/test");
    expect(fetch.mock.calls[1][1]).toBeUndefined();
    await window.fetch("/image.png");
    expect(fetch.mock.calls[2][1]).toBeUndefined();
    expect(location.search).not.toContain("test-session");
    const selected = vi.fn();
    window.addEventListener("techdesk-workspace-selection", selected);
    const refresh = { type: "techdesk-workspace-select", caseId: "CASE-NEW", refresh: true };
    window.dispatchEvent(new MessageEvent("message", { origin: "https://untrusted.example", source: parent as unknown as Window, data: refresh }));
    expect(selected).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { origin: location.origin, source: parent as unknown as Window, data: refresh }));
    expect(bridge.getOutlookSelection()).toBe("CASE-NEW");
    expect(selected.mock.calls[0][0].detail).toEqual({ refresh: true });
    window.removeEventListener("techdesk-workspace-selection", selected);
  });

  it("validates reply state from the host and only requests replies for the advertised case", async () => {
    history.replaceState({}, "", "/?outlookWorkspace=1");
    const parent = { postMessage: vi.fn() };
    Object.defineProperty(window, "parent", { configurable: true, value: parent });
    const bridge = await import("./outlook-workspace");
    const boot = bridge.initializeOutlookWorkspace();
    window.dispatchEvent(new MessageEvent("message", { origin: location.origin, source: parent as unknown as Window,
      data: { type: "techdesk-workspace-auth", token: null, caseId: "CASE-A" } }));
    await boot;
    expect(bridge.parseOutlookReplyState({ available: true, caseId: 5 }).available).toBe(false);
    const state = { type: "techdesk-workspace-reply-state", available: true, caseId: "CASE-A", subject: "S", busy: false, status: "" };
    window.dispatchEvent(new MessageEvent("message", { origin: "https://untrusted.example", source: parent as unknown as Window, data: state }));
    expect(bridge.getOutlookReplyState().available).toBe(false);
    window.dispatchEvent(new MessageEvent("message", { origin: location.origin, source: parent as unknown as Window, data: state }));
    expect(bridge.getOutlookReplyState()).toMatchObject({ available: true, caseId: "CASE-A" });
    parent.postMessage.mockClear();
    bridge.requestOutlookReply("CASE-OTHER");
    expect(parent.postMessage).not.toHaveBeenCalled();
    bridge.requestOutlookReply("CASE-A");
    expect(parent.postMessage).toHaveBeenCalledWith({ type: "techdesk-workspace-reply", caseId: "CASE-A" }, location.origin);
  });
});
