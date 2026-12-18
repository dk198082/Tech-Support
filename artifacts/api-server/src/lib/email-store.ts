import type { EmailMessage } from "@workspace/api-zod";
import { getGraphToken, GRAPH_BASE, readGraphCredentials } from "./graph-client";
import { logger } from "./logger";
import { canonicalCaseSubject, hasCaseSubject } from "./email-subject.js";
import { getAttachRecords, getEmailLinkAnchors } from "./email-attach-store.js";
import { emailLinkIdentities } from "./email-link-candidates.js";
import { matchCaseEmail } from "./case-email-links.js";
import { sanitizeEmailHtml } from "./email-workspace-model.js";
import { readGraphMailJson } from "./graph-mail-read.js";
import { attachWorkspaceFiles, isWorkspaceTransfer, type OutgoingEmailAttachment, type WorkspaceAttachment } from "./email-workspace-attachments.js";

/**
 * Email provider seam — same pattern as CrmProvider.
 *
 * Two implementations:
 *   - MockEmailProvider (default): in-memory demo data, always available
 *   - GraphEmailProvider: reads/sends via Microsoft Graph (Outlook)
 *
 * Routes never see which implementation is active.
 */
export interface EmailProvider {
  /** Source identifier for the graph/status endpoint. */
  readonly source: "mock" | "graph";
  listMessages(caseId: string, userEmail?: string, mailboxAccess?: EmailMailboxAccess, options?: { requireComplete?: boolean }): Promise<EmailMessage[]>;
  sendMessage(caseId: string, input: SendEmailInput): Promise<EmailMessage>;
  markRead(caseId: string, userEmail?: string): Promise<void>;
}

export interface EmailMailboxAccess {
  accessToken: string;
  graphOwner: string;
  mailboxEmail: string;
}

export interface OriginalEmailAttachmentRef {
  sourceMessageId: string;
  attachmentId: string;
  name?: string;
  contentType?: string;
  /** Server-derived mailbox that owns the original attachment. */
  sourceMailboxEmail?: string;
}

export interface NewEmailAttachment {
  id: string;
  name: string;
  contentType?: string;
  contentBytes: string;
  sizeBytes: number;
  isInline?: boolean;
  contentId?: string;
}

export interface SendEmailInput {
  subject: string;
  body: string;
  bodyHtml?: string;
  workspaceDraftId?: string;
  workspaceDraftRevision?: number;
  toEmail: string;
  cc?: string;
  bcc?: string;
  senderEmail?: string;
  mailboxAccess?: EmailMailboxAccess;
  caseMessageId?: string;
  /** Resolved and case-authorized on the server, never a browser-supplied Graph path. */
  replyToGraphMessageId?: string;
  beforeSend?: (attachments: Array<{ name: string; contentType?: string; contentBytes: string }>) => Promise<void>;
  /** Revalidate the Microsoft working copy after uploads, immediately before dispatch. */
  beforeDispatch?: () => Promise<void>;
  onDraftPrepared?: (identity: { sourceGraphMessageId: string; smtpMessageId?: string; conversationId?: string }) => Promise<void>;
  onWorkspaceAttachmentsPrepared?: (files: WorkspaceAttachment[]) => Promise<void>;
  originalAttachments?: OriginalEmailAttachmentRef[];
  fileAttachments?: OutgoingEmailAttachment[];
}

// ---------------------------------------------------------------------------
// Mock provider — mirrors the demo data from the cockpit's mock-data.ts
// ---------------------------------------------------------------------------

type MockMessages = Record<string, EmailMessage[]>;

