import { Router, type IRouter, type Response } from "express";
import {
  SendEmailMessageBody,
  SendEmailMessageResponse,
  MarkEmailMessagesReadResponse,
} from "@workspace/api-zod";
import type { AuthUser, EmailMessage } from "@workspace/api-zod";
import { getEmailProvider, type EmailMailboxAccess, type SendEmailInput } from "../lib/email-store";
import { getKbProvider } from "../lib/kb-store";
import {
  browseInbox,
  upsertAttachment,
  getAttachedEmails,
  getAttachRecords,
  findAttachRecordByMessageId,
  fetchMessageSnapshot,
} from "../lib/email-attach-store";
import { parseEmailTimestamp } from "../lib/email-utils.js";
import { getGraphToken, GRAPH_BASE } from "../lib/graph-client.js";
import {
  getPersonalMailboxConnection,
  verifyPersonalMailboxAccess,
  PersonalMailboxError,
} from "../lib/personal-email-triage-store.js";
import { canRenderAttachmentInline } from "../lib/attachment-content.js";
import {
  archiveGraphEmailAttachments,
  fetchArchivedEmailAttachment,
  getEmailAttachmentRecord,
  persistEmailAttachmentBytes,
  recordEmailAttachmentFailure,
  isServerOwnedEmailMailbox,
} from "../lib/case-email-attachment-store.js";
import { getSupportMailboxEmail } from "../lib/support-mailbox.js";
import { refreshSharedCaseEmails, sendWithSharedCaseHistory } from "../lib/case-email-history.js";
import { assignOwnerAfterCustomerReply, recordCaseActivity } from "../lib/case-store.js";
import { emailHtmlText, EmailWorkspaceError } from "../lib/email-workspace-model.js";
import { withWorkspaceDraftDelivery } from "../lib/email-workspace-service.js";
import { prepareSignatureImages } from "../lib/signature-images.js";

/**
 * Email endpoints — backed by the EmailProvider seam.
 * Default: in-memory mock data.
 * Live: Microsoft Graph (Outlook) when GRAPH_* credentials are set.
 */
const router: IRouter = Router();

const isServerOwnedSharedMailbox = isServerOwnedEmailMailbox;

async function getPersonalMailboxAccess(req: {
  isAuthenticated(): boolean;
  user?: Express.User;
}): Promise<EmailMailboxAccess> {
  const agentId = req.isAuthenticated() && (req.user as AuthUser | undefined)?.id;
  if (!agentId) throw new PersonalMailboxError("Unauthorized", "not_connected");
  const personal = await getPersonalMailboxConnection(agentId);
  await verifyPersonalMailboxAccess(personal.accessToken);
  return {
    accessToken: personal.accessToken,
    graphOwner: "me",
    mailboxEmail: personal.mailboxEmail,
  };
}

async function getCaseMailboxAccess(req: {
  isAuthenticated(): boolean;
  user?: Express.User;
}): Promise<EmailMailboxAccess | undefined> {
  return getEmailProvider().source === "graph"
    ? getPersonalMailboxAccess(req)
    : undefined;
}

function graphAttachmentUrl(graphOwner: string, messageId: string, attachmentId: string): string {
  return `${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(
    messageId,
  )}/attachments/${encodeURIComponent(attachmentId)}`;
}

type GraphAttachmentMetadata = {
  id?: string;
  name?: string;
  size?: number;
  contentType?: string;
  contentBytes?: string;
};

async function fetchGraphAttachment(
  token: string,
  graphOwner: string,
  messageId: string,
  attachmentId: string,
): Promise<{ url: string; response: globalThis.Response }> {
  const url = graphAttachmentUrl(graphOwner, messageId, attachmentId);
  return {
    url,
    response: await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  };
}

