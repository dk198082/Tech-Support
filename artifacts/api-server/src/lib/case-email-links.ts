import type { EmailMessage } from "@workspace/api-zod";
import { getEmailLinkAnchors, getAttachRecords, type EmailLinkAnchor } from "./email-attach-store.js";
import { normalizeGraphMessage, type EmailMailboxAccess } from "./email-store.js";
import { getCase } from "./case-store.js";
import { saveCaseEmailEvidence } from "./case-email-evidence.js";
import { archiveGraphEmailAttachments } from "./case-email-attachment-store.js";
import { GRAPH_BASE } from "./graph-client.js";
import { subjectCaseIds } from "./email-subject.js";
import { logger } from "./logger.js";
import { readGraphMailJson } from "./graph-mail-read.js";
import { emailLinkIdentities } from "./email-link-candidates.js";

type GraphMessage = Record<string, unknown>;
const address = (value: string) => value.trim().toLowerCase();

function sender(message: GraphMessage): string {
  const from = (message["from"] ?? message["sender"]) as { emailAddress?: { address?: string } } | undefined;
  return from?.emailAddress?.address ?? "";
}

function references(message: GraphMessage): string[] {
  const headers = message["internetMessageHeaders"] as Array<{ name?: string; value?: string }> | undefined;
  return (headers ?? []).filter(header => /^(in-reply-to|references)$/i.test(header.name ?? ""))
    .flatMap(header => header.value?.match(/<[^<>\s]+>/g) ?? []);
}

function isParticipant(anchor: EmailLinkAnchor, from: string): boolean {
  const snapshot = anchor.snapshot;
  if (!snapshot || !from || snapshot.sharedDeliveryState === "pending") return false;
  return [snapshot.fromEmail ?? "", ...(snapshot.toRecipients ?? []).map(recipient => recipient.address),
    ...(snapshot.ccRecipients ?? []).map(recipient => recipient.address)].some(value => address(value) === address(from));
}

/** Ambiguous matches are deliberately left for the existing manual Attach action. */
export function matchCaseEmail(message: GraphMessage, mailboxEmail: string, anchors: EmailLinkAnchor[]): string | null {
  if (message["isDraft"] === true) return null;
  const id = String(message["id"] ?? "");
  const smtp = typeof message["internetMessageId"] === "string" ? message["internetMessageId"] : undefined;
  const refs = references(message);
  const conversation = message["conversationId"];
  const sameMailbox = (anchor: EmailLinkAnchor) => address(anchor.mailboxEmail) === address(mailboxEmail);
  const direct = new Set(anchors.filter(anchor => sameMailbox(anchor) && id
    && [anchor.graphMessageId, anchor.snapshot?.id, anchor.snapshot?.sourceGraphMessageId].includes(id)).map(anchor => anchor.caseId));
  if (direct.size) return direct.size === 1 ? [...direct][0]! : null;
  const strong = new Set(anchors.filter(anchor =>
    (typeof conversation === "string" && conversation && sameMailbox(anchor) && anchor.snapshot?.conversationId === conversation)
    || (anchor.snapshot?.smtpMessageId && (refs.includes(anchor.snapshot.smtpMessageId) || anchor.snapshot.smtpMessageId === smtp)))
    .filter(anchor => anchor.snapshot?.sharedDeliveryState !== "pending")
    .map(anchor => anchor.caseId));
  const tags = subjectCaseIds(String(message["subject"] ?? ""));
  if (strong.size > 1 || tags.length > 1) return null;
  if (strong.size === 1) {
    const caseId = [...strong][0]!;
    return tags.length && tags[0] !== caseId ? null : caseId;
  }
  if (tags.length !== 1) return null;
  // A subject alone isn't a case link. Require an admitted conversation party.
  return anchors.some(anchor => anchor.caseId === tags[0] && isParticipant(anchor, sender(message))) ? tags[0]! : null;
}

