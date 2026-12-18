import { runWithComposeGuard } from "./compose-guard";

const embedded =
  window.parent !== window && new URLSearchParams(window.location.search).get("outlookWorkspace") === "1";
export const isOutlookWorkspace = () => embedded;

/** Preserve the embedded boot context across menu routes and subsequent reloads. */
export function outlookWorkspacePath(path: string): string {
  if (!isOutlookWorkspace() || !path.startsWith("/") || path.startsWith("//")) return path;
  const url = new URL(path, window.location.origin);
  url.searchParams.set("outlookWorkspace", "1");
  return `${url.pathname}${url.search}${url.hash}`;
}

let selection: string | null | undefined;
export const getOutlookSelection = () => selection;
export const requestOutlookLogout = () =>
  window.parent.postMessage({ type: "techdesk-workspace-logout" }, window.location.origin);

/** Ask the Outlook host to open the displayed page, not the email's original selection. */
export function requestOutlookLargerView(caseId: string | null) {
  if (!isOutlookWorkspace()) return;
  window.parent.postMessage({ type: "techdesk-workspace-open-larger", caseId }, window.location.origin);
}

export type OutlookReplyState = {
  available: boolean;
  caseId: string | null;
  selectedMessageId?: string;
  subject: string;
  busy: boolean;
  status: string;
};
const NO_REPLY: OutlookReplyState = { available: false, caseId: null, subject: "", busy: false, status: "" };
let replyState: OutlookReplyState = NO_REPLY;
const replyListeners = new Set<() => void>();
export const getOutlookReplyState = () => replyState;
export function subscribeOutlookReplyState(listener: () => void): () => void {
  replyListeners.add(listener);
  return () => { replyListeners.delete(listener); };
}
/** Strictly validated: anything malformed means "no reply available". */
export function parseOutlookReplyState(data: unknown): OutlookReplyState {
  const d = data as Partial<OutlookReplyState> | null;
  if (!d || d.available !== true || typeof d.caseId !== "string" || !d.caseId.trim()) return NO_REPLY;
  return {
    available: true, caseId: d.caseId,
    ...(typeof d.selectedMessageId === "string" && d.selectedMessageId.trim() ? { selectedMessageId: d.selectedMessageId } : {}),
    subject: typeof d.subject === "string" ? d.subject : "",
    busy: d.busy === true,
    status: typeof d.status === "string" ? d.status : "",
  };
}
/** Ask the Outlook host to reply to its selected email; the host re-verifies the case. */
export function requestOutlookReply(caseId: string) {
  if (!isOutlookWorkspace() || replyState.caseId !== caseId || !replyState.available || replyState.busy) return;
  window.parent.postMessage({ type: "techdesk-workspace-reply", caseId }, window.location.origin);
}
/** Ask the Outlook host to open a specific authorized linked email so the agent can reply natively. */
export function requestOutlookOpenMessage(caseId: string, messageId: string, subject: string) {
  if (!isOutlookWorkspace() || !caseId || !messageId) return;
  window.parent.postMessage({ type: "techdesk-workspace-open-message", caseId, messageId, subject }, window.location.origin);
}

export type OutlookOpenMessageState = { caseId: string | null; busy: boolean; status: string };
const NO_OPEN_MESSAGE: OutlookOpenMessageState = { caseId: null, busy: false, status: "" };
let openMessageState: OutlookOpenMessageState = NO_OPEN_MESSAGE;
const openMessageListeners = new Set<() => void>();
export const getOutlookOpenMessageState = () => openMessageState;
export function subscribeOutlookOpenMessageState(listener: () => void): () => void {
  openMessageListeners.add(listener);
  return () => { openMessageListeners.delete(listener); };
}
export function parseOutlookOpenMessageState(data: unknown): OutlookOpenMessageState {
  const d = data as Partial<OutlookOpenMessageState> | null;
  if (!d || typeof d.caseId !== "string" || !d.caseId.trim()) return NO_OPEN_MESSAGE;
  return {
    caseId: d.caseId,
    busy: d.busy === true,
    status: typeof d.status === "string" ? d.status : "",
  };
}

/** Runs only in the isolated, same-origin Outlook frame. Desktop fetch is untouched. */
export async function initializeOutlookWorkspace(): Promise<void> {
  if (!isOutlookWorkspace()) return;
  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      window.removeEventListener("message", receive);
      reject(new Error("Outlook session handshake timed out"));
    }, 15000);
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      if (event.data?.type !== "techdesk-workspace-auth") return;
      const token = event.data.token;
      if (token !== null && typeof token !== "string") return;
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
      const nativeFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
        if (token && url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
          const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
          headers.set("Authorization", `Bearer ${token}`);
          return nativeFetch(input, { ...init, headers });
        }
        return nativeFetch(input, init);
      };
      selection = typeof event.data.caseId === "string" ? event.data.caseId : null;
      resolve();
    };
    window.addEventListener("message", receive);
    window.parent.postMessage({ type: "techdesk-workspace-ready" }, window.location.origin);
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin || event.source !== window.parent) return;
    if (event.data?.type === "techdesk-workspace-reply-state") {
      replyState = parseOutlookReplyState(event.data);
      replyListeners.forEach(listener => listener());
      return;
    }
    if (event.data?.type === "techdesk-workspace-open-message-state") {
      openMessageState = parseOutlookOpenMessageState(event.data);
      openMessageListeners.forEach(listener => listener());
      return;
    }
    if (event.data?.type !== "techdesk-workspace-select") return;
    if (event.data.caseId !== null && typeof event.data.caseId !== "string") return;
    runWithComposeGuard(() => {
      selection = event.data.caseId;
      window.dispatchEvent(new CustomEvent("techdesk-workspace-selection", { detail: { refresh: event.data.refresh === true } }));
    });
  });
}
