import type { Request } from "express";
import type { AuthUser } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { GRAPH_BASE, getGraphToken } from "./graph-client.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";
import { getPersonalMailboxConnection, verifyPersonalMailboxAccess } from "./personal-email-triage-store.js";
import { EmailWorkspaceError, sanitizeEmailHtml, emailHtmlText, type DraftContent, type MailMode } from "./email-workspace-model.js";
import { createDraftRow, getDraftRow, transitionDraft, updateDraftRow, type WorkspaceScope, type DraftRow, type DraftMeta } from "./email-workspace-store.js";
import { logger } from "./logger.js";
import { authorizeSignatureImages } from "./signature-images.js";
import { listWorkspaceAttachments, transferWorkspaceAttachments, previewWorkspaceAttachment } from "./email-workspace-attachments.js";
import type { OutgoingEmailAttachment } from "./email-workspace-attachments.js";
import { beginPreparation } from "./email-workspace-progress.js";

export interface MailAuthority extends WorkspaceScope { token: string; graphOwner: string }
export async function emailWorkspaceAuthority(req: Request): Promise<MailAuthority> {
  const user = req.user as AuthUser | undefined;
  if (!req.isAuthenticated?.() || !user?.id) throw new EmailWorkspaceError(401, "Sign in to use email settings and drafts.");
  const mode = req.query.mode;
  if (mode !== "support" && mode !== "personal") throw new EmailWorkspaceError(400, "Choose personal or support email.");
  if (mode === "personal") {
    const connection = await getPersonalMailboxConnection(user.id);
    await verifyPersonalMailboxAccess(connection.accessToken);
    return { userId: user.id, mode, mailboxEmail: connection.mailboxEmail.toLowerCase(), token: connection.accessToken, graphOwner: "me" };
  }
  const token = await getGraphToken();
  if (!token) throw new EmailWorkspaceError(503, "Support mailbox connection is unavailable.");
  const mailboxEmail = getSupportMailboxEmail().toLowerCase();
  return { userId: user.id, mode, mailboxEmail, token, graphOwner: `users/${encodeURIComponent(mailboxEmail)}` };
}
const headers = (a: MailAuthority) => ({ Authorization: `Bearer ${a.token}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' });
// Named MAPI properties make a timed-out create discoverable without storing
// message content or relying on the subject as an identity.
const DRAFT_MARKER = "String {88d18f2e-6b69-4d39-bf74-e76e459d8cf3} Name TechDeskWorkspaceDraft";
const REVISION_MARKER = "String {88d18f2e-6b69-4d39-bf74-e76e459d8cf3} Name TechDeskWorkspaceRevision";
const draftUrl = (a: MailAuthority, id: string) => `${GRAPH_BASE}/${a.graphOwner}/messages/${encodeURIComponent(id)}`;
async function graph(a: MailAuthority, url: string, init?: RequestInit): Promise<Record<string, any>> {
  const r = await fetch(url, { ...init, headers: { ...headers(a), ...init?.headers }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new EmailWorkspaceError(r.status === 412 ? 409 : r.status === 404 ? 404 : 503,
    r.status === 412 ? "This draft was changed in Outlook. Reload before saving." : `Microsoft could not complete the email action (${r.status}). Your edits have not been discarded.`);
  if (r.status === 204) return {};
  const value = await r.json() as Record<string, any>;
  if (!value["@odata.etag"] && r.headers.get("etag")) value["@odata.etag"] = r.headers.get("etag");
  return value;
}
async function readGraphDraft(a: MailAuthority, row: DraftRow) {
  if (!row.graph_id) throw new EmailWorkspaceError(409, "The previous draft save is incomplete. Keep your edits and retry after checking Outlook Drafts.");
  const expand = encodeURIComponent(`singleValueExtendedProperties($filter=id eq '${REVISION_MARKER}')`);
  const data = await graph(a, `${draftUrl(a, row.graph_id)}?$select=id,isDraft,body,subject,toRecipients,ccRecipients,bccRecipients,hasAttachments&$expand=${expand}`);
  if (data.isDraft !== true) throw new EmailWorkspaceError(409, "This message is no longer an editable draft. Check Sent Items before sending again.");
  if (typeof data["@odata.etag"] !== "string") throw new EmailWorkspaceError(503, "Microsoft did not supply the draft's change version. Keep your editor open.");
  return data;
}
async function findUnconfirmedDraft(a: MailAuthority, row: DraftRow): Promise<string | null> {
  const filter = `singleValueExtendedProperties/Any(ep:ep/id eq '${DRAFT_MARKER}' and ep/value eq '${row.id}')`;
  const result = await graph(a, `${GRAPH_BASE}/${a.graphOwner}/mailFolders/drafts/messages?$filter=${encodeURIComponent(filter)}&$select=id,isDraft&$top=2`);
  if (!Array.isArray(result.value)) throw new EmailWorkspaceError(503, "Microsoft did not confirm the draft recovery search.");
  if (result.value.length > 1) throw new EmailWorkspaceError(409, "Multiple Microsoft working copies exist. Review Outlook Drafts before continuing.");
  return result.value[0]?.isDraft === true ? result.value[0].id : null;
}
async function recoverUnknownSave(a: MailAuthority, row: DraftRow): Promise<DraftRow> {
  const graphId = row.graph_id ?? await findUnconfirmedDraft(a, row);
  if (!graphId) throw new EmailWorkspaceError(404, "Microsoft has no confirmed saved copy. Keep your text or discard this failed-save placeholder before starting again.");
  const data = await readGraphDraft(a, { ...row, graph_id: graphId });
  const savedVersion = data.singleValueExtendedProperties?.find((p: any) => p.id === REVISION_MARKER)?.value;
  const metadata = row.pending_metadata && savedVersion === String(row.pending_metadata.revision) ? row.pending_metadata : row.metadata;
  const update = await pool.query(`UPDATE email_workspace_drafts SET graph_id=$2,graph_etag=$3,metadata=$4::jsonb,pending_metadata=NULL,
    status='active',revision=revision+1 WHERE id=$1 AND revision=$5 AND status='save_unknown' RETURNING *`,
    [row.id, graphId, data["@odata.etag"], JSON.stringify(metadata), row.revision]);
  if (!update.rowCount) throw new EmailWorkspaceError(409, "Draft recovery changed in another window. Reload before continuing.");
  return update.rows[0];
}
export async function readWorkspaceDraft(a: MailAuthority, id: string) {
  let row = await getDraftRow(a, id);
  if (row.status === "saving" && row.updated_at && Date.now() - new Date(row.updated_at).getTime() > 120_000) row = await transitionDraft(a, id, row.revision, "saving", "save_unknown");
  if (row.status === "save_unknown") row = await recoverUnknownSave(a, row);
  if (row.status !== "active") throw new EmailWorkspaceError(409, "This draft is busy or delivery/save status is uncertain. Check Outlook before continuing.");
  const data = await readGraphDraft(a, row);
  // hasAttachments excludes inline-only drafts: always enumerate the collection.
  const microsoftAttachments = await listWorkspaceAttachments(a, row.graph_id!);
  const confirmed = await readGraphDraft(a, row);
  if (confirmed["@odata.etag"] !== data["@odata.etag"]) throw new EmailWorkspaceError(409, "Draft changed while loading its files. Reload it.");
  const etag = typeof data["@odata.etag"] === "string" ? data["@odata.etag"] : null;
  if (etag !== row.graph_etag) {
    const update = await pool.query("UPDATE email_workspace_drafts SET graph_etag=$2,revision=revision+1 WHERE id=$1 AND revision=$3 AND status='active' RETURNING revision", [row.id, etag, row.revision]);
    if (!update.rowCount) throw new EmailWorkspaceError(409, "Draft changed while loading. Reload it.");
    row = { ...row, graph_etag: etag, revision: update.rows[0].revision };
  }
  const html = data.body?.contentType?.toLowerCase() === "html"
    ? sanitizeEmailHtml(data.body.content ?? "")
    : sanitizeEmailHtml(`<div style="white-space:pre-wrap">${String(data.body?.content ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`);
  const recipients = (key: string) => (data[key] ?? []).map((r: any) => r.emailAddress?.address).filter((v: unknown) => typeof v === "string");
  return { ...row.metadata, microsoftAttachments, id: row.id, revision: row.revision, subject: String(data.subject ?? ""), html, text: emailHtmlText(html),
    to: recipients("toRecipients"), cc: recipients("ccRecipients"), bcc: recipients("bccRecipients") };
}

export async function previewWorkspaceDraftImage(a: MailAuthority, id: string, attachmentId: string) {
  // Resolve ownership before any Graph access, even for the shared support mailbox.
  const row = await getDraftRow(a, id);
  if (row.status !== "active") throw new EmailWorkspaceError(409, "Reload the saved draft before previewing images.");
  const before = await readGraphDraft(a, row);
  if (before["@odata.etag"] !== row.graph_etag) throw new EmailWorkspaceError(409, "Draft changed in Outlook. Reload it.");
  const image = await previewWorkspaceAttachment(a, row.graph_id!, attachmentId);
  const after = await readGraphDraft(a, row);
  if (after["@odata.etag"] !== before["@odata.etag"]) throw new EmailWorkspaceError(409, "Draft changed while loading its image. Reload it.");
  return image;
}
export async function saveWorkspaceDraft(a: MailAuthority, content: DraftContent, id?: string, revision?: number) {
  await authorizeSignatureImages(a, content.html);
  let row: DraftRow;
  if (id) {
    const current = await getDraftRow(a, id);
    if (current.metadata.contextKey !== content.contextKey || current.metadata.caseId !== content.caseId || current.metadata.sourceMessageId !== content.sourceMessageId || current.metadata.action !== content.action) throw new EmailWorkspaceError(400, "A draft cannot be moved to another case or source message.");
    const remote = await readGraphDraft(a, current);
    if ((remote["@odata.etag"] ?? null) !== current.graph_etag) throw new EmailWorkspaceError(409, "Draft changed in Outlook. Reload it before saving.");
    row = await transitionDraft(a, id, revision!, "active", "saving");
  } else row = await createDraftRow(a, content);
  const recipients = (items: string[]) => items.map(address => ({ emailAddress: { address } }));
  const metadata: DraftMeta = { id: row.id, revision: row.revision + 1, contextKey: content.contextKey, action: content.action,
    ...(content.caseId ? { caseId: content.caseId } : {}), ...(content.sourceMessageId ? { sourceMessageId: content.sourceMessageId } : {}),
    signatureId: content.signatureId, attachmentRefs: content.attachmentRefs, updatedAt: new Date().toISOString() };
  try {
    await pool.query("UPDATE email_workspace_drafts SET pending_metadata=$2::jsonb WHERE id=$1 AND status='saving'", [row.id, JSON.stringify(metadata)]);
    const payload = {
      subject: content.subject, body: { contentType: "HTML", content: content.html },
      toRecipients: recipients(content.to), ccRecipients: recipients(content.cc), bccRecipients: recipients(content.bcc),
      singleValueExtendedProperties: [{ id: DRAFT_MARKER, value: row.id }, { id: REVISION_MARKER, value: String(metadata.revision) }],
    };
    const saved = await graph(a, row.graph_id ? draftUrl(a, row.graph_id) : `${GRAPH_BASE}/${a.graphOwner}/messages`, {
      method: row.graph_id ? "PATCH" : "POST",
      ...(row.graph_etag ? { headers: { "If-Match": row.graph_etag } } : {}),
      body: JSON.stringify(payload),
    });
    const graphId = saved.id ?? row.graph_id;
    if (!graphId) throw new EmailWorkspaceError(503, "Microsoft did not confirm the saved draft. Keep your editor open.");
    if (typeof saved["@odata.etag"] !== "string") throw new EmailWorkspaceError(503, "Microsoft did not confirm the draft change version. Reload the saved version before continuing.");
    const newRevision = await updateDraftRow(a, row, { graphId, etag: saved["@odata.etag"] ?? null, metadata });
    return { ...content, id: row.id, revision: newRevision, updatedAt: metadata.updatedAt };
  } catch (error) {
    // A Graph response failure is explicit; a network/DB failure after a write
    // can be ambiguous. Never retry an uncertain create/overwrite silently.
    const definiteRejection = error instanceof EmailWorkspaceError && /\((400|401|403|404)\)/.test(error.message);
    await pool.query("UPDATE email_workspace_drafts SET status=$2 WHERE id=$1 AND status='saving'",
      [row.id, definiteRejection ? (row.graph_id ? "active" : "discarded") : "save_unknown"]).catch(() => undefined);
    throw error;
  }
}
export async function discardWorkspaceDraft(a: MailAuthority, id: string, revision: number) {
  const row = await getDraftRow(a, id);
  if (row.revision !== revision) throw new EmailWorkspaceError(409, "This draft changed. Reload it before discarding.");
  if (row.status === "save_unknown" && !row.graph_id) {
    if (!await findUnconfirmedDraft(a, row)) {
      await transitionDraft(a, id, revision, "save_unknown", "discarded");
      return;
    }
    await recoverUnknownSave(a, row);
    throw new EmailWorkspaceError(409, "The saved version was recovered. Reload and review it before discarding.");
  }
  let data;
  try { data = await readGraphDraft(a, row); }
  catch (error) {
    if (error instanceof EmailWorkspaceError && error.status === 404) { await transitionDraft(a, id, revision, row.status, "discarded"); return; }
    throw error;
  }
  if ((data["@odata.etag"] ?? null) !== row.graph_etag) throw new EmailWorkspaceError(409, "Draft changed in Outlook. Reload before discarding.");
  await transitionDraft(a, id, revision, "active", "discarding");
  try {
    await graph(a, draftUrl(a, row.graph_id!), { method: "DELETE", ...(row.graph_etag ? { headers: { "If-Match": row.graph_etag } } : {}) });
    await transitionDraft(a, id, revision, "discarding", "discarded");
  } catch (error) {
    await transitionDraft(a, id, revision, "discarding", "active").catch(() => undefined);
    throw error;
  }
}
export async function markWorkspaceRead(a: MailAuthority, id: string, isRead: boolean) {
  await graph(a, draftUrl(a, id), { method: "PATCH", body: JSON.stringify({ isRead }) });
  return { isRead };
}

/** The editor copy is never sent directly: canonical send handlers retain
 * native threading, attachment authorization and case admission behavior. */
export async function withWorkspaceDraftDelivery<T>(input: { workspaceDraftId?: string; workspaceDraftRevision?: number; subject?: string; bodyHtml?: string; toEmail?: string; sourceMessageId?: string; replyToMessageId?: string },
  scope: WorkspaceScope & { caseId?: string }, operation: (attachments: OutgoingEmailAttachment[], beforeDispatch: () => Promise<void>) => Promise<T>): Promise<T & { workspaceDraftCleanup?: boolean }> {
  if (!input.workspaceDraftId) return operation([], async () => undefined) as Promise<T & { workspaceDraftCleanup?: boolean }>;
  const row = await getDraftRow(scope, input.workspaceDraftId);
  if (row.metadata.caseId !== scope.caseId || (row.metadata.sourceMessageId ?? undefined) !== (input.sourceMessageId ?? input.replyToMessageId ?? undefined)) throw new EmailWorkspaceError(409, "This saved draft belongs to a different case or source message.");
  if (!Number.isInteger(input.workspaceDraftRevision)) throw new EmailWorkspaceError(400, "Save the draft before sending.");
  const token = scope.mode === "support" ? await getGraphToken() : (await getPersonalMailboxConnection(scope.userId)).accessToken;
  if (!token) throw new EmailWorkspaceError(503, "Microsoft connection is unavailable. Your draft has not been sent.");
  const authority: MailAuthority = { ...scope, token, graphOwner: scope.mode === "personal" ? "me" : `users/${encodeURIComponent(scope.mailboxEmail)}` };
  const latest = await readGraphDraft(authority, row);
  if (latest["@odata.etag"] !== row.graph_etag) throw new EmailWorkspaceError(409, "The working draft changed in Outlook. Reload before sending.");
  const claimed = await transitionDraft(scope, row.id, input.workspaceDraftRevision!, "active", "sending");
  let result: T;
  // Entering the canonical handler is conservatively uncertain unless it
  // explicitly proves emailNotSent. The progress boundary must not relax this.
  let operationStarted = false;
  let progress: Awaited<ReturnType<typeof beginPreparation>> | undefined;
  const verifyVersion = async () => {
    const confirmed = await readGraphDraft(authority, row);
    if (confirmed["@odata.etag"] !== row.graph_etag) throw new EmailWorkspaceError(409, "The working draft changed while preparing its files. Reload before sending.");
  };
  const beforeDispatch = async () => {
    await verifyVersion();
    await progress?.dispatch();
  };
  try {
    progress = await beginPreparation(scope, row.id, claimed.revision);
    const attachments = await transferWorkspaceAttachments(authority, row.graph_id!, progress);
    await verifyVersion();
    await progress.check();
    operationStarted = true;
    result = await operation(attachments, beforeDispatch);
  }
  catch (error) {
    // A failed preflight can be proven not sent; all other errors stay blocked.
    const code = (error as { status?: number }).status;
    const next = !operationStarted || (error as { emailNotSent?: boolean }).emailNotSent || code && [400, 401, 403, 404].includes(code) ? "active" : "send_unknown";
    await progress?.finish(next === "send_unknown" ? "unknown" : /Preparation cancelled/.test((error as Error).message) ? "cancelled" : "failed").catch(() => undefined);
    await transitionDraft(scope, row.id, claimed.revision, "sending", next).catch(() => undefined);
    throw error;
  }
  let cleanup = true;
  // Never turn an accepted delivery into a retryable failure if progress storage
  // is unavailable. Canonical send handlers resolve only after acceptance.
  await progress?.finish("accepted").catch(error => logger.warn({ err: error }, "Email accepted; preparation status update failed"));
  try { await transitionDraft(scope, row.id, claimed.revision, "sending", "sent"); }
  catch (error) { cleanup = false; logger.warn({ err: error }, "Email delivered; workspace draft finalization uncertain. Resending is blocked."); }
  // No personal token lookup or arbitrary mailbox selection from browser data.
  try {
    if (!claimed.graph_id) throw new Error("Draft cleanup unavailable");
    const data = await readGraphDraft(authority, claimed);
    if (data["@odata.etag"] !== claimed.graph_etag) throw new Error("Working draft changed after dispatch; it was preserved in Outlook.");
    await graph(authority, draftUrl(authority, claimed.graph_id), { method: "DELETE", headers: { "If-Match": claimed.graph_etag! } });
  } catch (error) { cleanup = false; logger.warn({ err: error }, "Email delivered; saved working draft cleanup pending. Do not resend."); }
  return { ...result, workspaceDraftCleanup: cleanup };
}
