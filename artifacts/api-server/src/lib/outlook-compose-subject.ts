import type { AuthUser, OutlookComposeSubjectInput } from "@workspace/api-zod";
import { getPersonalMailboxConnection, verifyPersonalMailboxAccess } from "./personal-email-triage-store.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";
import { readGraphMailJson } from "./graph-mail-read.js";
import { GRAPH_BASE } from "./graph-client.js";
import { findOutlookSubjectCaseIds } from "./outlook-send-subject.js";
import { canonicalCaseSubject } from "./email-subject.js";
import { getCase } from "./case-store.js";
import { OutlookError } from "./outlook-companion.js";

export class ComposeSubjectError extends OutlookError {
  constructor(status: number, public code: string, message: string, public caseIds?: string[]) {
    super(status, message);
  }
}

/** Metadata-only assistance, not a send hook or a case/email mutation. */
export async function checkComposeSubject(user: AuthUser, input: OutlookComposeSubjectInput) {
  const connection = await getPersonalMailboxConnection(user.id);
  await verifyPersonalMailboxAccess(connection.accessToken);
  const mailbox = input.mailboxEmail.toLowerCase();
  if (mailbox !== connection.mailboxEmail.toLowerCase() && mailbox !== getSupportMailboxEmail()?.toLowerCase()) {
    throw new OutlookError(403, "This mailbox is not available to TechDesk.");
  }
  const owner = mailbox === connection.mailboxEmail.toLowerCase() ? "me" : `users/${encodeURIComponent(mailbox)}`;
  const headers = { Authorization: `Bearer ${connection.accessToken}`, Prefer: 'IdType="ImmutableId"' };
  let conversations = input.conversationId ? [input.conversationId] : [];
  if (input.inReplyTo) {
    const query = new URLSearchParams({
      "$filter": `internetMessageId eq '${input.inReplyTo.replaceAll("'", "''")}'`,
      "$select": "conversationId,isDraft", "$top": "50",
    });
    const page = await readGraphMailJson<{ value: { conversationId?: string; isDraft?: boolean }[]; "@odata.nextLink"?: string }>(
      `${GRAPH_BASE}/${owner}/messages?${query}`, { headers });
    if (!Array.isArray(page.value)) throw new OutlookError(503, "Microsoft did not return reply metadata.");
    const ids = new Set(page.value.filter(m => !m.isDraft && m.conversationId).map(m => m.conversationId!));
    if (ids.size > 5 || page["@odata.nextLink"]) {
      if (!input.caseId) {
        throw new ComposeSubjectError(503, "REPLY_LOOKUP_INCOMPLETE", "The original reply needs a fuller lookup. Nothing was applied; try again or open the original email.");
      }
      conversations = [];
    } else if (!ids.size && !input.caseId) {
      throw new ComposeSubjectError(409, "REPLY_NOT_VERIFIED", "The original email could not be verified. Choose an authorized case and use Apply Case Number; nothing was changed.");
    } else if (ids.size) {
      // A native draft can fork a conversation (for example after a subject
      // change). Verified original-message identity is authoritative, not the
      // draft's provisional conversation ID. Self-mail can also have two copies.
      conversations = [...ids];
    }
  }
  const linked = new Set<string>();
  let mailboxChecked = false;
  if (conversations.length) {
    try {
      for (const conversationId of conversations) {
        // Automatic assistance must not miss conflicting evidence on later pages.
        for (const id of await findOutlookSubjectCaseIds(user, { conversationId, mailboxEmail: mailbox, subject: input.subject }, true)) linked.add(id);
      }
      mailboxChecked = true;
    } catch (error) {
      // Manual case selection still works when Microsoft cannot strictly verify
      // the conversation (e.g. a draft-only thread or incomplete metadata), as
      // long as delegated access to this mailbox is confirmed below.
      if (!input.caseId || !(error instanceof OutlookError) || error.status !== 503) throw error;
      linked.clear();
    }
  }
  if (!mailboxChecked) {
    // Even an explicit case choice requires this agent's delegated mailbox
    // access. A draft is never saved/admitted merely to obtain its identity.
    await readGraphMailJson(`${GRAPH_BASE}/${owner}/messages?$select=id&$top=1`, { headers });
  }
  if (input.caseId && linked.size && !linked.has(input.caseId)) {
    throw new ComposeSubjectError(409, "CASE_SELECTION_CONFLICT", "Choose one of this reply's linked cases below. Nothing was applied.", [...linked]);
  }
  if (linked.size > 1 && !input.caseId) {
    throw new ComposeSubjectError(409, "CASE_CHOICE_REQUIRED", "This reply has more than one linked case. Choose the intended case below, then Apply Case Number.", [...linked]);
  }
  const caseId = input.caseId ?? [...linked][0] ?? null;
  if (caseId && !await getCase(caseId)) throw new OutlookError(404, "Case not found.");
  const subject = caseId ? canonicalCaseSubject(input.subject, caseId) : input.subject;
  // Never silently truncate an agent's subject to satisfy the native API limit.
  if (caseId && subject.length > 255) throw new OutlookError(400, "Shorten the Outlook subject, then apply the case number again. Nothing was changed.");
  return { caseId, subject };
}
