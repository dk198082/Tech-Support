/**
 * Tiny in-memory bus used to resume a saved Microsoft-backed draft from the
 * settings list: the case workspace or inbox that owns the draft opens it.
 * Requests carry the session key and are never persisted.
 */
import type { InboxMode } from "./mailbox-api";
import type { DraftSummary } from "./email-workspace-api";

export interface DraftResumeRequest { sessionKey: string; mode: InboxMode; draft: DraftSummary }
type Listener = (request: DraftResumeRequest) => void;

const listeners = new Set<Listener>();
let pending: DraftResumeRequest | null = null;

export function requestDraftResume(request: DraftResumeRequest): void {
  pending = request;
  listeners.forEach(listener => listener(request));
}

export function peekPendingResume(): DraftResumeRequest | null { return pending; }

export function clearPendingResume(request?: DraftResumeRequest): void {
  if (!request || pending === request) pending = null;
}

export function subscribeDraftResume(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