const SEED: MockMessages = {
  "CASE-1042": [
    {
      id: "e1", from: "J. Smith", fromEmail: "jsmith@acmecorp.com",
      direction: "inbound", timestamp: "Oct 24, 2023 09:05 AM",
      subject: "Machine not powering on",
      body: "Hi Team,\n\nOur secondary processing unit stopped powering on this morning after the firmware update that was pushed last Thursday. The unit emits a steady red light and a repeated three-beep code. I've tried a full power cycle twice with no success.\n\nCan you help us get this resolved urgently? We have production workloads depending on this unit.\n\nThanks,\nJohn Smith\nAcme Corp IT",
      isRead: true,
    },
    {
      id: "e2", from: "J. Martinez", fromEmail: "jmartinez@techdesk.io",
      direction: "outbound", timestamp: "Oct 24, 2023 10:30 AM",
      subject: "RE: [CASE-1042] Machine not powering on after firmware update",
      body: "Hi John,\n\nThank you for reaching out. I've created case CASE-1042 to track this issue.\n\nThe three-beep code you're describing typically indicates a POST failure — most commonly a RAM or power supply issue following a firmware update. To help us diagnose further, could you please export and send the diagnostic logs from the unit?\n\nI've attached instructions for exporting the logs from the admin panel.\n\nBest,\nJ. Martinez\nTechDesk Support",
      isRead: true, hasAttachment: true,
      attachments: [{ id: "a-e2-1", name: "diagnostic-export-instructions.pdf", sizeBytes: 184320, contentType: "application/pdf", source: "email", emailId: "e2" }],
    },
    {
      id: "e3", from: "J. Smith", fromEmail: "jsmith@acmecorp.com",
      direction: "inbound", timestamp: "Oct 25, 2023 08:30 AM",
      subject: "RE: [CASE-1042] Machine not powering on after firmware update",
      body: "Hi J. Martinez,\n\nPlease find the diagnostic logs attached. I also noticed a warning in the event log about a 'B-rail voltage drop' that appeared just before the failure.\n\nIs there anything else you need from our side? We're under significant pressure to get this unit back online.\n\nThanks,\nJohn",
      isRead: false, hasAttachment: true,
      attachments: [{ id: "a-e3-1", name: "diagnostic-logs-44821.zip", sizeBytes: 4404019, contentType: "application/zip", source: "email", emailId: "e3" }],
    },
  ],
  "CASE-1038": [
    {
      id: "e1", from: "A. Patel", fromEmail: "apatel@betasystems.com",
      direction: "inbound", timestamp: "Oct 23, 2023 02:25 PM",
      subject: "All users locked out after SSO migration",
      body: "Hello,\n\nFollowing the SSO migration completed on Oct 20, none of our users can log into the portal. The error shown is 'Authentication token mismatch'. This is affecting our entire team of 45 people.\n\nPlease treat this as urgent.\n\nAnanya Patel\nBeta Systems",
      isRead: true,
    },
    {
      id: "e2", from: "S. Nguyen", fromEmail: "snguyen@techdesk.io",
      direction: "outbound", timestamp: "Oct 23, 2023 03:45 PM",
      subject: "RE: [CASE-1038] All users locked out after SSO migration",
      body: "Hi Ananya,\n\nI've reviewed our SAML configuration and everything on our end looks correct. The issue is that your Identity Provider (IdP) metadata needs to be updated following the migration.\n\nCould you please send over the updated IdP metadata XML from your SSO provider? Once we have that, I can complete the configuration and restore access within 30 minutes.\n\nBest,\nS. Nguyen",
      isRead: true,
    },
    {
      id: "e3", from: "S. Nguyen", fromEmail: "snguyen@techdesk.io",
      direction: "outbound", timestamp: "Today 08:45 AM",
      subject: "RE: [CASE-1038] All users locked out — Reminder",
      body: "Hi Ananya,\n\nFollowing up on my previous message — we're still waiting on the updated IdP metadata from your team. The case remains blocked until we receive this.\n\nPlease send it over at your earliest convenience.\n\nBest,\nS. Nguyen",
      isRead: true,
    },
  ],
};

export class MockEmailProvider implements EmailProvider {
  readonly source = "mock" as const;
  private readonly store: MockMessages;

  constructor() {
    // Deep-clone seed data so in-memory mutations don't corrupt the seed
    this.store = Object.fromEntries(
      Object.entries(SEED).map(([k, v]) => [k, v.map(m => ({ ...m }))]),
    );
  }

  async listMessages(caseId: string, _userEmail?: string, _mailboxAccess?: EmailMailboxAccess): Promise<EmailMessage[]> {
    return this.store[caseId] ?? [];
  }

  async sendMessage(
    caseId: string,
    input: SendEmailInput,
  ): Promise<EmailMessage> {
    const senderName = input.senderEmail ?? "Support Agent";
    const senderAddr = input.senderEmail ?? "support@techdesk.io";
    const msg: EmailMessage = {
      id: input.caseMessageId ?? `mock-${Date.now()}`,
      from: senderName,
      fromEmail: senderAddr,
      direction: "outbound",
      timestamp: new Date().toLocaleString("en-US", {
        month: "short", day: "numeric", year: "numeric",
        hour: "numeric", minute: "2-digit",
      }),
      subject: input.subject,
      body: input.bodyHtml ? sanitizeEmailHtml(input.bodyHtml) : input.body,
      isRead: true,
      ...(input.originalAttachments?.length || input.fileAttachments?.length
        ? {
            hasAttachment: true,
            attachments: [
              ...(input.originalAttachments ?? []).map(attachment => ({
                id: attachment.attachmentId,
                name: attachment.name ?? "Forwarded attachment",
                ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
                source: "email" as const,
                emailId: attachment.sourceMessageId,
              })),
              ...(input.fileAttachments ?? []).map(attachment => ({
                id: attachment.id,
                name: attachment.name,
                sizeBytes: attachment.sizeBytes,
                ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
                source: "upload" as const,
              })),
            ],
          }
        : {}),
    };
    if (!this.store[caseId]) this.store[caseId] = [];
    this.store[caseId].push(msg);
    return msg;
  }

  async markRead(caseId: string, _userEmail?: string): Promise<void> {
    (this.store[caseId] ?? []).forEach(m => { m.isRead = true; });
  }
}

