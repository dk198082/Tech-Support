// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeBrowserCompanion, openBrowserCompanion } from "./browser-companion";

afterEach(() => { closeBrowserCompanion(); vi.restoreAllMocks(); });
function childWindow() {
  const child = { closed: false, focus: vi.fn(), close: vi.fn(() => { child.closed = true; }) };
  vi.spyOn(window, "open").mockReturnValue(child as unknown as Window);
  return child;
}
describe("Live browser companion channel", () => {
  it("opens the canonical browser route and rejects foreign, unbound or wrong-case messages", () => {
    const child = childWindow();
    const receive = vi.fn();
    openBrowserCompanion("kb", "CASE-1", receive);
    const url = new URL(vi.mocked(window.open).mock.calls[0][0] as string);
    expect(url.pathname).toBe("/companion/kb");
    expect(url.searchParams.get("host")).toBe("browser");
    const message = { type: "saved", caseId: "CASE-1", binding: url.searchParams.get("binding") };
    const emit = (data: object, origin = location.origin, source = child) => {
      window.dispatchEvent(new MessageEvent("message", { origin, source: source as unknown as Window, data }));
    };
    emit(message, "https://untrusted.invalid");
    emit({ ...message, binding: "wrong" });
    emit({ ...message, caseId: "OTHER-CASE" });
    emit(message, location.origin, { ...child });
    expect(receive).not.toHaveBeenCalled();
    emit(message);
    expect(receive).toHaveBeenCalledWith({ type: "saved", caseId: "CASE-1" });
  });
  it("does not discard an already open case window", () => {
    const child = childWindow();
    openBrowserCompanion("resolve", "CASE-1", vi.fn());
    expect(() => openBrowserCompanion("kb", "CASE-2", vi.fn())).toThrow("already open");
    expect(child.focus).toHaveBeenCalled();
    expect(child.close).not.toHaveBeenCalled();
  });
  it("reports blocked popups instead of claiming an action succeeded", () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    expect(() => openBrowserCompanion("create", undefined, vi.fn())).toThrow("blocked");
  });
});
