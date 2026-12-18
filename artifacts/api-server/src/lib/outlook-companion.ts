import { randomUUID } from "node:crypto";
import type { AuthUser, OutlookMessageReference, CompanionCaseUpdate, EmailMessage } from "@workspace/api-zod";
import { GRAPH_BASE } from "./graph-client.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";
import { getPersonalMailboxConnection, verifyPersonalMailboxAccess, PersonalMailboxError } from "./personal-email-triage-store.js";
import { normalizeGraphMessage, type EmailMailboxAccess } from "./email-store.js";
import { GraphMailReadError, readGraphMailJson } from "./graph-mail-read.js";
import { getEmailLinkAnchors } from "./email-attach-store.js";
import { emailLinkIdentities } from "./email-link-candidates.js";
import { matchCaseEmail } from "./case-email-links.js";
import { saveCaseEmailEvidence } from "./case-email-evidence.js";
import { archiveGraphEmailAttachments } from "./case-email-attachment-store.js";
import { getCase, recordCaseActivity } from "./case-store.js";
import { getD365CrmPool, acquireOutlookCaseClient, type PoolClient } from "./d365crm-db.js";
import { caseDatabaseOperation } from "./case-database-error.js";
import { logger } from "./logger.js";
import type { InboundEmailMessage } from "./email-case-intake.js";
import { subjectCaseIds } from "./email-subject.js";

export class OutlookError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function readOutlookMessage(user: AuthUser, ref: OutlookMessageReference, includeLinks = true) {
  let mailbox: EmailMailboxAccess;
  if (ref.mode === "personal") {
    const connection = await getPersonalMailboxConnection(user.id);
    await verifyPersonalMailboxAccess(connection.accessToken);
    mailbox = { mailboxEmail: connection.mailboxEmail, accessToken: connection.accessToken, graphOwner: "me" };
  } else {
    const mailboxEmail = getSupportMailboxEmail();
    if (!mailboxEmail) throw new OutlookError(503, "The Technical Support mailbox is unavailable.");
    // Reading an arbitrary Outlook-selected message is not admitted case
    // history. Let Graph enforce this agent's permission on the exact item.
    // Never fall back to the application's broader mailbox access.
    let connection;
    try { connection = await getPersonalMailboxConnection(user.id); }
    catch (error) {
      if (error instanceof PersonalMailboxError && error.code !== "mailbox_unavailable") {
        throw new OutlookError(403, "Connect your Microsoft account with shared mailbox read permission to use this mailbox.");
      }
      throw error;
    }
    mailbox = { mailboxEmail, accessToken: connection.accessToken, graphOwner: `users/${encodeURIComponent(mailboxEmail)}` };
  }
  const select = "id,subject,from,sender,toRecipients,ccRecipients,body,receivedDateTime,sentDateTime,isRead,isDraft,hasAttachments,conversationId,internetMessageId,internetMessageHeaders";
  let raw: Record<string, unknown>;
  try { raw = await readGraphMailJson<Record<string, unknown>>(
    `${GRAPH_BASE}/${mailbox.graphOwner}/messages/${encodeURIComponent(ref.messageId)}?$select=${select}&$expand=attachments($select=id,name,size,contentType)`,
    { headers: { Authorization: `Bearer ${mailbox.accessToken}`, Prefer: 'IdType="ImmutableId", outlook.body-content-type="html"' } },
  ); } catch (error) {
    if (error instanceof GraphMailReadError && (error.status === 401 || error.status === 403)) {
      throw new OutlookError(403, "Microsoft denied access to this message. Reconnect Microsoft with shared mailbox read permission, or ask your administrator for mailbox access.");
    }
    throw error;
  }
  if (raw.isDraft === true) throw new OutlookError(409, "Select a received or sent email. Unsent drafts cannot create or link case evidence.");
  const from = (raw.from as { emailAddress?: { address?: string } } | undefined)?.emailAddress?.address ?? "";
  const { __isoTime, ...message } = normalizeGraphMessage(raw, from.toLowerCase() === mailbox.mailboxEmail.toLowerCase() ? "outbound" : "inbound");
  const caseId = includeLinks ? await resolveOutlookCaseLink({ raw, mailbox, message }) : null;
  const inbound: InboundEmailMessage = {
    id: `outlook:${mailbox.mailboxEmail.toLowerCase()}:${String(raw.id)}`,
    sourceGraphMessageId: String(raw.id), mailboxEmail: mailbox.mailboxEmail,
    sourceAccessToken: mailbox.accessToken, subject: message.subject, body: message.body,
    from: message.from, fromEmail: message.fromEmail, receivedAt: __isoTime,
    hasAttachments: !!message.attachments?.length, isRead: message.isRead,
    attachments: (message.attachments ?? []).map(a => ({
      id: a.id, name: a.name, contentType: a.contentType ?? "application/octet-stream", size: a.sizeBytes ?? 0,
    })),
  };
  return { raw, mailbox, message, caseId, inbound };
}