async function findMovedMessageAttachment(
  token: string,
  graphOwner: string,
  message: {
    subject: string;
    fromEmail: string;
    timestamp: string;
    attachments?: Array<{ id: string; name: string; sizeBytes?: number; contentType?: string }>;
  },
  staleAttachmentId: string,
): Promise<{ messageId: string; attachmentId: string } | null> {
  const staleAttachment = message.attachments?.find(item => item.id === staleAttachmentId);
  if (!staleAttachment?.name || !message.subject) return null;

  const search = encodeURIComponent(`"${message.subject.replace(/"/g, '\\"')}"`);
  const select = "id,subject,from,sender,receivedDateTime,sentDateTime,hasAttachments";
  const response = await fetch(
    `${GRAPH_BASE}/${graphOwner}/messages?$search=${search}&$top=25&$select=${select}`,
    { headers: { Authorization: `Bearer ${token}`, ConsistencyLevel: "eventual" } },
  );
  if (!response.ok) return null;

  const payload = await response.json() as { value?: Array<Record<string, unknown>> };
  const snapshotTime = Date.parse(message.timestamp);
  const candidates = (payload.value ?? []).flatMap(candidate => {
    const sender = (candidate["sender"] as Record<string, unknown> | undefined)?.["emailAddress"] as Record<string, unknown> | undefined;
    const from = (candidate["from"] as Record<string, unknown> | undefined)?.["emailAddress"] as Record<string, unknown> | undefined;
    const address = String(sender?.["address"] ?? from?.["address"] ?? "").trim().toLowerCase();
    if (String(candidate["subject"] ?? "") !== message.subject) return [];
    if (message.fromEmail && address !== message.fromEmail.trim().toLowerCase()) return [];
    const candidateMessageId = typeof candidate["id"] === "string" ? candidate["id"] : "";
    const candidateTime = Date.parse(String(candidate["receivedDateTime"] ?? candidate["sentDateTime"] ?? ""));
    if (!candidateMessageId) return [];
    return [{
      messageId: candidateMessageId,
      distance: Number.isFinite(snapshotTime) && Number.isFinite(candidateTime)
        ? Math.abs(candidateTime - snapshotTime)
        : Number.MAX_SAFE_INTEGER,
    }];
  });

  candidates.sort((a, b) => a.distance - b.distance);
  for (const candidate of candidates) {
    // A close timestamp match prevents a same-subject thread elsewhere in the
    // mailbox from being treated as the moved source message.
    if (candidate.distance > 5 * 60 * 1000) continue;
    const attachmentsResponse = await fetch(
      `${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(candidate.messageId)}/attachments?$select=id,name,size,contentType`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!attachmentsResponse.ok) continue;
    const attachmentsPayload = await attachmentsResponse.json() as { value?: GraphAttachmentMetadata[] };
    const matchingAttachment = attachmentsPayload.value?.find(attachment =>
      attachment.name === staleAttachment.name
      && (staleAttachment.sizeBytes === undefined || attachment.size === staleAttachment.sizeBytes)
      && (!staleAttachment.contentType || attachment.contentType === staleAttachment.contentType),
    );
    if (matchingAttachment?.id) {
      return { messageId: candidate.messageId, attachmentId: matchingAttachment.id };
    }
  }
  return null;
}

