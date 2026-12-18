import { randomUUID } from "node:crypto";
import { authorizeSignatureImages } from "./signature-images.js";
import { pool } from "@workspace/db";
import { DEFAULT_EMAIL_PREFERENCES, EmailWorkspaceError, emailHtmlText, sanitizeEmailHtml, type DraftContent, type EmailPreferences, type MailMode } from "./email-workspace-model.js";

export interface WorkspaceScope { userId: string; mode: MailMode; mailboxEmail: string }
export interface DraftMeta {
  id: string; revision: number; contextKey: string; action: DraftContent["action"]; caseId?: string; sourceMessageId?: string;
  signatureId: string | null; attachmentRefs: unknown[]; updatedAt: string;
}
export interface DraftRow { id: string; revision: number; graph_id: string | null; graph_etag: string | null; status: string; metadata: DraftMeta; pending_metadata?: DraftMeta | null; updated_at?: string | Date }
let schema: Promise<void> | undefined;
export function ensureEmailWorkspaceSchema(): Promise<void> {
  if (!schema) schema = pool.query(`
    CREATE TABLE IF NOT EXISTS email_workspace_preferences (
      user_id text NOT NULL, mode text NOT NULL, mailbox_email text NOT NULL,
      preferences jsonb NOT NULL DEFAULT '{}', PRIMARY KEY(user_id,mode,mailbox_email)
    );
    CREATE TABLE IF NOT EXISTS email_workspace_signatures (
      id uuid PRIMARY KEY, user_id text NOT NULL, mode text NOT NULL, mailbox_email text NOT NULL,
      name text NOT NULL, html text NOT NULL, plain_text text NOT NULL, revision integer NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS email_workspace_drafts (
      id uuid PRIMARY KEY, user_id text NOT NULL, mode text NOT NULL, mailbox_email text NOT NULL,
      context_key text NOT NULL, graph_id text, graph_etag text,
      status text NOT NULL DEFAULT 'saving', revision integer NOT NULL DEFAULT 1,
      metadata jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE email_workspace_drafts ADD COLUMN IF NOT EXISTS pending_metadata jsonb;
    ALTER TABLE email_workspace_drafts ADD COLUMN IF NOT EXISTS preparation jsonb;
    CREATE TABLE IF NOT EXISTS email_workspace_signature_images (
      id uuid PRIMARY KEY, user_id text NOT NULL, mode text NOT NULL, mailbox_email text NOT NULL,
      upload_path text NOT NULL, object_path text, size_bytes integer NOT NULL, content_type text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS email_workspace_active_context
      ON email_workspace_drafts(user_id,mode,mailbox_email,context_key)
      WHERE status NOT IN ('sent','discarded');
  `).then(() => undefined).catch(error => { schema = undefined; throw error; });
  return schema;
}
const scopeArgs = (s: WorkspaceScope) => [s.userId, s.mode, s.mailboxEmail.toLowerCase()];
export async function getWorkspace(s: WorkspaceScope) {
  await ensureEmailWorkspaceSchema();
  const args = scopeArgs(s);
  const [preferences, signatures, drafts] = await Promise.all([
    pool.query("SELECT preferences FROM email_workspace_preferences WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3", args),
    pool.query("SELECT id,name,html,plain_text AS text,revision FROM email_workspace_signatures WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 ORDER BY name,id", args),
    pool.query("SELECT id,revision,metadata,updated_at,status FROM email_workspace_drafts WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND status NOT IN ('sent','discarded') ORDER BY updated_at DESC LIMIT 100", args),
  ]);
  return {
    identity: { mode: s.mode, mailboxEmail: s.mailboxEmail },
    preferences: { ...DEFAULT_EMAIL_PREFERENCES, ...preferences.rows[0]?.preferences } as EmailPreferences,
    signatures: signatures.rows,
    drafts: drafts.rows.map(row => ({ ...row.metadata, id: row.id, revision: row.revision, updatedAt: new Date(row.updated_at).toISOString(), status: row.status })),
  };
}
export async function savePreferences(s: WorkspaceScope, patch: Partial<EmailPreferences>) {
  await ensureEmailWorkspaceSchema();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const id of [patch.defaultNewSignatureId, patch.defaultReplySignatureId]) if (id && !(await client.query("SELECT id FROM email_workspace_signatures WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 FOR SHARE", [...scopeArgs(s), id])).rowCount) throw new EmailWorkspaceError(400, "Choose one of your signatures for this sender.");
    const result = await client.query(`INSERT INTO email_workspace_preferences(user_id,mode,mailbox_email,preferences) VALUES($1,$2,$3,$4::jsonb)
    ON CONFLICT(user_id,mode,mailbox_email) DO UPDATE SET preferences=email_workspace_preferences.preferences || EXCLUDED.preferences RETURNING preferences`, [...scopeArgs(s), JSON.stringify(patch)]);
    await client.query("COMMIT");
    return { ...DEFAULT_EMAIL_PREFERENCES, ...result.rows[0].preferences };
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
export async function saveSignature(s: WorkspaceScope, value: { name?: unknown; html?: unknown; revision?: unknown }, id?: string) {
  await ensureEmailWorkspaceSchema();
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 100) throw new EmailWorkspaceError(400, "Name your signature (up to 100 characters).");
  const html = sanitizeEmailHtml(value.html, true), text = emailHtmlText(html);
  await authorizeSignatureImages(s, html);
  if (!text && !/<img\b/.test(html)) throw new EmailWorkspaceError(400, "Signature content is empty.");
  const args = [...scopeArgs(s), value.name.trim(), html, text];
  const result = id
    ? await pool.query("UPDATE email_workspace_signatures SET name=$4,html=$5,plain_text=$6,revision=revision+1 WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$7 AND revision=$8 RETURNING id,name,html,plain_text AS text,revision", [...args, id, value.revision])
    : await pool.query("INSERT INTO email_workspace_signatures(user_id,mode,mailbox_email,name,html,plain_text,id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,name,html,plain_text AS text,revision", [...args, randomUUID()]);
  if (!result.rowCount) throw new EmailWorkspaceError(409, "Signature changed or is unavailable. Reload before saving.");
  return result.rows[0];
}
export async function removeSignature(s: WorkspaceScope, id: string, revision: number) {
  await ensureEmailWorkspaceSchema();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("DELETE FROM email_workspace_signatures WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 AND revision=$5 RETURNING id", [...scopeArgs(s), id, revision]);
    if (!r.rowCount) throw new EmailWorkspaceError(409, "Signature changed or is unavailable.");
    await client.query(`UPDATE email_workspace_preferences SET preferences=preferences ||
      CASE WHEN preferences->>'defaultNewSignatureId'=$4 THEN '{"defaultNewSignatureId":null}'::jsonb ELSE '{}'::jsonb END ||
      CASE WHEN preferences->>'defaultReplySignatureId'=$4 THEN '{"defaultReplySignatureId":null}'::jsonb ELSE '{}'::jsonb END
      WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3`, [...scopeArgs(s), id]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
export async function getDraftRow(s: WorkspaceScope, id: string): Promise<DraftRow> {
  await ensureEmailWorkspaceSchema();
  const r = await pool.query("SELECT id,revision,graph_id,graph_etag,status,metadata,pending_metadata,updated_at FROM email_workspace_drafts WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 AND status NOT IN ('sent','discarded')", [...scopeArgs(s), id]);
  if (!r.rowCount) throw new EmailWorkspaceError(404, "This draft is not available to your account and sending identity.");
  return r.rows[0];
}
export async function createDraftRow(s: WorkspaceScope, content: DraftContent): Promise<DraftRow> {
  await ensureEmailWorkspaceSchema();
  const id = randomUUID();
  const metadata: DraftMeta = { id, revision: 1, contextKey: content.contextKey, action: content.action,
    ...(content.caseId ? { caseId: content.caseId } : {}), ...(content.sourceMessageId ? { sourceMessageId: content.sourceMessageId } : {}),
    signatureId: content.signatureId, attachmentRefs: content.attachmentRefs, updatedAt: new Date().toISOString() };
  try {
    const r = await pool.query("INSERT INTO email_workspace_drafts(id,user_id,mode,mailbox_email,context_key,metadata) VALUES($4,$1,$2,$3,$5,$6::jsonb) RETURNING *", [...scopeArgs(s), id, content.contextKey, JSON.stringify(metadata)]);
    return r.rows[0];
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new EmailWorkspaceError(409, "A saved draft already exists here. Resume it instead of overwriting it.");
    throw error;
  }
}
export async function transitionDraft(s: WorkspaceScope, id: string, revision: number, from: string, to: string): Promise<DraftRow> {
  await ensureEmailWorkspaceSchema();
  const r = await pool.query("UPDATE email_workspace_drafts SET status=$6,updated_at=now() WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 AND revision=$5 AND status=$7 RETURNING *", [...scopeArgs(s), id, revision, to, from]);
  if (!r.rowCount) throw new EmailWorkspaceError(409, "Draft changed, is busy, or delivery is uncertain. Reload it; check Sent Items before sending again.");
  return r.rows[0];
}
export async function updateDraftRow(s: WorkspaceScope, row: DraftRow, patch: { graphId: string; etag: string | null; metadata: DraftMeta }) {
  const r = await pool.query("UPDATE email_workspace_drafts SET graph_id=$4,graph_etag=$5,metadata=$6::jsonb,pending_metadata=NULL,revision=revision+1,status='active',updated_at=now() WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$7 AND status='saving' RETURNING revision", [...scopeArgs(s), patch.graphId, patch.etag, JSON.stringify(patch.metadata), row.id]);
  if (!r.rowCount) throw new EmailWorkspaceError(409, "Draft save could not be confirmed. Your edits are still in the editor.");
  return r.rows[0].revision as number;
}