/** Resolve from Microsoft-owned metadata, then persist complete shared evidence. */
export async function linkMailboxCaseEmails(
  messages: GraphMessage[], mailbox: EmailMailboxAccess, actor: string,
): Promise<Map<string, string>> {
  if (!messages.length) return new Map();
  const smtpIds = [...new Set(messages.flatMap(message => [
    ...references(message), ...(typeof message["internetMessageId"] === "string" ? [message["internetMessageId"]] : []),
  ]))];
  const caseIds = [...new Set(messages.flatMap(message => subjectCaseIds(String(message["subject"] ?? ""))))];
  const anchors = await getEmailLinkAnchors(mailbox.mailboxEmail, smtpIds, caseIds, emailLinkIdentities(messages));
  const knownCases = new Map<string, ReturnType<typeof getCase>>();
  const caseExists = (caseId: string) => {
    if (!knownCases.has(caseId)) knownCases.set(caseId, getCase(caseId));
    return knownCases.get(caseId)!;
  };
  const linked = new Map<string, string>();
  for (const message of messages) {
    const caseId = matchCaseEmail(message, mailbox.mailboxEmail, anchors);
    const graphId = String(message["id"] ?? "");
    if (!caseId || !graphId || !await caseExists(caseId)) continue;
    const existing = anchors.find(anchor => anchor.caseId === caseId
      && address(anchor.mailboxEmail) === address(mailbox.mailboxEmail)
      && [anchor.graphMessageId, anchor.snapshot?.id, anchor.snapshot?.sourceGraphMessageId].includes(graphId));
    if (existing && existing.snapshot?.sharedDeliveryState !== "pending"
      && (!message["internetMessageId"] || existing.snapshot?.smtpMessageId)
      && (!message["conversationId"] || existing.snapshot?.conversationId)) {
      linked.set(graphId, caseId);
      continue;
    }
    const select = "id,subject,from,sender,toRecipients,ccRecipients,body,receivedDateTime,sentDateTime,isRead,isDraft,hasAttachments,conversationId,internetMessageId,internetMessageHeaders";
    const full = await readGraphMailJson<GraphMessage>(`${GRAPH_BASE}/${mailbox.graphOwner}/messages/${encodeURIComponent(graphId)}?$select=${select}&$expand=attachments($select=id,name,size,contentType)`, {
      headers: { Authorization: `Bearer ${mailbox.accessToken}`, Prefer: 'IdType="ImmutableId", outlook.body-content-type="html"' },
      signal: AbortSignal.timeout(30_000),
    });
    // Hydration can reveal identities absent from the list response, including
    // conflicting evidence. Resolve those too before admitting the message.
    const fullAnchors = await getEmailLinkAnchors(mailbox.mailboxEmail,
      [...references(full), ...(typeof full["internetMessageId"] === "string" ? [full["internetMessageId"]] : [])],
      subjectCaseIds(String(full["subject"] ?? "")), emailLinkIdentities([full]));
    if (full["isDraft"] === true || matchCaseEmail(full, mailbox.mailboxEmail, fullAnchors) !== caseId) continue;
    const normalized = normalizeGraphMessage(full, address(sender(full)) === address(mailbox.mailboxEmail) ? "outbound" : "inbound");
    const { __isoTime: _sortKey, ...snapshot } = normalized;
    const records = await getAttachRecords(caseId);
    const previous = (existing ? records.find(record => record.graphMessageId === existing.graphMessageId)?.snapshot : undefined) as (EmailMessage & { sharedCaseMessageId?: string }) | undefined;
    const evidenceId = existing?.graphMessageId ?? graphId;
    await saveCaseEmailEvidence({
      caseId, graphMessageId: evidenceId, mailboxEmail: mailbox.mailboxEmail, attachedBy: actor,
      attachedAt: new Date().toISOString(), snapshot: {
        ...snapshot, id: previous?.id ?? snapshot.id,
        attachments: snapshot.attachments?.map(attachment => ({ ...attachment, emailId: previous?.id ?? snapshot.id })),
        sourceGraphMessageId: String(full["id"] ?? graphId),
        ...(previous?.sharedCaseMessageId ? { sharedCaseMessageId: previous.sharedCaseMessageId, sharedDeliveryState: "accepted" } : {}),
      } as EmailMessage,
    });
    if (snapshot.attachments?.length) {
      try {
        await archiveGraphEmailAttachments({
          caseId, graphMessageId: String(full["id"] ?? graphId), archiveMessageId: evidenceId,
          graphOwner: mailbox.graphOwner, token: mailbox.accessToken, attachments: snapshot.attachments,
        });
      } catch (err) {
        logger.warn({ err, caseId }, "Case reply saved; attachment archival awaits recovery");
      }
    }
    linked.set(graphId, caseId);
    anchors.push({
      caseId, mailboxEmail: mailbox.mailboxEmail, graphMessageId: evidenceId,
      snapshot: snapshot as EmailLinkAnchor["snapshot"],
    });
  }
  return linked;
}
