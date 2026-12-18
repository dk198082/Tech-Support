export type InboxMode = "support" | "personal";

export class PersonalInboxError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

export interface MailboxFolder {
  id: string;
  displayName: string;
  unreadItemCount: number;
  totalItemCount: number;
  /** App-scoped parent reference for nested server-side mailbox folders. */
  parentId?: string;
}

export interface MailboxFoldersResponse {
  mailboxEmail: string;
  folders: MailboxFolder[];
}

export interface MailboxMessage {
  graphMessageId: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  receivedAt: string;
  bodyPreview: string;
  hasAttachments?: boolean;
  isRead?: boolean;
  folderId: string;
  triageId?: number;
  /** Durable server-backed case association, never inferred from the subject. */
  associatedCaseId?: string;
}

export interface MailboxMessagesResponse {
  mailboxEmail: string;
  items: MailboxMessage[];
  nextCursor?: string;
}

export interface MailboxBodyResponse {
  bodyHtml?: string;
  bodyPreview?: string;
}

export interface MailboxAttachment {
  id: string;
  name: string;
  sizeBytes?: number;
  contentType?: string;
}

export async function fetchMailboxFolders(mode: InboxMode): Promise<MailboxFoldersResponse> {
  const res = await fetch(`/api/mailbox/folders?mode=${mode}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    if (mode === "personal") {
      throw new PersonalInboxError(body.error ?? "Failed to load personal inbox folders", body.code);
    }
    throw new Error(body.error ?? "Failed to load folders");
  }
  return res.json() as Promise<MailboxFoldersResponse>;
}

export async function fetchMailboxMessages({
  mode,
  folderId,
  days,
  cursor,
  search,
}: {
  mode: InboxMode;
  folderId: string;
  days: "30" | "90" | "all";
  cursor?: string;
  search?: string;
}): Promise<MailboxMessagesResponse> {
  const params = new URLSearchParams({ mode, folder: folderId, days });
  if (cursor) params.set("cursor", cursor);
  if (search?.trim()) params.set("search", search.trim());
  
  const res = await fetch(`/api/mailbox/messages?${params.toString()}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    if (mode === "personal") {
      throw new PersonalInboxError(body.error ?? "Failed to load personal inbox messages", body.code);
    }
    throw new Error(body.error ?? "Failed to load messages");
  }
  return res.json() as Promise<MailboxMessagesResponse>;
}

export async function fetchMailboxMessageBody(mode: InboxMode, messageId: string): Promise<MailboxBodyResponse> {
  const res = await fetch(`/api/mailbox/messages/${encodeURIComponent(messageId)}/body?mode=${mode}`);
  if (!res.ok) throw new Error("Failed to load message body");
  return res.json() as Promise<MailboxBodyResponse>;
}

export async function fetchMailboxAttachments(
  mode: InboxMode,
  messageId: string,
): Promise<{ attachments: MailboxAttachment[] }> {
  const res = await fetch(`/api/mailbox/messages/${encodeURIComponent(messageId)}/attachments?mode=${mode}`);
  if (!res.ok) throw new Error("Could not load email attachments");
  return res.json() as Promise<{ attachments: MailboxAttachment[] }>;
}

export async function moveMailboxMessage(
  mode: InboxMode,
  messageId: string,
  destinationFolder: string,
): Promise<void> {
  const res = await fetch(`/api/mailbox/messages/${encodeURIComponent(messageId)}/move?mode=${mode}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ destinationFolder }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Could not move email");
  }
}

export async function fetchTriageAttachments(
  mode: InboxMode,
  triageId: number,
): Promise<{ attachments: MailboxAttachment[] }> {
  const base = mode === "personal" ? "/api/personal-email-triage" : "/api/email-triage";
  const res = await fetch(`${base}/${triageId}/attachments`);
  if (!res.ok) throw new Error("Could not load email attachments");
  return res.json() as Promise<{ attachments: MailboxAttachment[] }>;
}

export const caseEmailBodyQueryKey = (caseId: string, messageId: string) =>
  ["email-body-html", caseId, messageId] as const;

export async function fetchCaseEmailBody(caseId: string, messageId: string): Promise<{ body: string }> {
  const res = await fetch(`/api/email/${encodeURIComponent(caseId)}/messages/${encodeURIComponent(messageId)}/body`);
  if (!res.ok) throw new Error("Failed to load case email body");
  return res.json() as Promise<{ body: string }>;
}