/** Serve admitted case files before requiring access to their original mailbox. */
async function serveStoredCaseAttachment(
  res: Response,
  caseId: string,
  authorizedMessageIds: string[],
  attachmentId: string,
): Promise<boolean> {
  const stored = await getEmailAttachmentRecord(caseId, authorizedMessageIds, attachmentId);
  if (stored?.availability === "available") {
    const archived = await fetchArchivedEmailAttachment(stored);
    if (archived) {
      const content = Buffer.from(await archived.arrayBuffer());
      const safeName = stored.name.replace(/[^\w.\- ()]/g, "_");
      res.setHeader("Content-Type", stored.contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Disposition", `${canRenderAttachmentInline(stored.contentType) ? "inline" : "attachment"}; filename="${safeName}"`);
      res.send(content);
      return true;
    }
  }
  if (stored?.availability === "unavailable") {
    res.status(410).json({ error: "This legacy attachment is no longer available in Microsoft 365" });
    return true;
  }
  return false;
}

async function proxyCaseAttachment(
  res: Response,
  token: string | null,
  graphOwner: string,
  messageId: string,
  attachmentId: string,
  message: {
    subject: string;
    fromEmail: string;
    timestamp: string;
    attachments?: Array<{ id: string; name: string; sizeBytes?: number; contentType?: string }>;
  },
  caseId: string,
  authorizedMessageIds: string[],
): Promise<void> {
  const knownAttachment = message.attachments?.find(item => item.id === attachmentId);
  if (!token) {
    res.status(503).json({ error: "This attachment is awaiting recovery from Microsoft 365" });
    return;
  }

  let { url: attachmentUrl, response: metadataResponse } = await fetchGraphAttachment(
    token,
    graphOwner,
    messageId,
    attachmentId,
  );
  if (metadataResponse.status === 404) {
    const moved = await findMovedMessageAttachment(token, graphOwner, message, attachmentId);
    if (moved) {
      ({ url: attachmentUrl, response: metadataResponse } = await fetchGraphAttachment(
        token,
        graphOwner,
        moved.messageId,
        moved.attachmentId,
      ));
    }
  }
  if (!metadataResponse.ok) {
    if (knownAttachment) {
      await recordEmailAttachmentFailure({
        caseId,
        graphMessageId: authorizedMessageIds[0] ?? messageId,
        attachmentId,
        name: knownAttachment.name,
        ...(knownAttachment.sizeBytes !== undefined ? { sizeBytes: knownAttachment.sizeBytes } : {}),
        contentType: knownAttachment.contentType ?? "application/octet-stream",
      }, `Microsoft returned ${metadataResponse.status}`, metadataResponse.status === 404);
    }
    res.status(metadataResponse.status === 404 ? 404 : 503).json({ error: "Attachment not found" });
    return;
  }

  const metadata = (await metadataResponse.json()) as {
    name?: string;
    contentType?: string;
    contentBytes?: string;
  };
  let content: Buffer;
  let contentType = metadata.contentType ?? "application/octet-stream";

  if (metadata.contentBytes) {
    content = Buffer.from(metadata.contentBytes, "base64");
  } else {
    const valueResponse = await fetch(`${attachmentUrl}/$value`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!valueResponse.ok) {
      res.status(503).json({ error: "Attachment content unavailable" });
      return;
    }
    content = Buffer.from(await valueResponse.arrayBuffer());
    contentType = valueResponse.headers.get("content-type") ?? contentType;
  }

  const durableMessageId = authorizedMessageIds[0] ?? messageId;
  try {
    await persistEmailAttachmentBytes({
      caseId,
      graphMessageId: durableMessageId,
      attachmentId,
      name: metadata.name ?? knownAttachment?.name ?? "attachment",
      sizeBytes: content.length,
      contentType,
    }, content);
  } catch (error) {
    await recordEmailAttachmentFailure({
      caseId,
      graphMessageId: durableMessageId,
      attachmentId,
      name: metadata.name ?? knownAttachment?.name ?? "attachment",
      sizeBytes: content.length,
      contentType,
    }, error);
  }

  const safeName = (metadata.name ?? "attachment").replace(/[^\w.\- ()]/g, "_");
  res.setHeader("Content-Type", contentType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Disposition",
    `${canRenderAttachmentInline(contentType) ? "inline" : "attachment"}; filename="${safeName}"`,
  );
  res.send(content);
}

// ---------------------------------------------------------------------------
// GET /email/browse — browse personal or shared mailbox inbox
// Must be registered BEFORE /email/:caseId so Express does not treat
// "browse" as a caseId.
// ---------------------------------------------------------------------------

router.get("/email/browse", async (req, res) => {
  const mailbox = (req.query["mailbox"] as string | undefined) ?? "personal";
  const query   = (req.query["q"]       as string | undefined) ?? "";
  if (mailbox !== "personal" && mailbox !== "shared") {
    return void res.status(400).json({ error: "mailbox must be personal or shared" });
  }

  const userEmail    = (req.user as AuthUser | undefined)?.email ?? undefined;
  const sharedMailbox = getSupportMailboxEmail();
  let mailboxEmail = userEmail ?? "demo@localhost";

  try {
    const appToken = await getGraphToken();
    const graphActive = getEmailProvider().source === "graph" || Boolean(appToken);
    let accessToken: string | undefined;
    let graphOwner: string | undefined;
    if (mailbox === "shared") {
      if (!sharedMailbox) return void res.json([]);
      if (graphActive && !appToken) return void res.status(503).json({ error: "Shared mailbox is unavailable" });
      mailboxEmail = sharedMailbox;
      accessToken = appToken ?? undefined;
    } else if (graphActive) {
      const agentId = req.isAuthenticated() && (req.user as AuthUser | undefined)?.id;
      if (!agentId) return void res.status(401).json({ error: "Unauthorized" });
      const personal = await getPersonalMailboxConnection(agentId);
      await verifyPersonalMailboxAccess(personal.accessToken);
      mailboxEmail = personal.mailboxEmail;
      accessToken = personal.accessToken;
      graphOwner = "me";
    }
    const messages = await browseInbox({
      mailboxEmail,
      query: query || undefined,
      ...(accessToken ? { accessToken } : {}),
      ...(graphOwner ? { graphOwner } : {}),
    });
    res.json(messages);
  } catch (err) {
    if (err instanceof PersonalMailboxError) {
      const status = err.code === "not_connected" ? 409 : err.code === "mail_permission_required" ? 403 : 503;
      return void res.status(status).json({ error: err.message, code: err.code });
    }
    req.log.warn({ err, mailboxEmail }, "Failed to browse inbox");
    res.status(503).json({ error: err instanceof Error ? err.message : "Email service unavailable" });
  }
});

// ---------------------------------------------------------------------------
// POST /email/:caseId/attach — attach an inbox email to a case
// ---------------------------------------------------------------------------

router.post("/email/:caseId/attach", async (req, res) => {
  const { caseId } = req.params;
  const body = req.body as Record<string, unknown>;
  const graphMessageId = typeof body["graphMessageId"] === "string" ? body["graphMessageId"] : "";
  const rawMailbox     = typeof body["mailbox"]        === "string" ? body["mailbox"]        : "";

  if (!graphMessageId) {
    res.status(400).json({ error: "graphMessageId is required" });
    return;
  }

  // Validate mailbox against the strict enum — reject unknown values rather than
  // silently coercing them to personal, which could mask future selector bugs.
  const MAILBOX_VALUES = ["personal", "shared"] as const;
  type MailboxSelector = typeof MAILBOX_VALUES[number];
  if (!MAILBOX_VALUES.includes(rawMailbox as MailboxSelector)) {
    res.status(400).json({ error: `mailbox must be one of: ${MAILBOX_VALUES.join(", ")}` });
    return;
  }
  const mailboxSelector = rawMailbox as MailboxSelector;

  // Resolve the actual mailbox address server-side — never trust a client-supplied email.
  const userEmail    = (req.user as AuthUser | undefined)?.email ?? undefined;
  const sharedEmail  = getSupportMailboxEmail();

  const attachedBy = userEmail ?? "agent";
  const attachedAt = new Date().toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });

  try {
    const appToken = await getGraphToken();
    const graphActive = getEmailProvider().source === "graph" || Boolean(appToken);
    let mailboxEmail = userEmail ?? "demo@localhost";
    let accessToken: string | undefined;
    let graphOwner: string | undefined;
    if (mailboxSelector === "shared") {
      if (!sharedEmail) {
        return void res.status(400).json({ error: "Shared mailbox is not configured" });
      }
      if (graphActive && !appToken) return void res.status(503).json({ error: "Shared mailbox is unavailable" });
      mailboxEmail = sharedEmail;
      accessToken = appToken ?? undefined;
    } else if (graphActive) {
      const agentId = req.isAuthenticated() && (req.user as AuthUser | undefined)?.id;
      if (!agentId) return void res.status(401).json({ error: "Unauthorized" });
      const personal = await getPersonalMailboxConnection(agentId);
      await verifyPersonalMailboxAccess(personal.accessToken);
      mailboxEmail = personal.mailboxEmail;
      accessToken = personal.accessToken;
      graphOwner = "me";
    }
    const snapshot = await fetchMessageSnapshot({
      messageId: graphMessageId,
      mailboxEmail,
      ...(accessToken ? { accessToken } : {}),
      ...(graphOwner ? { graphOwner } : {}),
    });
    if (!snapshot) {
      return void res.status(404).json({ error: "Email could not be loaded from the selected mailbox" });
    }
    const alreadyAttached = findAttachRecordByMessageId(await getAttachRecords(caseId), graphMessageId);
    if (!alreadyAttached && snapshot.direction === "inbound" && snapshot.fromEmail.trim()) {
      try {
        await assignOwnerAfterCustomerReply(caseId, snapshot.fromEmail);
      } catch (err) {
        req.log.warn({ err, caseId }, "Customer reply assignment update failed while attaching email");
      }
    }
    const record = await upsertAttachment({ caseId, graphMessageId, mailboxEmail, attachedBy, attachedAt, snapshot });
    if (!alreadyAttached) await recordCaseActivity(caseId);
    if (accessToken && snapshot.attachments?.length) {
      await archiveGraphEmailAttachments({
        caseId,
        graphMessageId,
        graphOwner: graphOwner ?? `users/${encodeURIComponent(mailboxEmail)}`,
        token: accessToken,
        attachments: snapshot.attachments,
        throwOnFailure: true,
      });
    }
    req.log.info({ caseId, graphMessageId, mailboxSelector, mailboxEmail }, "Email attached to case");
    res.json({ ok: true, id: record.id });
  } catch (err) {
    if (err instanceof PersonalMailboxError) {
      const status = err.code === "not_connected" ? 409 : err.code === "mail_permission_required" ? 403 : 503;
      return void res.status(status).json({ error: err.message, code: err.code });
    }
    req.log.warn({ err, caseId, graphMessageId }, "Failed to attach email");
    res.status(503).json({ error: err instanceof Error ? err.message : "Attach service unavailable" });
  }
});

