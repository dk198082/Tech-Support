import { randomUUID } from "node:crypto";
import type { EmailMessage } from "@workspace/api-zod";
import { getD365CrmPool } from "./d365crm-db.js";
import { getAttachRecords, upsertAttachment } from "./email-attach-store.js";
import { archiveGraphEmailAttachments, persistEmailAttachmentBytes } from "./case-email-attachment-store.js";
import { getEmailProvider, type EmailProvider, type EmailMailboxAccess, type SendEmailInput } from "./email-store.js";
import { getGraphToken } from "./graph-client.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";
import { logger } from "./logger.js";
import { getCase, recordCaseActivity } from "./case-store.js";
import { saveCaseEmailEvidence } from "./case-email-evidence.js";
import { canonicalCaseSubject } from "./email-subject.js";
import { sanitizeEmailHtml, emailHtmlText } from "./email-workspace-model.js";
import type { WorkspaceAttachment } from "./email-workspace-attachments.js";

export type SharedEmailSnapshot = EmailMessage & {
  sentAt?: string;
  sharedCaseMessageId?: string;
  sourceGraphMessageId?: string;
  smtpMessageId?: string;
  conversationId?: string;
  sharedDeliveryState?: "pending" | "accepted";
};

/** Only admitted case evidence is shared, never unrestricted personal mailboxes. */
export async function refreshSharedCaseEmails(caseId: string, actor: string, personal?: EmailMailboxAccess) {
  const provider = getEmailProvider();
  if (provider.source !== "graph") return provider.listMessages(caseId);
  if (!await getCase(caseId)) return [];
  const contexts: EmailMailboxAccess[] = personal ? [personal] : [];
  const sharedEmail = getSupportMailboxEmail();
  let token: string | null = null;
  try { token = await getGraphToken(); } catch (err) {
    logger.warn({ err, caseId }, "Shared mailbox refresh unavailable; retained case history remains readable");
  }
  if (sharedEmail && token && sharedEmail.toLowerCase() !== personal?.mailboxEmail.toLowerCase()) {
    contexts.push({ accessToken: token, graphOwner: `users/${encodeURIComponent(sharedEmail)}`, mailboxEmail: sharedEmail });
  }
  const existing = await getAttachRecords(caseId);
  for (const context of contexts) {
    const messages = await provider.listMessages(caseId, context.mailboxEmail, context);
    for (const message of messages as SharedEmailSnapshot[]) {
      const saved = existing.find(record => record.graphMessageId === message.id || record.snapshot?.id === message.id ||
        (message.smtpMessageId && (record.snapshot as SharedEmailSnapshot | undefined)?.smtpMessageId === message.smtpMessageId
          && record.snapshot?.fromEmail.toLowerCase() === message.fromEmail.toLowerCase() && record.snapshot?.subject === message.subject));
      if (saved?.snapshot && (saved.snapshot as SharedEmailSnapshot).sharedDeliveryState !== "pending") {
        const richerBody = message.sharedCaseMessageId && message.fromEmail.toLowerCase() === saved.snapshot.fromEmail.toLowerCase()
          && !/<(?:html|body|div|p|br|span|table|blockquote)(?=[\s/>])/i.test(saved.snapshot.body)
          && /<(?:html|body|div|p|br|span|table|blockquote)(?=[\s/>])/i.test(message.body);
        if ((message.smtpMessageId && !(saved.snapshot as SharedEmailSnapshot).smtpMessageId) ||
            (message.sourceGraphMessageId && !(saved.snapshot as SharedEmailSnapshot).sourceGraphMessageId) ||
            (message.conversationId && !(saved.snapshot as SharedEmailSnapshot).conversationId) || richerBody) {
          saved.snapshot = { ...saved.snapshot, smtpMessageId: message.smtpMessageId, sourceGraphMessageId: message.sourceGraphMessageId,
            conversationId: message.conversationId,
            ...(richerBody ? { body: message.body } : {}),
          } as SharedEmailSnapshot;
          await upsertAttachment({ ...saved });
        }
        continue;
      }
      const graphId = message.sourceGraphMessageId ?? message.id;
      const snapshot: SharedEmailSnapshot = { ...message, sharedDeliveryState: "accepted" };
      // A previously prepared send keeps its stable case-owned identity.
      const record = await saveCaseEmailEvidence({
        caseId, graphMessageId: saved?.graphMessageId ?? message.id,
        mailboxEmail: context.mailboxEmail, attachedBy: actor,
        attachedAt: new Date().toISOString(), snapshot,
      });
      if (!saved) existing.push(record);
      if (message.attachments?.length) {
        await archiveGraphEmailAttachments({
          caseId, graphMessageId: graphId, archiveMessageId: record.graphMessageId, graphOwner: context.graphOwner,
          token: context.accessToken, attachments: message.attachments,
        });
      }
    }
  }
  return [];
}