// ---------------------------------------------------------------------------
// Graph (Outlook) provider
// ---------------------------------------------------------------------------

function graphHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId", outlook.body-content-type="html"' };
}

type GraphFileAttachment = {
  "@odata.type": "#microsoft.graph.fileAttachment";
  name: string;
  contentType?: string;
  contentBytes: string;
  isInline?: boolean;
  contentId?: string;
};

const GRAPH_SIMPLE_ATTACHMENT_LIMIT_BYTES = 3 * 1024 * 1024;
const GRAPH_UPLOAD_CHUNK_BYTES = 320 * 1024;

async function getOriginalGraphAttachments(
  token: string,
  senderEmail: string,
  references: OriginalEmailAttachmentRef[],
): Promise<GraphFileAttachment[]> {
  const uniqueReferences = references.filter((reference, index) =>
    references.findIndex(candidate =>
      candidate.sourceMessageId === reference.sourceMessageId
      && candidate.attachmentId === reference.attachmentId,
    ) === index,
  );

  return Promise.all(uniqueReferences.map(async reference => {
    const sourceMailboxEmail = reference.sourceMailboxEmail ?? senderEmail;
    const endpoint = `${GRAPH_BASE}/users/${encodeURIComponent(sourceMailboxEmail)}/messages/${encodeURIComponent(reference.sourceMessageId)}/attachments/${encodeURIComponent(reference.attachmentId)}`;
    const response = await fetch(endpoint, { headers: graphHeaders(token) });
    if (!response.ok) {
      throw new Error(`Could not retrieve original attachment "${reference.name ?? reference.attachmentId}" (${response.status})`);
    }
    const attachment = await response.json() as Record<string, unknown>;
    const contentBytes = typeof attachment["contentBytes"] === "string" ? attachment["contentBytes"] : null;
    if (!contentBytes) {
      throw new Error(`Original attachment "${reference.name ?? reference.attachmentId}" is not a downloadable file attachment`);
    }
    return {
      "@odata.type": "#microsoft.graph.fileAttachment",
      name: String(attachment["name"] ?? reference.name ?? "attachment"),
      ...(typeof attachment["contentType"] === "string" ? { contentType: attachment["contentType"] } : {}),
      contentBytes,
      ...(attachment["isInline"] === true ? { isInline: true } : {}),
      ...(typeof attachment["contentId"] === "string" ? { contentId: attachment["contentId"] } : {}),
    };
  }));
}

function graphRecipientList(raw?: string) {
  return raw
    ? raw.split(",").map(s => s.trim()).filter(Boolean).map(addr => ({ emailAddress: { address: addr } }))
    : undefined;
}

function attachmentByteLength(attachment: GraphFileAttachment): number {
  return Buffer.byteLength(attachment.contentBytes, "base64");
}

async function uploadGraphAttachment(
  uploadUrl: string,
  attachment: GraphFileAttachment,
): Promise<void> {
  const content = Buffer.from(attachment.contentBytes, "base64");
  for (let start = 0; start < content.length; start += GRAPH_UPLOAD_CHUNK_BYTES) {
    const end = Math.min(start + GRAPH_UPLOAD_CHUNK_BYTES, content.length);
    const response = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Length": String(end - start),
        "Content-Range": `bytes ${start}-${end - 1}/${content.length}`,
      },
      body: content.subarray(start, end),
    });
    if (!response.ok && response.status !== 202 && response.status !== 201) {
      throw new Error(`Graph attachment upload failed (${response.status}): ${await response.text()}`);
    }
  }
}

/**
 * Normalize a Graph message to the cockpit's EmailMessage shape.
 *
 * @param direction - "inbound" (Inbox) or "outbound" (SentItems).
 *
 * We also attach a non-spec `__isoTime` field that the list-messages
 * method uses for chronological sorting before stripping it from the
 * returned objects.
 */
