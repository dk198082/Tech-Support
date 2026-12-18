import type { AuthUser, OutlookSendSubjectInput } from "@workspace/api-zod";
import { getPersonalMailboxConnection, verifyPersonalMailboxAccess } from "./personal-email-triage-store.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";
import { getEmailLinkAnchors } from "./email-attach-store.js";
import { emailLinkIdentities } from "./email-link-candidates.js";
import { readGraphMailJson } from "./graph-mail-read.js";
import { GRAPH_BASE } from "./graph-client.js";
import { getCase } from "./case-store.js";
import { OutlookError } from "./outlook-companion.js";
import { verifiedCaseSubject } from "./outlook-send-subject-text.js";

/** Read-only candidates, preserving ambiguity for the caller to resolve. */
export async function findOutlookSubjectCaseIds(user: AuthUser, input: OutlookSendSubjectInput, strict = false) {
  const connection = await getPersonalMailboxConnection(user.id);
  await verifyPersonalMailboxAccess(connection.accessToken);
  const mailbox = input.mailboxEmail.trim().toLowerCase();
  const personal = connection.mailboxEmail.toLowerCase();
  const support = getSupportMailboxEmail()?.toLowerCase();
  if (mailbox !== personal && mailbox !== support) throw new OutlookError(403, "This sending mailbox is not supported by TechDesk.");
  const owner = mailbox === personal ? "me" : `users/${encodeURIComponent(mailbox)}`;
  const query = new URLSearchParams({
    "$filter": `conversationId eq '${input.conversationId.replaceAll("'", "''")}'`,
    "$select": "id,conversationId,internetMessageId,internetMessageHeaders,isDraft",
    "$top": "50",
  });
  // Delegated Graph permission is checked even when a durable link is present;
  // never use app-only credentials to inspect an agent's compose context.
  const firstUrl = `${GRAPH_BASE}/${owner}/messages?${query}`;
  let nextUrl: string | undefined = firstUrl;
  const messages: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let incomplete = false;
  // Strict sends must inspect every bounded page, even after a match: a later
  // page may expose a second case. The interactive compose helper retains its
  // existing one-page behavior and explicit-choice workflow.
  for (let pages = 0; nextUrl && pages < (strict ? 10 : 1); pages++) {
    let url: URL;
    try { url = new URL(nextUrl); }
    catch { throw new OutlookError(503, "Microsoft returned an invalid conversation continuation."); }
    if (url.origin !== new URL(GRAPH_BASE).origin
      || url.pathname !== new URL(firstUrl).pathname || url.username || url.password || url.hash
      || seen.has(url.href)) {
      throw new OutlookError(503, "Microsoft returned an invalid conversation continuation.");
    }
    seen.add(url.href);
    const page = await readGraphMailJson<{ value: Record<string, unknown>[]; "@odata.nextLink"?: string }>(
      url.href,
      { headers: { Authorization: `Bearer ${connection.accessToken}`, Prefer: 'IdType="ImmutableId"' } },
    );
    if (!Array.isArray(page.value) || page.value.some(m => !m || typeof m !== "object")
      || (page["@odata.nextLink"] !== undefined && (typeof page["@odata.nextLink"] !== "string" || !page["@odata.nextLink"]))) {
      throw new OutlookError(503, "Microsoft did not return valid conversation metadata.");
    }
    if (strict && page.value.some(m => typeof m.id !== "string" || !m.id
      || m.conversationId !== input.conversationId || typeof m.isDraft !== "boolean"
      || (m.isDraft === false && (typeof m.internetMessageId !== "string" || !m.internetMessageId
        || (m.internetMessageHeaders !== undefined && (!Array.isArray(m.internetMessageHeaders)
          || m.internetMessageHeaders.some(h => !h || typeof h.name !== "string" || typeof h.value !== "string"))))))) {
      throw new OutlookError(503, "Microsoft did not verify this conversation's message identities.");
    }
    messages.push(...page.value);
    nextUrl = page["@odata.nextLink"];
    incomplete = !!nextUrl;
  }
  if (strict && (incomplete || !messages.some(m => m.isDraft === false))) {
    throw new OutlookError(503, "This conversation could not be fully verified. Open the original email and try again.");
  }
  const page = { value: strict ? messages.filter(m => m.isDraft === false) : messages };
  const smtpIds = page.value.flatMap(m => [
    ...(typeof m.internetMessageId === "string" ? [m.internetMessageId] : []),
    ...(Array.isArray(m.internetMessageHeaders) ? m.internetMessageHeaders.flatMap((h: { name?: string; value?: string }) =>
      /^(in-reply-to|references)$/i.test(h.name ?? "") ? h.value?.match(/<[^<>]+>/g) ?? [] : []) : []),
  ]);
  const anchors = await getEmailLinkAnchors(mailbox, smtpIds, [], {
    ...emailLinkIdentities(page.value), conversationIds: [input.conversationId],
  });
  const linked = new Set(anchors.filter(a => a.mailboxEmail.toLowerCase() === mailbox
    && a.snapshot?.conversationId === input.conversationId && a.snapshot.sharedDeliveryState !== "pending").map(a => a.caseId));
  // A personal copy can have a different conversation ID from the shared
  // mailbox. SMTP references supply the existing cross-mailbox identity seam.
  for (const message of page.value) {
    if (message.isDraft === true) continue;
    const refs = Array.isArray(message.internetMessageHeaders) ? message.internetMessageHeaders.flatMap((h: { name?: string; value?: string }) =>
      /^(in-reply-to|references)$/i.test(h.name ?? "") ? h.value?.match(/<[^<>]+>/g) ?? [] : []) : [];
    for (const anchor of anchors) {
      if (anchor.snapshot?.sharedDeliveryState === "pending") continue;
      const direct = anchor.mailboxEmail.toLowerCase() === mailbox
        && [anchor.graphMessageId, anchor.snapshot?.id, anchor.snapshot?.sourceGraphMessageId].includes(String(message.id));
      const smtp = anchor.snapshot?.smtpMessageId;
      if (direct || (smtp && (message.internetMessageId === smtp || refs.includes(smtp)))) linked.add(anchor.caseId);
    }
  }
  // Do not silently call a partially searched conversation unlinked.
  if (!linked.size && incomplete) throw new OutlookError(503, "This conversation needs a full case-link check. Open TechDesk before sending.");
  return [...linked];
}

/** Strict send checking never accepts an explicit override for ambiguity. */
export async function checkOutlookSubject(user: AuthUser, input: OutlookSendSubjectInput) {
  const linked = await findOutlookSubjectCaseIds(user, input, true);
  if (linked.length > 1) throw new OutlookError(409, "This conversation is linked to more than one case. Review its TechDesk case link before sending.");
  const linkedId = linked[0] ?? null;
  const storedCase = linkedId ? await getCase(linkedId) : null;
  if (linkedId && (!storedCase || !/^CASE-\d+$/i.test(storedCase.id))) {
    throw new OutlookError(409, "The conversation's linked case is unavailable. Review its case link before sending.");
  }
  const caseId = storedCase?.id ?? null;
  const subject = caseId ? verifiedCaseSubject(input.subject, caseId) : input.subject;
  if (caseId && subject.length > 255) throw new OutlookError(400, "Shorten the Outlook subject before sending. TechDesk will not truncate it.");
  return { caseId, subject };
}