/** Prepare durable evidence/files before dispatch, then publish after Microsoft accepts. */
export async function sendWithSharedCaseHistory(caseId: string, input: SendEmailInput, actor: string, provider: EmailProvider = getEmailProvider()) {
  if (input.bodyHtml !== undefined) {
    const html = sanitizeEmailHtml(input.bodyHtml);
    input = { ...input, bodyHtml: html, body: emailHtmlText(html) };
  }
  if (provider.source === "graph" && !getD365CrmPool()) {
    throw new Error("Shared case history storage is unavailable. Email was not sent.");
  }
  if (provider.source === "graph" && !await getCase(caseId)) throw new Error("Case does not exist. Email was not sent.");
  const id = `case-mail-${randomUUID()}`;
  const mailboxEmail = input.mailboxAccess?.mailboxEmail ?? input.senderEmail;
  if (!mailboxEmail) throw new Error("Sender mailbox is unavailable");
  const recipients = (value?: string) => value?.split(/[;,]/).map(address => ({ address: address.trim() })).filter(r => r.address);
  let snapshot: SharedEmailSnapshot = {
    id, sharedCaseMessageId: id, sharedDeliveryState: "pending",
    from: mailboxEmail, fromEmail: mailboxEmail, direction: "outbound",
    subject: canonicalCaseSubject(input.subject, caseId),
    body: input.bodyHtml ?? input.body, timestamp: new Date().toISOString(), isRead: true,
    toRecipients: recipients(input.toEmail), ccRecipients: recipients(input.cc),
  };
  const save = () => upsertAttachment({ caseId, graphMessageId: id, mailboxEmail, attachedBy: actor, attachedAt: new Date().toISOString(), snapshot });
  await save();
  const beforeSend: NonNullable<SendEmailInput["beforeSend"]> = async files => {
    const attachments = [];
    for (const file of files) {
      const attachmentId = randomUUID();
      const bytes = Buffer.from(file.contentBytes, "base64");
      await persistEmailAttachmentBytes({
        caseId, graphMessageId: id, attachmentId, name: file.name,
        contentType: file.contentType ?? "application/octet-stream", sizeBytes: bytes.length,
      }, bytes);
      attachments.push({ id: attachmentId, name: file.name, contentType: file.contentType, sizeBytes: bytes.length, source: "email" as const, emailId: id });
    }
    snapshot = { ...snapshot, hasAttachment: !!attachments.length, attachments };
    await save();
  };
  let transferredFiles: WorkspaceAttachment[] = [];
  const sent = await provider.sendMessage(caseId, {
    ...input, subject: snapshot.subject, caseMessageId: id, beforeSend,
    onDraftPrepared: async identity => { snapshot = { ...snapshot, ...identity }; await save(); },
    onWorkspaceAttachmentsPrepared: async files => {
      transferredFiles = files;
      // Only destination metadata belongs in pending evidence; source bytes and
      // working-draft IDs must never be admitted as sent case correspondence.
      snapshot = { ...snapshot, hasAttachment: true, attachments: [...(snapshot.attachments ?? []),
        ...files.map(file => ({ id: file.id, name: file.name, sizeBytes: file.sizeBytes, contentType: file.contentType,
          source: "email" as const, emailId: id }))] };
      await save();
    },
  });
  snapshot = {
    ...snapshot, timestamp: new Date().toISOString(), sharedDeliveryState: "accepted",
    ...Object.fromEntries(["smtpMessageId", "conversationId", "sourceGraphMessageId"].flatMap(key => {
      const value = (sent as SharedEmailSnapshot)[key as keyof SharedEmailSnapshot];
      return typeof value === "string" ? [[key, value]] : [];
    })),
  };
  let caseHistorySaved = true;
  try { await save(); } catch (err) {
    // Microsoft already accepted delivery: NEVER turn this into a retryable send error.
    caseHistorySaved = false;
    logger.error({ err, caseId, messageId: id }, "Email accepted; shared history awaits recovery from Sent Items");
  }
  if (transferredFiles.length && snapshot.sourceGraphMessageId) {
    try {
      const token = input.mailboxAccess?.accessToken ?? await getGraphToken();
      if (!token) throw new Error("Sent attachment archival requires the sending mailbox connection");
      await archiveGraphEmailAttachments({
        caseId, graphMessageId: snapshot.sourceGraphMessageId, archiveMessageId: id,
        graphOwner: input.mailboxAccess?.graphOwner ?? `users/${encodeURIComponent(mailboxEmail)}`,
        token, attachments: transferredFiles, streamFiles: true, throwOnFailure: true,
      });
    } catch (err) {
      // Delivery has already been accepted. Only archival is retryable.
      caseHistorySaved = false;
      logger.warn({ err, caseId, messageId: id }, "Email accepted; streamed attachment archival awaits recovery");
    }
  }
  try { await recordCaseActivity(caseId); } catch (err) {
    logger.error({ err, caseId }, "Email accepted; could not reset pending-resolution inactivity timer");
  }
  return { ...sent, ...snapshot, caseHistorySaved };
}
