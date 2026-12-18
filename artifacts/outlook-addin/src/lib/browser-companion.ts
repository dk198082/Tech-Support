/** Same-origin, case-bound browser host. The binding correlates windows, not identity. */
export type BrowserCompanionEvent = {
  type: "saved" | "insert-text" | "close";
  caseId?: string;
  text?: string;
};
let active: { window: Window; dispose: () => void } | null = null;

export function closeBrowserCompanion() {
  if (!active) return;
  active.window.close();
  // A dirty child may veto closing. Do not lose its handle or create a second window.
  if (active.window.closed) active.dispose();
}

export function openBrowserCompanion(
  kind: "create" | "kb" | "resolve",
  caseId: string | undefined,
  onMessage: (event: BrowserCompanionEvent) => void,
): void {
  if (active && !active.window.closed) {
    active.window.focus();
    throw new Error("A case tools window is already open. Finish or close it before opening another.");
  }
  active?.dispose();
  if (kind !== "create" && !caseId) throw new Error("Select a case first.");
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const binding = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const url = new URL(`/companion/${kind}`, location.origin);
  url.searchParams.set("host", "browser");
  url.searchParams.set("binding", binding);
  if (caseId) url.searchParams.set("caseId", caseId);
  const child = window.open(url.toString(), "techdesk-live-case-tools", "popup,width=1000,height=800");
  if (!child) throw new Error("Your browser blocked the case tools window. Allow pop-ups for TechDesk, then try again.");
  const receive = (event: MessageEvent) => {
    if (event.origin !== location.origin || event.source !== child) return;
    let data: Record<string, unknown>;
    try {
      data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      if (!data || data.binding !== binding) return;
    } catch { return; }
    if (caseId && data.caseId !== caseId) return;
    const id = typeof data.caseId === "string" && data.caseId.length <= 200 ? data.caseId : undefined;
    if (data.type === "saved" && id) onMessage({ type: "saved", caseId: id });
    if (data.type === "insert-text" && kind === "kb" && id && typeof data.text === "string" && data.text.length <= 100_000) {
      onMessage({ type: "insert-text", caseId: id, text: data.text });
    }
    if (data.type === "close") {
      child.close();
      if (child.closed) dispose();
      onMessage({ type: "close", caseId: id });
    }
  };
  const dispose = () => {
    window.removeEventListener("message", receive);
    clearInterval(timer);
    if (active?.window === child) active = null;
  };
  const timer = setInterval(() => { if (child.closed) dispose(); }, 1000);
  window.addEventListener("message", receive);
  active = { window: child, dispose };
}