type SelectedOutlookMessage = Awaited<ReturnType<typeof readOutlookMessage>>;

/** Refresh association state inside the lock, without repeating Graph/OAuth IO. */
export async function resolveOutlookCaseLink(
  selected: { raw: Record<string, unknown>; mailbox: EmailMailboxAccess; message: EmailMessage },
  client?: PoolClient,
) {
  const { raw, mailbox, message } = selected;
  const headers = raw.internetMessageHeaders as Array<{ name?: string; value?: string }> | undefined;
  const smtpIds = [
    ...(typeof raw.internetMessageId === "string" ? [raw.internetMessageId] : []),
    ...(headers ?? []).filter(h => /^(in-reply-to|references)$/i.test(h.name ?? ""))
      .flatMap(h => h.value?.match(/<[^<>\s]+>/g) ?? []),
  ];
  const anchors = await caseDatabaseOperation(() =>
    getEmailLinkAnchors(mailbox.mailboxEmail, smtpIds, subjectCaseIds(message.subject), emailLinkIdentities([raw]), client));
  return matchCaseEmail(raw, mailbox.mailboxEmail, anchors);
}

export async function admitOutlookMessage(user: AuthUser, ref: OutlookMessageReference, caseId: string) {
  const selected = await readOutlookMessage(user, ref);
  await saveSelectedOutlookMessage(user, selected, caseId);
  await archiveSelectedOutlookMessage(selected, caseId);
  return { message: selected.message, caseId, mode: ref.mode, mailboxEmail: selected.mailbox.mailboxEmail };
}

/** Only accepts a server-fetched, authorized message; caller owns the item lock. */
export async function saveSelectedOutlookMessage(user: AuthUser, selected: SelectedOutlookMessage, caseId: string, client?: PoolClient) {
  if (!await caseDatabaseOperation(() => getCase(caseId, client))) throw new OutlookError(404, "Case not found.");
  if (selected.caseId && selected.caseId !== caseId) throw new OutlookError(409, `This message is already associated with ${selected.caseId}.`);
  await caseDatabaseOperation(() => saveCaseEmailEvidence({
    caseId, graphMessageId: selected.message.id, mailboxEmail: selected.mailbox.mailboxEmail,
    attachedBy: user.id, attachedAt: new Date().toISOString(), snapshot: selected.message,
  }, client));
}

/** Slow Graph/object-storage work must not retain the database lock connection. */
export async function archiveSelectedOutlookMessage(selected: SelectedOutlookMessage, caseId: string) {
  if (selected.message.attachments?.length) {
    await archiveGraphEmailAttachments({
      caseId, graphMessageId: selected.message.id, archiveMessageId: selected.message.id,
      graphOwner: selected.mailbox.graphOwner, token: selected.mailbox.accessToken,
      attachments: selected.message.attachments,
    });
  }
}

/** Serialize explicit create/link decisions for this mailbox's immutable item.
 * A session lock survives the separate creation and evidence transactions.
 * Every nested DB operation MUST use this client, never acquire another one.
 * Try-lock keeps duplicate requests from occupying the pool while waiting.
 */
