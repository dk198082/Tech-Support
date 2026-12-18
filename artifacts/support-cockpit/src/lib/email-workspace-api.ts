/** Client for /api/email-workspace. Scope always comes from the session and mode. */
import type { InboxMode } from "./mailbox-api";
import type { DraftPreparation } from "@workspace/api-client-react";

export interface WorkspacePreferences {
  format: "html" | "text";
  fontFamily: "Aptos" | "Calibri" | "Arial";
  fontSize: number;
  plainFontFamily: "Calibri" | "Arial";
  plainFontSize: number;
  autosave: boolean;
  markReadOnSelectionChange: boolean;
  defaultNewSignatureId: string | null;
  defaultReplySignatureId: string | null;
}
export interface WorkspaceSignature { id: string; name: string; html: string; text: string; revision: number }
export type DraftAction = "new" | "reply" | "replyAll" | "forward";
export interface DraftSummary {
  id: string; revision: number; contextKey: string; caseId?: string; sourceMessageId?: string;
  action: DraftAction; updatedAt: string;
  status?: "active" | "saving" | "send_unknown" | "save_unknown" | "sending";
}
export interface WorkspaceData {
  identity: { mode: InboxMode; mailboxEmail: string };
  preferences: WorkspacePreferences;
  signatures: WorkspaceSignature[];
  drafts: DraftSummary[];
}
export interface DraftInput {
  contextKey: string; caseId?: string; sourceMessageId?: string; action: DraftAction;
  subject: string; to: string[]; cc: string[]; bcc: string[]; html: string; text: string;
  signatureId: string | null; attachmentRefs: unknown[];
}
export interface MicrosoftDraftAttachment {
  id: string; name: string; contentType: string; sizeBytes: number; isInline: boolean; contentId?: string;
}
export interface FullDraft extends DraftInput {
  id: string; revision: number; updatedAt: string;
  microsoftAttachments?: MicrosoftDraftAttachment[];
}

export const DEFAULT_PREFERENCES: WorkspacePreferences = {
  format: "html", fontFamily: "Aptos", fontSize: 12, plainFontFamily: "Calibri", plainFontSize: 11,
  autosave: true, markReadOnSelectionChange: false, defaultNewSignatureId: null, defaultReplySignatureId: null,
};

export class WorkspaceApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
  get isConflict() { return this.status === 409; }
}

async function request<T>(path: string, mode: InboxMode, init?: RequestInit, extra = ""): Promise<T> {
  const res = await fetch(`/api/email-workspace${path}?mode=${mode}${extra}`, {
    credentials: "same-origin",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new WorkspaceApiError(body.error ?? `Request failed (${res.status})`, res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const fetchWorkspace = (mode: InboxMode) => request<WorkspaceData>("", mode);
export const fetchDraftPreparation = (mode: InboxMode, id: string, revision: number) =>
  request<DraftPreparation | null>(`/drafts/${encodeURIComponent(id)}/preparation`, mode, undefined, `&revision=${revision}`);
export const cancelDraftPreparation = (mode: InboxMode, id: string, revision: number) =>
  request<DraftPreparation>(`/drafts/${encodeURIComponent(id)}/preparation/cancel`, mode, { method: "POST" }, `&revision=${revision}`);

export async function uploadSignatureLogo(mode: InboxMode, file: File): Promise<{ id: string; src: string }> {
  if (!["image/png", "image/jpeg"].includes(file.type) || file.size < 1 || file.size > 2 * 1024 * 1024) {
    throw new Error("Choose a PNG or JPEG logo up to 2 MB.");
  }
  const upload = await request<{ id: string; uploadURL: string }>("/signature-images", mode, json("POST", { size: file.size, contentType: file.type }));
  const response = await fetch(upload.uploadURL, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
  if (!response.ok) throw new Error("Logo upload failed. Choose the file again.");
  return request<{ id: string; src: string }>(`/signature-images/${upload.id}/complete`, mode, json("POST", {}));
}
export const updatePreferences = (mode: InboxMode, patch: Partial<WorkspacePreferences>) =>
  request<WorkspacePreferences>("/preferences", mode, json("PUT", patch));
export const createSignature = (mode: InboxMode, input: { name: string; html: string }) =>
  request<WorkspaceSignature>("/signatures", mode, json("POST", input));
export const updateSignature = (mode: InboxMode, id: string, input: { name: string; html: string; revision: number }) =>
  request<WorkspaceSignature>(`/signatures/${encodeURIComponent(id)}`, mode, json("PUT", input));
export const deleteSignature = (mode: InboxMode, id: string, revision: number) =>
  request<void>(`/signatures/${encodeURIComponent(id)}`, mode, { method: "DELETE" }, `&revision=${revision}`);
export const getDraft = (mode: InboxMode, id: string) =>
  request<FullDraft>(`/drafts/${encodeURIComponent(id)}`, mode);
export const createDraft = (mode: InboxMode, input: DraftInput) =>
  request<FullDraft>("/drafts", mode, json("POST", input));
export const saveDraft = (mode: InboxMode, id: string, input: DraftInput & { revision: number }) =>
  request<FullDraft>(`/drafts/${encodeURIComponent(id)}`, mode, json("PUT", input));
export const deleteDraft = (mode: InboxMode, id: string, revision: number) =>
  request<void>(`/drafts/${encodeURIComponent(id)}`, mode, { method: "DELETE" }, `&revision=${revision}`);
export const setMessageRead = (mode: InboxMode, messageId: string, isRead: boolean) =>
  request<{ isRead: boolean }>(`/messages/${encodeURIComponent(messageId)}/read`, mode, json("POST", { isRead }));
