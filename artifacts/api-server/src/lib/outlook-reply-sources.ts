import type { AuthUser } from "@workspace/api-zod";
import { getD365CrmPool } from "./d365crm-db.js";
import { getCase } from "./case-store.js";
import { getPersonalMailboxConnection, PersonalMailboxError } from "./personal-email-triage-store.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";
import { OutlookError } from "./outlook-companion.js";

export type OutlookReplySourceMailboxKind = "support" | "personal" | "other_personal";

export interface OutlookCaseReplySource {
  messageId: string;
  mailboxEmail: string;
  mailboxKind: OutlookReplySourceMailboxKind;
  subject: string;
  from: string;
  timestamp: string;
  accessible: boolean;
  inaccessibleReason?: string;
}

interface AttachedEmailRow {
  graph_message_id: string;
  mailbox_email: string;
  attached_at: string;
  message_snapshot: Record<string, unknown> | string | null;
}

function parseSnapshot(raw: AttachedEmailRow["message_snapshot"]): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof raw === "object" ? raw : null;
}

/**
 * Lists the linked emails on an existing case so any authorized responding agent
 * (not just the case creator) can explicitly choose which email to reply to in
 * Outlook. Never reads another agent's personal mailbox or substitutes a new
 * message when the source email is inaccessible.
 */
export async function listOutlookCaseReplySources(
  user: AuthUser,
  caseId: string,
): Promise<{ caseId: string; sources: OutlookCaseReplySource[] }> {
  const existingCase = await getCase(caseId);
  if (!existingCase) {
    throw new OutlookError(404, "Case not found.");
  }

  let personalMailboxEmail: string | null = null;
  try {
    const conn = await getPersonalMailboxConnection(user.id);
    personalMailboxEmail = conn.mailboxEmail.trim().toLowerCase();
  } catch (err) {
    // When Microsoft personal mailbox access is disconnected, leave
    // personalMailboxEmail unset so personal-mailbox emails are clearly marked
    // inaccessible while shared support mailbox emails remain available.
    if (!(err instanceof PersonalMailboxError) && user.email) {
      personalMailboxEmail = user.email.trim().toLowerCase();
    }
  }

  const supportMailboxEmail = getSupportMailboxEmail()?.trim().toLowerCase() ?? null;
  const pool = getD365CrmPool();
  if (!pool) {
    return { caseId, sources: [] };
  }

  const result = await pool.query<AttachedEmailRow>(
    `SELECT graph_message_id, mailbox_email, attached_at, message_snapshot
     FROM crm.techdesk_case_email_attachments
     WHERE case_id = $1
     ORDER BY attached_at DESC`,
    [caseId],
  );

  const sources: OutlookCaseReplySource[] = result.rows.map(row => {
    const snapshot = parseSnapshot(row.message_snapshot);
    const mailbox = String(row.mailbox_email ?? "").trim().toLowerCase();
    const isSupport = Boolean(supportMailboxEmail && mailbox === supportMailboxEmail);
    const isOwnPersonal = Boolean(personalMailboxEmail && mailbox === personalMailboxEmail);
    const mailboxKind: OutlookReplySourceMailboxKind = isSupport
      ? "support"
      : isOwnPersonal
        ? "personal"
        : "other_personal";
    const accessible = isSupport || isOwnPersonal;

    const subject = typeof snapshot?.["subject"] === "string" && snapshot["subject"].trim()
      ? snapshot["subject"].trim()
      : "(no subject)";
    const from = typeof snapshot?.["from"] === "string" && snapshot["from"].trim()
      ? snapshot["from"].trim()
      : typeof snapshot?.["fromEmail"] === "string" && snapshot["fromEmail"].trim()
        ? snapshot["fromEmail"].trim()
        : "Unknown sender";
    const timestamp = typeof snapshot?.["timestamp"] === "string" && snapshot["timestamp"].trim()
      ? snapshot["timestamp"].trim()
      : String(row.attached_at ?? "");
    const messageId = typeof snapshot?.["sourceGraphMessageId"] === "string" && snapshot["sourceGraphMessageId"].trim()
      ? snapshot["sourceGraphMessageId"].trim()
      : String(row.graph_message_id);

    return {
      messageId,
      mailboxEmail: mailbox,
      mailboxKind,
      subject,
      from,
      timestamp,
      accessible,
      ...(!accessible
        ? {
            inaccessibleReason:
              "This email is in another agent's personal mailbox and cannot be opened as a native reply from your Outlook account. TechDesk will not substitute a new message.",
          }
        : {}),
    };
  });

  return { caseId, sources };
}