export function normalizeGraphMessage(
  gm: Record<string, unknown>,
  direction: "inbound" | "outbound",
): EmailMessage & { __isoTime: string } {
  const sender = (gm["sender"] as Record<string, unknown> | undefined)?.["emailAddress"] as
    | Record<string, string>
    | undefined;
  const from = (gm["from"] as Record<string, unknown> | undefined)?.["emailAddress"] as
    | Record<string, string>
    | undefined;
  // Case thread lists include the complete body so both the message list and
  // conversation panes can show all quoted history without per-message refetches.
  const body = (gm["body"] as Record<string, unknown> | undefined)?.["content"] as string
    ?? (gm["bodyPreview"] as string | undefined) ?? "";
  const msgFrom = sender ?? from;
  const graphAttachments = Array.isArray(gm["attachments"]) ? gm["attachments"] as Array<Record<string, unknown>> : [];
  const graphRecipients = (key: "toRecipients" | "ccRecipients") => {
    const raw = gm[key];
    if (!Array.isArray(raw)) return [];
    return raw
      .map(recipient => {
        const emailAddress = (recipient as Record<string, unknown>)["emailAddress"] as Record<string, unknown> | undefined;
        const address = typeof emailAddress?.["address"] === "string" ? emailAddress["address"] : "";
        if (!address) return null;
        return {
          address,
          ...(typeof emailAddress?.["name"] === "string" ? { name: emailAddress["name"] } : {}),
        };
      })
      .filter((recipient): recipient is { address: string; name?: string } => Boolean(recipient));
  };

  // Use receivedDateTime for inbound, sentDateTime for outbound.
  // Fall back to the other field if the primary one is absent.
  const isoTime =
    direction === "inbound"
      ? String(gm["receivedDateTime"] ?? gm["sentDateTime"] ?? new Date().toISOString())
      : String(gm["sentDateTime"] ?? gm["receivedDateTime"] ?? new Date().toISOString());

  return {
    __isoTime: isoTime,
    ...(typeof gm["sentDateTime"] === "string" ? { sentAt: gm["sentDateTime"] } : {}),
    ...(typeof gm["conversationId"] === "string" ? { conversationId: gm["conversationId"] } : {}),
    ...(typeof gm["internetMessageId"] === "string" ? { smtpMessageId: gm["internetMessageId"] } : {}),
    id: String(gm["id"] ?? ""),
    from: msgFrom?.["name"] ?? msgFrom?.["address"] ?? "Unknown",
    fromEmail: msgFrom?.["address"] ?? "",
    direction,
    timestamp: new Date(isoTime).toLocaleString("en-US", {
      month: "short", day: "numeric", year: "numeric",
      hour: "numeric", minute: "2-digit",
    }),
    subject: String(gm["subject"] ?? "(no subject)"),
    body: body.trim(),
    isRead: Boolean(gm["isRead"]),
    hasAttachment: Boolean(gm["hasAttachments"]),
    attachments: graphAttachments
      .filter(attachment => typeof attachment.name === "string")
      .map(attachment => ({
        id: String(attachment.id ?? `${gm["id"]}-${attachment.name}`),
        name: String(attachment.name),
        ...(typeof attachment.size === "number" ? { sizeBytes: attachment.size } : {}),
        ...(typeof attachment.contentType === "string" ? { contentType: attachment.contentType } : {}),
        source: "email" as const,
        emailId: String(gm["id"] ?? ""),
      })),
    toRecipients: graphRecipients("toRecipients"),
    ccRecipients: graphRecipients("ccRecipients"),
  };
}

export class GraphEmailProvider implements EmailProvider {
  readonly source = "graph" as const;