export async function withOutlookMessageLock<T>(mailboxEmail: string, immutableId: string, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await acquireOutlookCaseClient();
  const key = `outlook:${mailboxEmail.toLowerCase()}:${immutableId}`;
  let locked = false;
  let destroy = false;
  try {
    const result = await caseDatabaseOperation(() =>
      client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", [key]));
    locked = result.rows[0]?.locked === true;
    if (!locked) throw new OutlookError(409, "This email is being processed. Please try again shortly.");
    return await action(client);
  } catch (error) {
    // Destroy failed sessions: no aborted transaction or session lock may
    // return to the pool, even if a rollback/unlock could not reach PostgreSQL.
    destroy = !(error instanceof OutlookError && !locked);
    throw error;
  } finally {
    if (locked && !destroy) {
      try {
        const result = await client.query<{ unlocked: boolean }>("SELECT pg_advisory_unlock(hashtext($1)) AS unlocked", [key]);
        destroy = result.rows[0]?.unlocked !== true;
      } catch { destroy = true; }
      if (destroy) logger.warn({ dependency: "case_database", phase: "outlook_unlock" }, "Discarding Outlook lock connection");
    }
    client.release(destroy);
  }
}

const allowedPeople = new Set([
  "bbushey@tiniusolsen.com", "scamp@tiniusolsen.com", "jcosta@tiniusolsen.com",
  "mgabriel@tiniusolsen.com", "bjansen@tiniusolsen.com", "mkiser@tiniusolsen.com",
  "bmullen@tiniusolsen.com", "neale.apsey@tiniusolsen.co.uk", "paul.codd@tiniusolsen.co.uk",
  "customer", "waiting on customer", "unassigned",
]);

/** Ownership is limited to approved agents; customer responsibility is separate. */
export function reviewedOutlookOwner(owner: string | undefined, actor: AuthUser): string {
  const actorEmail = actor.email?.trim().toLowerCase();
  const fallback = actorEmail && allowedPeople.has(actorEmail) ? actorEmail : "unassigned";
  const person = owner === undefined ? fallback : owner.trim().toLowerCase();
  if (!allowedPeople.has(person) || person === "customer" || person === "waiting on customer") {
    throw new OutlookError(400, "Choose a supported case owner.");
  }
  return person === "unassigned" ? "Unassigned" : person;
}

export async function quickUpdateCase(caseId: string, input: CompanionCaseUpdate, actor: AuthUser) {
  const person = input.assignedTo.trim().toLowerCase();
  // Existing assignments can be retained even when they predate the pilot list.
  if (!allowedPeople.has(person) && input.assignedTo !== input.expectedAssignedTo) throw new OutlookError(400, "Choose a supported responsible person.");
  const due = input.nextActionBy;
  if (due && !Number.isFinite(Date.parse(due))) throw new OutlookError(400, "Choose a valid due date.");
  const pool = getD365CrmPool();
  if (!pool) throw new OutlookError(503, "Case database is unavailable.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<{ assigned_to: string; next_action_by: string; modified_at: string; status: string }>(
      "SELECT assigned_to, next_action_by, modified_at, status FROM crm.techdesk_case WHERE id=$1 FOR UPDATE", [caseId]);
    const row = result.rows[0];
    if (!row) throw new OutlookError(404, "Case not found.");
    if (row.status === "Closed") throw new OutlookError(409, "This case is closed. Reopen it in TechDesk before editing.");
    if ((row.assigned_to ?? "") !== input.expectedAssignedTo || (row.next_action_by ?? "") !== input.expectedNextActionBy || row.modified_at !== input.expectedModifiedAt) {
      throw new OutlookError(409, "The case changed since you opened it. Reload and review; your input has not been saved.");
    }
    const assigned = person === "customer" || person === "waiting on customer" ? "Customer"
      : person === "unassigned" ? "Unassigned" : allowedPeople.has(person) ? person : input.assignedTo;
    await client.query(`UPDATE crm.techdesk_case SET assigned_to=$2, next_action_by=$3,
      modified_at=to_char(NOW() AT TIME ZONE 'UTC','Mon DD, YYYY HH12:MI AM') WHERE id=$1`, [caseId, assigned, due]);
    await recordCaseActivity(caseId, client);
    await client.query(`INSERT INTO crm.techdesk_case_log(id,case_id,type,actor,timestamp,description)
      VALUES($1,$2,'note',$3,$4,$5)`, [
      randomUUID(), caseId, actor.email ?? actor.id, new Date().toISOString(),
      `Case updated from Outlook: next action ${assigned}; due ${due || "not set"}.${input.note?.trim() ? `\n${input.note.trim()}` : ""}`,
    ]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  return getCase(caseId);
}