// ---------------------------------------------------------------------------
// GET /email/:caseId — list messages (tagged via subject + manually attached)
// ---------------------------------------------------------------------------

router.get("/email/:caseId", async (req, res) => {
  const { caseId } = req.params;
  try {
    const userEmail = (req.user as AuthUser | undefined)?.email ?? undefined;
    let mailboxAccess: EmailMailboxAccess | undefined;
    try { mailboxAccess = await getCaseMailboxAccess(req); } catch (err) {
      if (!(err instanceof PersonalMailboxError)) throw err;
    }
    const taggedMessages = await refreshSharedCaseEmails(caseId, (req.user as AuthUser | undefined)?.id ?? "case-reader", mailboxAccess);
    const attachedMessages = await getAttachedEmails(caseId);

    // Tag the convention-based messages and deduplicate against attached ones
    const attachedIds = new Set(attachedMessages.map(m => m.id));
    const tagged = taggedMessages
      .filter(m => !attachedIds.has(m.id))
      .map(m => ({ ...m, source: "tagged" as const }));
    // Merge and sort chronologically by parsed timestamp (oldest → newest).
    // tagged messages arrive pre-sorted by Graph ISO time; attached messages
    // come in DB row order. A final sort across both sources ensures the
    // cockpit always selects the true latest email regardless of source.
    // parseEmailTimestamp handles relative prefixes like "Today" / "Yesterday".
    const all = [...tagged, ...attachedMessages];
    all.sort((a, b) => parseEmailTimestamp(a.timestamp) - parseEmailTimestamp(b.timestamp));

    // Return directly — no Zod strip needed since source is now in the schema
    res.json(all);
  } catch (err) {
    if (err instanceof PersonalMailboxError) {
      const status = err.code === "not_connected" ? 409 : err.code === "mail_permission_required" ? 403 : 503;
      return void res.status(status).json({ error: err.message, code: err.code });
    }
    req.log.warn({ err, caseId }, "Failed to list email messages");
    res.status(503).json({ error: err instanceof Error ? err.message : "Email service unavailable" });
  }
});