  async listMessages(caseId: string, userEmail?: string, mailboxAccess?: EmailMailboxAccess, options?: { requireComplete?: boolean }): Promise<EmailMessage[]> {
    const mailboxEmail = mailboxAccess?.mailboxEmail ?? userEmail;
    // Guard early — avoid the OAuth token round-trip when there is no email to query.
    if (!mailboxEmail) {
      logger.warn({ caseId }, "Graph listMessages: no userEmail provided — skipping");
      if (options?.requireComplete) throw new Error("Mailbox identity unavailable");
      return [];
    }
    const token = mailboxAccess?.accessToken ?? await getGraphToken();
    if (!token) {
      if (options?.requireComplete) throw new Error("Mailbox access unavailable");
      return [];
    }
    const graphOwner = mailboxAccess?.graphOwner ?? `users/${encodeURIComponent(mailboxEmail)}`;

    // Filter by case reference tag in subject — convention: [CASE-{caseId}]
    const records = await getAttachRecords(caseId);
    const knownConversations = new Set(records
      .filter(record => record.mailboxEmail.toLowerCase() === mailboxEmail.toLowerCase())
      .map(record => (record.snapshot as EmailMessage & { conversationId?: string } | undefined)?.conversationId)
      .filter((id): id is string => Boolean(id)));
    // Upgrade legacy evidence through this mailbox only. Never read another
    // agent's mailbox to discover a conversation.
    const sourceAliases = new Map<string, typeof records[number]>();
    for (const record of records.filter(record => record.mailboxEmail.toLowerCase() === mailboxEmail.toLowerCase())) {
      sourceAliases.set(record.graphMessageId, record);
      if (record.snapshot?.id) sourceAliases.set(record.snapshot.id, record);
      const sourceId = (record.snapshot as EmailMessage & { sourceGraphMessageId?: string } | undefined)?.sourceGraphMessageId;
      if (sourceId) sourceAliases.set(sourceId, record);
    }
    await Promise.all(records.filter(record => record.mailboxEmail.toLowerCase() === mailboxEmail.toLowerCase()
      && record.snapshot && !(record.snapshot as EmailMessage & { conversationId?: string }).conversationId)
      .slice(-20).map(async record => {
        const sourceId = (record.snapshot as EmailMessage & { sourceGraphMessageId?: string }).sourceGraphMessageId ?? record.graphMessageId;
        if (sourceId.startsWith("case-mail-")) return;
        try {
          const response = await fetch(`${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(sourceId)}?$select=id,conversationId,internetMessageId`, { headers: graphHeaders(token) });
          if (!response.ok) {
            if (options?.requireComplete) throw new Error("Case email identity unavailable");
            return;
          }
          const identity = await response.json() as { id?: string; conversationId?: string; internetMessageId?: string };
          if (options?.requireComplete && !identity.conversationId) throw new Error("Case email conversation unavailable");
          if (identity.conversationId) knownConversations.add(identity.conversationId);
          if (identity.id) sourceAliases.set(identity.id, record);
          record.snapshot = { ...record.snapshot!, conversationId: identity.conversationId, smtpMessageId: identity.internetMessageId } as EmailMessage;
        } catch (err) {
          logger.warn({ err, caseId }, "Legacy case email identity could not be recovered");
          if (options?.requireComplete) throw err;
        }
      }));
    const escapeOData = (value: string) => value.replace(/'/g, "''");
    const number = caseId.replace(/^CASE-/i, "");
    const filter = encodeURIComponent(`contains(subject,'${escapeOData(number)}')`);
    const select = "id,subject,from,sender,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isRead,isDraft,hasAttachments,body,internetMessageHeaders,internetMessageId,conversationId";
    const expand = "$expand=attachments($select=id,name,size,contentType)";

    // Read from the logged-in user's own inbox and sent items
    const inboxUrl =
      `${GRAPH_BASE}/${graphOwner}/mailFolders/inbox/messages?$filter=${filter}&$top=50&$select=${select}&${expand}`;
    const sentUrl =
      `${GRAPH_BASE}/${graphOwner}/mailFolders/SentItems/messages?$filter=${filter}&$top=50&$select=${select}&${expand}`;

    const originalMessages = new Map<string, Record<string, unknown>>();
    const fetchFolder = async (url: string, requestedDirection: "inbound" | "outbound" | "auto"): Promise<EmailMessage[]> => {
      try {
        const graphMessages: Record<string, unknown>[] = [];
        let pageUrl: string | undefined = url;
        const visited = new Set<string>();
        while (pageUrl) {
          const page = new URL(pageUrl);
          if (page.origin !== new URL(GRAPH_BASE).origin || !page.pathname.startsWith("/v1.0/") || visited.has(pageUrl)) {
            throw new Error("Invalid or repeated Graph email continuation URL");
          }
          visited.add(pageUrl);
          const data: { value?: Record<string, unknown>[]; "@odata.nextLink"?: string } = await readGraphMailJson(pageUrl, { headers: graphHeaders(token) });
          if (!Array.isArray(data.value)) throw new Error("Microsoft returned an incomplete mailbox page");
          graphMessages.push(...(data.value ?? []));
          pageUrl = data["@odata.nextLink"];
        }
        return graphMessages.filter(gm => gm["isDraft"] !== true).map(gm => {
          const from = (gm["from"] ?? gm["sender"]) as { emailAddress?: { address?: string } } | undefined;
          const direction = requestedDirection === "auto"
            ? (from?.emailAddress?.address?.trim().toLowerCase() === mailboxEmail.trim().toLowerCase() ? "outbound" : "inbound")
            : requestedDirection;
          const message = normalizeGraphMessage(gm, direction);
          if (typeof gm["internetMessageId"] === "string") Object.assign(message, { smtpMessageId: gm["internetMessageId"] });
          if (direction === "outbound") {
            const headers = gm["internetMessageHeaders"] as Array<{ name?: string; value?: string }> | undefined;
            const marker = headers?.find(header => header.name?.toLowerCase() === "x-techdesk-case-message")?.value;
            if (marker && /^case-mail-[0-9a-f-]{36}$/i.test(marker)) {
              Object.assign(message, { sourceGraphMessageId: message.id, sharedCaseMessageId: marker });
              message.id = marker;
              message.attachments?.forEach(attachment => { attachment.emailId = marker; });
            }
          }
          const saved = sourceAliases.get(String(gm["id"])) ?? (typeof gm["internetMessageId"] === "string"
            ? records.find(record => (record.snapshot as EmailMessage & { smtpMessageId?: string } | undefined)?.smtpMessageId === gm["internetMessageId"])
            : undefined);
          if (saved?.snapshot) {
            Object.assign(message, { sourceGraphMessageId: String(gm["id"]) });
            const marker = (saved.snapshot as EmailMessage & { sharedCaseMessageId?: string }).sharedCaseMessageId;
            if (marker) Object.assign(message, { sharedCaseMessageId: marker });
            // An explicit case-message marker takes precedence over a legacy snapshot alias.
            if (message.id !== marker) message.id = saved.snapshot.id;
            message.attachments?.forEach(attachment => { attachment.emailId = message.id; });
          }
          const isCurrentMailbox = (recipient: { address: string }) =>
            recipient.address.trim().toLowerCase() === mailboxEmail.trim().toLowerCase();
          originalMessages.set(message.id, gm);
          return direction === "inbound"
            ? {
                ...message,
                toRecipients: message.toRecipients?.filter(recipient => !isCurrentMailbox(recipient)),
                ccRecipients: message.ccRecipients?.filter(recipient => !isCurrentMailbox(recipient)),
              }
            : message;
        });
      } catch (err) {
        logger.warn({ err, caseId, direction: requestedDirection }, "Graph listMessages folder error");
        if (options?.requireComplete) throw err;
        return [];
      }
    };

    const [inbox, sent] = await Promise.all([
      fetchFolder(inboxUrl, "inbound"),
      fetchFolder(sentUrl, "outbound"),
    ]);

    // Include custom folders and the ordinary Archive folder. This does not
    // cross into a separate Online Archive mailbox or a local PST.
    const otherFolders = await fetchFolder(`${GRAPH_BASE}/${graphOwner}/messages?$filter=${filter}&$top=50&$select=${select}&${expand}`, "auto");
    const tagged = [...inbox, ...sent, ...otherFolders].filter(message => hasCaseSubject(message.subject, caseId));
    for (const message of tagged) {
      const conversation = (message as EmailMessage & { conversationId?: string }).conversationId;
      if (conversation) knownConversations.add(conversation);
    }
    const conversationMessages: EmailMessage[] = [];
    const conversations = [...knownConversations];
    for (let index = 0; index < conversations.length; index += 10) {
      const conversationFilter = encodeURIComponent(conversations.slice(index, index + 10)
        .map(id => `conversationId eq '${escapeOData(id)}'`).join(" or "));
      conversationMessages.push(...await fetchFolder(`${GRAPH_BASE}/${graphOwner}/messages?$filter=${conversationFilter}&$top=50&$select=${select}&${expand}`, "auto"));
    }

    // Deduplicate by Graph message ID (defensive: a message erroneously in both folders)
    const smtpIds = [...originalMessages.values()].flatMap(message => {
      const headers = message["internetMessageHeaders"] as Array<{ name?: string; value?: string }> | undefined;
      return [
        ...(typeof message["internetMessageId"] === "string" ? [message["internetMessageId"]] : []),
        ...(headers ?? []).filter(header => /^(in-reply-to|references)$/i.test(header.name ?? ""))
          .flatMap(header => header.value?.match(/<[^<>\s]+>/g) ?? []),
      ];
    });
    // Use the same authority as background and inbox linking, including
    // cross-mailbox reply references and conflicting-case rejection.
    const anchors = await getEmailLinkAnchors(mailboxEmail, smtpIds, [caseId], emailLinkIdentities([...originalMessages.values()]));
    // Include identities recovered above for legacy saved evidence.
    for (const record of records) {
      const anchor = anchors.find(item => item.caseId === record.caseId
        && item.graphMessageId === record.graphMessageId
        && item.mailboxEmail.toLowerCase() === record.mailboxEmail.toLowerCase());
      if (anchor && record.snapshot) anchor.snapshot = record.snapshot;
    }
    const seen = new Set<string>();
    const all: EmailMessage[] = [];
    for (const msg of [...tagged, ...conversationMessages]) {
      const original = originalMessages.get(msg.id);
      if (!original || matchCaseEmail(original, mailboxEmail, anchors) !== caseId) continue;
      const key = (msg as EmailMessage & { smtpMessageId?: string }).smtpMessageId ?? msg.id;
      if (!seen.has(key)) {
        seen.add(key);
        all.push(msg);
      }
    }

    // Sort chronologically using raw ISO values preserved in __isoTime (stripped below)
    all.sort((a, b) => {
      const ta = (a as unknown as { __isoTime: string }).__isoTime;
      const tb = (b as unknown as { __isoTime: string }).__isoTime;
      return new Date(ta).getTime() - new Date(tb).getTime();
    });

    // Strip the internal sort key before returning
    return all.map(({ ...m }) => {
      delete (m as unknown as Record<string, unknown>)["__isoTime"];
      return m;
    });
  }

  async sendMessage(
    caseId: string,
    input: SendEmailInput,
  ): Promise<EmailMessage> {
    const token = input.mailboxAccess?.accessToken ?? await getGraphToken();
    if (!token) throw new Error("Graph credentials not configured");

    // senderEmail is the logged-in user's email — used as both the mailbox
    // to send from and the From address on the message.
    const senderEmail = input.senderEmail;
    if (!senderEmail) throw new Error("Logged-in user email not available — cannot send");

    const subject = canonicalCaseSubject(input.subject, caseId);

    const originalAttachments = input.originalAttachments?.length
      ? await getOriginalGraphAttachments(token, senderEmail, input.originalAttachments)
      : [];
    const workspaceTransfers = (input.fileAttachments ?? []).filter(isWorkspaceTransfer);
    const newAttachments: GraphFileAttachment[] = (input.fileAttachments ?? []).filter((file): file is NewEmailAttachment => !isWorkspaceTransfer(file)).map(attachment => ({
      "@odata.type": "#microsoft.graph.fileAttachment",
      name: attachment.name,
      ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
      contentBytes: attachment.contentBytes,
      ...(attachment.isInline ? { isInline: true } : {}),
      ...(attachment.contentId ? { contentId: attachment.contentId } : {}),
    }));
    const allAttachments = [...originalAttachments, ...newAttachments];
    await input.beforeSend?.(allAttachments);
    const graphOwner = input.mailboxAccess?.graphOwner ?? `users/${encodeURIComponent(senderEmail)}`;
    const largeAttachments = allAttachments.filter(
      attachment => attachmentByteLength(attachment) > GRAPH_SIMPLE_ATTACHMENT_LIMIT_BYTES,
    );
    const simpleAttachments = allAttachments.filter(
      attachment => attachmentByteLength(attachment) <= GRAPH_SIMPLE_ATTACHMENT_LIMIT_BYTES,
    );
    const message = {
      subject,
      ...(input.caseMessageId ? { internetMessageHeaders: [{ name: "x-techdesk-case-message", value: input.caseMessageId }] } : {}),
      body: { contentType: input.bodyHtml ? "HTML" : "Text", content: input.bodyHtml ? sanitizeEmailHtml(input.bodyHtml) : input.body },
      toRecipients: graphRecipientList(input.toEmail) ?? [],
      ...(graphRecipientList(input.cc) ? { ccRecipients: graphRecipientList(input.cc) } : {}),
      ...(graphRecipientList(input.bcc) ? { bccRecipients: graphRecipientList(input.bcc) } : {}),
    };

    let sentIdentity: { sourceGraphMessageId?: string; smtpMessageId?: string; conversationId?: string } = {};
    {
      // Drafts retain thread identities; larger files use upload sessions.
      const draftUrl = input.replyToGraphMessageId
        ? `${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(input.replyToGraphMessageId)}/createReply`
        : `${GRAPH_BASE}/${graphOwner}/messages`;
      const draftHeaders = { ...graphHeaders(token), Prefer: 'IdType="ImmutableId"' };
      const draftResponse = await fetch(draftUrl, {
        method: "POST",
        headers: draftHeaders,
        body: JSON.stringify(input.replyToGraphMessageId ? {} : message),
      });
      if (!draftResponse.ok) {
        throw new Error(`Graph draft creation failed (${draftResponse.status}): ${await draftResponse.text()}`);
      }
      const draft = await draftResponse.json() as { id?: string; internetMessageId?: string; conversationId?: string };
      if (!draft.id) throw new Error("Graph draft creation returned no message ID");

      let dispatchStarted = false;
      let dispatchStatus: number | undefined;
      try {
        await input.onDraftPrepared?.({ sourceGraphMessageId: draft.id, smtpMessageId: draft.internetMessageId, conversationId: draft.conversationId });
        if (input.replyToGraphMessageId) {
          // A native reply retains Exchange's reply headers/conversation index.
          // Custom internet headers can only be set when creating a new message.
          const { internetMessageHeaders: _marker, ...replyMessage } = message;
          const patchResponse = await fetch(`${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(draft.id)}`, {
            method: "PATCH", headers: draftHeaders, body: JSON.stringify({
              ...replyMessage, ccRecipients: message.ccRecipients ?? [], bccRecipients: message.bccRecipients ?? [],
            }),
          });
          if (!patchResponse.ok) throw new Error(`Graph reply draft update failed (${patchResponse.status})`);
        }
        // Add small files separately too: an aggregate of small files must not
        // overflow Graph's draft-create/PATCH request budget.
        for (const attachment of simpleAttachments) {
          const attachmentResponse = await fetch(`${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(draft.id)}/attachments`, {
            method: "POST", headers: draftHeaders, body: JSON.stringify(attachment),
          });
          if (!attachmentResponse.ok) throw new Error(`Graph draft attachment failed (${attachmentResponse.status})`);
        }
        for (const attachment of largeAttachments) {
          const sessionResponse = await fetch(
            `${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(draft.id)}/attachments/createUploadSession`,
            {
              method: "POST",
              headers: graphHeaders(token),
              body: JSON.stringify({
                AttachmentItem: {
                  attachmentType: "file",
                  name: attachment.name,
                  size: attachmentByteLength(attachment),
                  ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
                },
              }),
            },
          );
          if (!sessionResponse.ok) {
            throw new Error(`Graph attachment upload session failed (${sessionResponse.status}): ${await sessionResponse.text()}`);
          }
          const session = await sessionResponse.json() as { uploadUrl?: string };
          if (!session.uploadUrl) throw new Error("Graph attachment upload session returned no upload URL");
          await uploadGraphAttachment(session.uploadUrl, attachment);
        }
        const transferred = await attachWorkspaceFiles(workspaceTransfers, token, graphOwner, draft.id);
        if (transferred.length) await input.onWorkspaceAttachmentsPrepared?.(transferred);

        await input.beforeDispatch?.();
        dispatchStarted = true;
        const sendResponse = await fetch(
          `${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(draft.id)}/send`,
          { method: "POST", headers: graphHeaders(token) },
        );
        dispatchStatus = sendResponse.status;
        if (!sendResponse.ok) {
          throw new Error(`Graph draft send failed (${sendResponse.status}): ${await sendResponse.text()}`);
        }
        sentIdentity = { sourceGraphMessageId: draft.id, smtpMessageId: draft.internetMessageId, conversationId: draft.conversationId };
        // Delivery is already accepted. Metadata recovery must never turn it
        // into a retryable failure (and cause a second email).
        try {
          const identityResponse = await fetch(`${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(draft.id)}?$select=id,conversationId,internetMessageId`, { headers: draftHeaders });
          if (identityResponse.ok) {
            const identity = await identityResponse.json() as typeof draft;
            sentIdentity = {
              sourceGraphMessageId: identity.id ?? draft.id,
              smtpMessageId: identity.internetMessageId ?? draft.internetMessageId,
              conversationId: identity.conversationId ?? draft.conversationId,
            };
          }
        } catch (err) {
          logger.warn({ err, caseId }, "Email accepted; sent identity will be recovered from Sent Items");
        }
      } catch (error) {
        // The immutable ID can now refer to Sent Items, not an unsent draft.
        if (dispatchStarted) {
          if (!dispatchStatus || dispatchStatus >= 500) throw new Error("Microsoft did not confirm delivery. Check Sent Items before retrying; the email may have been sent.", { cause: error });
          throw Object.assign(error instanceof Error ? error : new Error(String(error)), { emailNotSent: true });
        }
        // A retry must not leave a completed or partially uploaded draft that
        // the agent could later send accidentally from Outlook.
        try {
          const cleanupResponse = await fetch(
            `${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(draft.id)}`,
            { method: "DELETE", headers: graphHeaders(token) },
          );
          if (!cleanupResponse.ok) {
            logger.warn({ status: cleanupResponse.status, draftId: draft.id }, "Graph failed to discard unsent attachment draft");
          }
        } catch (cleanupError) {
          logger.warn({ err: cleanupError, draftId: draft.id }, "Graph draft cleanup request failed");
        }
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { emailNotSent: true });
      }
    }

    return {
      ...sentIdentity,
      id: input.caseMessageId ?? `graph-sent-${Date.now()}`,
      from: senderEmail,
      fromEmail: senderEmail,
      direction: "outbound",
      timestamp: new Date().toLocaleString("en-US", {
        month: "short", day: "numeric", year: "numeric",
        hour: "numeric", minute: "2-digit",
      }),
      subject,
      body: input.bodyHtml ? sanitizeEmailHtml(input.bodyHtml) : input.body,
      isRead: true,
      ...(input.originalAttachments?.length || input.fileAttachments?.length
        ? {
            hasAttachment: true,
            attachments: [
              ...(input.originalAttachments ?? []).map(attachment => ({
                id: attachment.attachmentId,
                name: attachment.name ?? "Forwarded attachment",
                ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
                source: "email" as const,
                emailId: attachment.sourceMessageId,
              })),
              ...(input.fileAttachments ?? []).map(attachment => ({
                id: attachment.id,
                name: attachment.name,
                sizeBytes: attachment.sizeBytes,
                ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
                source: "upload" as const,
              })),
            ],
          }
        : {}),
    };
  }

  async markRead(caseId: string, userEmail?: string): Promise<void> {
    if (!userEmail) return;
    const messages = await this.listMessages(caseId, userEmail);
    const token = await getGraphToken();
    if (!token) return;

    await Promise.all(
      messages
        .filter(m => !m.isRead && m.direction === "inbound")
        .map(m =>
          fetch(`${GRAPH_BASE}/users/${userEmail}/messages/${m.id}`, {
            method: "PATCH",
            headers: graphHeaders(token),
            body: JSON.stringify({ isRead: true }),
          }).catch(err => logger.warn({ err, messageId: m.id }, "Graph markRead failed")),
        ),
    );
  }
}

// ---------------------------------------------------------------------------
// Active provider singleton
// ---------------------------------------------------------------------------

let activeEmailProvider: EmailProvider = new MockEmailProvider();

export function getEmailProvider(): EmailProvider {
  return activeEmailProvider;
}

export function setEmailProvider(provider: EmailProvider): void {
  activeEmailProvider = provider;
}

/**
 * Activate the Graph provider if credentials are present; otherwise
 * keep the mock provider. Returns which provider is now active.
 */
export function activateGraphEmailIfConfigured(): "graph" | "mock" {
  const creds = readGraphCredentials();
  if (creds.ok) {
    activeEmailProvider = new GraphEmailProvider();
    logger.info("Graph email provider activated");
    return "graph";
  }
  logger.info(
    { missing: (creds as { ok: false; missing: string[] }).missing },
    "Graph credentials absent — using mock email provider",
  );
  return "mock";
}