// ---------------------------------------------------------------------------
// GET /email/:caseId/messages/:messageId/body — case-scoped lazy body lookup
// ---------------------------------------------------------------------------

router.get("/email/:caseId/messages/:messageId/body", async (req, res) => {
  const { caseId, messageId } = req.params;
  if (!messageId) return void res.status(400).json({ error: "messageId is required" });
  let savedBody: string | undefined;
  try {
    const userEmail = (req.user as AuthUser | undefined)?.email ?? undefined;
    const attachRecords = await getAttachRecords(caseId);
    const attached = findAttachRecordByMessageId(attachRecords, messageId);
    // A persisted attachment snapshot is already case-authorized and is
    // durable even when Outlook has subsequently moved the source message.
    savedBody = attached?.snapshot?.body;
    if (savedBody !== undefined && ((attached?.snapshot as { sharedCaseMessageId?: string } | undefined)?.sharedCaseMessageId ||
      /<(?:html|body|div|p|br|span|table|blockquote|font|ul|ol|b|i|a)(?=[\s/>])/i.test(savedBody))) {
      return void res.json({ body: savedBody });
    }
    let mailboxAccess = attached ? undefined : await getPersonalMailboxAccess(req);
    if (attached && !isServerOwnedSharedMailbox(attached.mailboxEmail)) {
      try {
        const own = await getPersonalMailboxAccess(req);
        if (own.mailboxEmail.toLowerCase() === attached.mailboxEmail.toLowerCase()) mailboxAccess = own;
      } catch (err) { if (!(err instanceof PersonalMailboxError)) throw err; }
      if (!mailboxAccess) {
        if (savedBody !== undefined) return void res.json({ body: savedBody });
        return void res.status(403).json({ error: "This email has not yet been archived by its mailbox owner" });
      }
    }
    const taggedMessages = attached
      ? []
      : await getEmailProvider().listMessages(caseId, mailboxAccess?.mailboxEmail ?? userEmail, mailboxAccess);
    const tagged = taggedMessages.find(message => message.id === messageId);
    if (!attached && !tagged) {
      return void res.status(404).json({ error: "Email is not available on this case" });
    }
    const token = mailboxAccess?.accessToken ?? await getGraphToken();
    // The mock provider has no Graph source. Its in-memory messages are safe
    // to return after the membership check above.
    if (!token && tagged) return void res.json({ body: tagged.body });
    const mailboxEmail = attached?.mailboxEmail ?? userEmail;
    if (!token || !mailboxEmail) {
      if (savedBody !== undefined) return void res.json({ body: savedBody });
      return void res.status(503).json({ error: "Email body access is unavailable" });
    }
    const sourceMessageId = (attached?.snapshot as { sourceGraphMessageId?: string } | undefined)?.sourceGraphMessageId ?? attached?.graphMessageId ?? messageId;
    const graphResponse = await fetch(
      `${GRAPH_BASE}/${mailboxAccess?.graphOwner ?? `users/${encodeURIComponent(mailboxEmail)}`}/messages/${encodeURIComponent(sourceMessageId)}?$select=body`,
      { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="html"' } },
    );
    if (!graphResponse.ok && savedBody !== undefined) return void res.json({ body: savedBody });
    if (graphResponse.status === 404) return void res.status(404).json({ error: "Email body is no longer available" });
    if (!graphResponse.ok) throw new Error(`Graph body fetch failed (${graphResponse.status})`);
    const payload = await graphResponse.json() as { body?: { content?: unknown } };
    const body = typeof payload.body?.content === "string" ? payload.body.content : savedBody ?? "";
    if (attached?.snapshot && body !== savedBody) {
      await upsertAttachment({ ...attached, snapshot: { ...attached.snapshot, body } });
    }
    res.json({ body });
  } catch (err) {
    req.log.warn({ err, caseId, messageId }, "Failed to load case email body");
    if (savedBody !== undefined) return void res.json({ body: savedBody });
    res.status(503).json({ error: "Could not load email body" });
  }
});

// ---------------------------------------------------------------------------
// GET /email/:caseId/messages/:messageId/attachments/:attachmentId/view
// ---------------------------------------------------------------------------

router.get("/email/:caseId/messages/:messageId/attachments/:attachmentId/view", async (req, res) => {
  const { caseId, messageId, attachmentId } = req.params;
  if (!messageId || !attachmentId) {
    res.status(400).json({ error: "messageId and attachmentId are required" });
    return;
  }

  try {
    const userEmail = (req.user as AuthUser | undefined)?.email ?? undefined;
    const attachRecords = await getAttachRecords(caseId);
    const attachedRecord = findAttachRecordByMessageId(attachRecords, messageId);
    const authorizedMessageIds = attachedRecord
      ? [...new Set([attachedRecord.graphMessageId, attachedRecord.snapshot?.id].filter((id): id is string => Boolean(id)))]
      : [messageId];
    // Membership must be proven first. An archived file is shared case evidence,
    // not permission to access the originating agent's live personal mailbox.
    if (attachedRecord && await serveStoredCaseAttachment(res, caseId, authorizedMessageIds, attachmentId)) return;
    const mailboxAccess = attachedRecord ? undefined : await getPersonalMailboxAccess(req);
    const taggedMessages = attachedRecord
      ? []
      : await getEmailProvider().listMessages(caseId, mailboxAccess?.mailboxEmail ?? userEmail, mailboxAccess);
    const message = attachedRecord?.snapshot
      ?? taggedMessages.find(item => item.id === messageId);
    if (!message) {
      res.status(404).json({ error: "Email is not available on this case" });
      return;
    }
    if (!attachedRecord && await serveStoredCaseAttachment(res, caseId, authorizedMessageIds, attachmentId)) return;

    // Authorization is scoped to the case-owned message and its server-owned
    // mailbox. Do not require a second message-list lookup to repeat attachment
    // metadata: Graph can omit expanded attachment rows transiently even though
    // the UI received them earlier. The downstream Graph URL still scopes the
    // requested attachment ID to this already-authorized message.

    // Attached messages retain their server-owned source mailbox. Convention-
    // based case messages belong to the authenticated agent's mailbox. Neither
    // source may be supplied by the browser.
    // For tagged personal messages, use the mailbox identity returned by the
    // delegated connection. It may be a valid mailbox alias that differs from
    // the Entra profile email on req.user.
    const mailboxEmail = attachedRecord?.mailboxEmail ?? mailboxAccess?.mailboxEmail ?? userEmail;
    if (!mailboxEmail) {
      res.status(503).json({ error: "Email attachment access is unavailable" });
      return;
    }
    let token: string | null;
    let graphOwner: string;
    if (attachedRecord) {
      // Unarchived bytes still require access to the source mailbox. App-only
      // recovery is limited to the server-owned shared mailbox allowlist.
      if (isServerOwnedEmailMailbox(mailboxEmail)) {
        token = await getGraphToken();
        graphOwner = `users/${encodeURIComponent(mailboxEmail)}`;
      } else {
        const own = await getPersonalMailboxAccess(req);
        if (own.mailboxEmail.toLowerCase() !== mailboxEmail.toLowerCase()) {
          return void res.status(403).json({ error: "The mailbox owner must archive this file before it can be shared" });
        }
        token = own.accessToken;
        graphOwner = own.graphOwner;
      }
    } else {
      // Convention-tagged case messages are listed from the authenticated
      // agent's personal mailbox. Use the same delegated /me boundary as the
      // working personal Inbox viewer rather than app-only Graph access.
      if (!mailboxAccess) return void res.status(503).json({ error: "Email attachment access is unavailable" });
      if (mailboxAccess.mailboxEmail.trim().toLowerCase() !== mailboxEmail.trim().toLowerCase()) {
        return void res.status(403).json({ error: "Attachment is not available to this agent" });
      }
      token = mailboxAccess.accessToken;
      graphOwner = mailboxAccess.graphOwner;
    }
    // A legacy snapshot may have a mailbox-scoped ID, but Graph retrieval must
    // always use the server-stored source ID and mailbox.
    const sourceMessageId = (attachedRecord?.snapshot as { sourceGraphMessageId?: string } | undefined)?.sourceGraphMessageId ?? attachedRecord?.graphMessageId ?? messageId;
    await proxyCaseAttachment(
      res,
      token,
      graphOwner,
      sourceMessageId,
      attachmentId,
      message,
      caseId,
      authorizedMessageIds,
    );
  } catch (err) {
    if (err instanceof PersonalMailboxError) {
      const status = err.code === "not_connected" ? 409 : err.code === "mail_permission_required" ? 403 : 503;
      return void res.status(status).json({ error: err.message, code: err.code });
    }
    req.log.warn({ err, caseId, messageId, attachmentId }, "Failed to view case email attachment");
    res.status(503).json({ error: "Could not open email attachment" });
  }
});

// ---------------------------------------------------------------------------
// POST /email/:caseId/send
// ---------------------------------------------------------------------------

router.post("/email/:caseId/send", async (req, res) => {
  const { caseId } = req.params;
  const parsed = SendEmailMessageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "subject, body, and toEmail are required" });
    return;
  }
  try {
    const mailboxAccess = await getCaseMailboxAccess(req);
    const senderEmail = mailboxAccess?.mailboxEmail ?? (req.user as AuthUser | undefined)?.email ?? undefined;
    const logos = await prepareSignatureImages({
      userId: req.isAuthenticated?.() ? (req.user as AuthUser | undefined)?.id ?? "" : "",
      mode: mailboxAccess?.graphOwner === "me" ? "personal" : "support",
      mailboxEmail: senderEmail ?? getSupportMailboxEmail(),
    }, parsed.data.bodyHtml);
    if (parsed.data.bodyHtml !== undefined) {
      parsed.data.bodyHtml = logos.html!;
      parsed.data.body = emailHtmlText(parsed.data.bodyHtml);
    }
    let replyToGraphMessageId: string | undefined;
    if (parsed.data.replyToMessageId) {
      const records = await getAttachRecords(caseId);
      const record = findAttachRecordByMessageId(records, parsed.data.replyToMessageId);
      const live = record ? undefined : (await getEmailProvider().listMessages(caseId, senderEmail, mailboxAccess))
        .find(message => message.id === parsed.data.replyToMessageId);
      if (!record && !live) return void res.status(400).json({ error: "The original email is not available on this case." });
      const original = (record?.snapshot ?? live) as EmailMessage & { sourceGraphMessageId?: string; smtpMessageId?: string; sharedDeliveryState?: string } | undefined;
      if (original?.sharedDeliveryState === "pending") return void res.status(400).json({ error: "The original email is not yet confirmed as sent." });
      if (!record || record.mailboxEmail.toLowerCase() === senderEmail?.toLowerCase()) {
        const sourceId = original?.sourceGraphMessageId ?? record?.graphMessageId ?? live?.id;
        if (sourceId && !sourceId.startsWith("case-mail-")) replyToGraphMessageId = sourceId;
      }
      // Another agent's evidence is shared, but their private mailbox is not.
      // Look for this same SMTP message in the verified sending mailbox only.
      if (!replyToGraphMessageId && original?.smtpMessageId && mailboxAccess) {
        const filter = encodeURIComponent(`internetMessageId eq '${original.smtpMessageId.replace(/'/g, "''")}'`);
        const response = await fetch(`${GRAPH_BASE}/${mailboxAccess.graphOwner}/messages?$filter=${filter}&$select=id,internetMessageId&$top=1`, {
          headers: { Authorization: `Bearer ${mailboxAccess.accessToken}`, Prefer: 'IdType="ImmutableId"' },
        });
        if (response.ok) {
          const copies = await response.json() as { value?: Array<{ id?: string; internetMessageId?: string }> };
          replyToGraphMessageId = copies.value?.find(copy => copy.internetMessageId === original.smtpMessageId)?.id;
        }
      }
    }
    let originalAttachments: SendEmailInput["originalAttachments"];
    const archivedForwardFiles: Array<{ id: string; name: string; contentType: string; contentBytes: string; sizeBytes: number }> = [];
    if (parsed.data.originalAttachments?.length) {
      const [taggedMessages, attachedMessages, attachRecords] = await Promise.all([
        getEmailProvider().listMessages(caseId, senderEmail, mailboxAccess),
        getAttachedEmails(caseId),
        getAttachRecords(caseId),
      ]);
      const allowedAttachments = new Set(
        [...taggedMessages, ...attachedMessages].flatMap(message =>
          (message.attachments ?? []).map(attachment => `${message.id}:${attachment.id}`),
        ),
      );
      const hasUnknownAttachment = parsed.data.originalAttachments.some(attachment =>
        !allowedAttachments.has(`${attachment.sourceMessageId}:${attachment.attachmentId}`),
      );
      if (hasUnknownAttachment) {
        res.status(400).json({ error: "One or more original attachments are not available on this case" });
        return;
      }
      const sourceMailboxByMessageId = new Map(
        attachRecords.map(record => [record.graphMessageId, record.mailboxEmail]),
      );
      originalAttachments = [];
      for (const attachment of parsed.data.originalAttachments) {
        const record = findAttachRecordByMessageId(attachRecords, attachment.sourceMessageId);
        const ids = [attachment.sourceMessageId, record?.graphMessageId, record?.snapshot?.id].filter((id): id is string => !!id);
        const archived = await getEmailAttachmentRecord(caseId, ids, attachment.attachmentId);
        const stored = archived ? await fetchArchivedEmailAttachment(archived) : null;
        if (stored?.ok) {
          const bytes = Buffer.from(await stored.arrayBuffer());
          archivedForwardFiles.push({ id: attachment.attachmentId, name: archived!.name, contentType: archived!.contentType, contentBytes: bytes.toString("base64"), sizeBytes: bytes.length });
          continue;
        }
        const sourceMailbox = record?.mailboxEmail ?? sourceMailboxByMessageId.get(attachment.sourceMessageId) ?? senderEmail;
        if (getEmailProvider().source === "graph") {
          // Never read another agent's private mailbox to forward a case file.
          const shared = !!sourceMailbox && isServerOwnedSharedMailbox(sourceMailbox);
          if (!shared && sourceMailbox?.toLowerCase() !== mailboxAccess?.mailboxEmail.toLowerCase()) {
            throw new Error("This case file has not been archived yet. Its original mailbox owner must open the case to recover it before it can be forwarded.");
          }
          const token = shared ? await getGraphToken() : mailboxAccess?.accessToken;
          if (!token) throw new Error("Original attachment access is unavailable. Email was not sent.");
          const sourceId = (record?.snapshot as { sourceGraphMessageId?: string } | undefined)?.sourceGraphMessageId ?? record?.graphMessageId ?? attachment.sourceMessageId;
          const owner = shared ? `users/${encodeURIComponent(sourceMailbox!)}` : mailboxAccess!.graphOwner;
          const { response } = await fetchGraphAttachment(token, owner, sourceId, attachment.attachmentId);
          if (!response.ok) throw new Error("Original attachment is unavailable. Email was not sent.");
          const file = await response.json() as { contentBytes?: string; name?: string; contentType?: string };
          if (!file.contentBytes) throw new Error("Original attachment contents are unavailable. Email was not sent.");
          const bytes = Buffer.from(file.contentBytes, "base64");
          archivedForwardFiles.push({ id: attachment.attachmentId, name: file.name ?? attachment.name ?? "Attachment", contentType: file.contentType ?? attachment.contentType ?? "application/octet-stream", contentBytes: file.contentBytes, sizeBytes: bytes.length });
        } else {
          originalAttachments.push({ ...attachment, ...(sourceMailbox ? { sourceMailboxEmail: sourceMailbox } : {}) });
        }
      }
    }
    const fileAttachments = parsed.data.knowledgeBaseAttachments?.length
      ? await Promise.all(parsed.data.knowledgeBaseAttachments.map(async attachment => {
          const provider = getKbProvider();
          const file = provider.getDocumentFile
            ? await provider.getDocumentFile(attachment.documentId)
            : null;
          if (!file) {
            throw new Error(`Knowledge Base document "${attachment.name ?? attachment.documentId}" is not available`);
          }
          const extension = file.name.split(".").pop()?.toLowerCase();
          if (!["pdf", "doc", "docx"].includes(extension ?? "")) {
            throw new Error(`Knowledge Base document "${file.name}" is not a PDF or Word document`);
          }
          return {
            id: file.id,
            name: file.name,
            contentType: file.contentType,
            sizeBytes: file.sizeBytes,
            contentBytes: file.content.toString("base64"),
          };
        }))
      : undefined;
    const msg = await withWorkspaceDraftDelivery(parsed.data, {
      userId: (req.user as AuthUser | undefined)?.id ?? "", mode: mailboxAccess?.graphOwner === "me" ? "personal" : "support",
      mailboxEmail: senderEmail ?? getSupportMailboxEmail(), caseId,
    }, (workspaceAttachments, beforeDispatch) => sendWithSharedCaseHistory(caseId, {
      ...parsed.data,
      replyToGraphMessageId,
      originalAttachments,
      fileAttachments: [...(fileAttachments ?? []), ...archivedForwardFiles, ...workspaceAttachments, ...logos.attachments],
      beforeDispatch,
      senderEmail,
      mailboxAccess,
    }, (req.user as AuthUser | undefined)?.id ?? senderEmail ?? "case-sender"));
    req.log.info({ caseId, to: parsed.data.toEmail, from: senderEmail }, "Email sent");
    res.json({ ...SendEmailMessageResponse.parse(msg), ...(msg.workspaceDraftCleanup !== undefined ? { workspaceDraftCleanup: msg.workspaceDraftCleanup } : {}) });
  } catch (err) {
    req.log.warn({ err, caseId }, "Failed to send email");
    if (err instanceof EmailWorkspaceError) return void res.status(err.status).json({ error: err.message });
    res.status(503).json({ error: err instanceof Error ? err.message : "Email service unavailable" });
  }
});

// ---------------------------------------------------------------------------
// POST /email/:caseId/read
// ---------------------------------------------------------------------------

router.post("/email/:caseId/read", async (req, res) => {
  const { caseId } = req.params;
  try {
    const userEmail = (req.user as AuthUser | undefined)?.email ?? undefined;
    await getEmailProvider().markRead(caseId, userEmail);
    res.json(MarkEmailMessagesReadResponse.parse({ ok: true }));
  } catch (err) {
    req.log.warn({ err, caseId }, "Failed to mark emails read");
    res.status(503).json({ error: err instanceof Error ? err.message : "Email service unavailable" });
  }
});

export default router;
