/**
 * Storage and Graph calls for manually attached emails.
 *
 * Attachment records are stored in crm.techdesk_case_email_attachments when
 * the D365CRM pool is available; otherwise kept in a process-lifetime
 * in-memory store.  Browse uses Microsoft Graph when credentials are present
 * or returns hardcoded demo messages in mock mode.
 */

import type { EmailMessage } from "@workspace/api-zod";
import { getD365CrmPool, type PoolClient } from "./d365crm-db.js";
import { getGraphToken, GRAPH_BASE } from "./graph-client.js";
import { normalizeGraphMessage } from "./email-store.js";
import { logger } from "./logger.js";
import { listEmailAttachmentRecords, isServerOwnedEmailMailbox } from "./case-email-attachment-store.js";
import { EMAIL_LINK_CANDIDATES_SQL, type EmailLinkIdentities } from "./email-link-candidates.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AttachRecord {
  id: string;
  caseId: string;
  graphMessageId: string;
  mailboxEmail: string;
  attachedBy: string;
  attachedAt: string;
  /** Normalized message snapshot captured at attach time. Survives Graph message moves. */
  snapshot?: EmailMessage;
}

/**
 * Resolve a case-owned email by its durable Graph ID or an older snapshot ID.
 * Personal-folder snapshots historically captured a mailbox-scoped intake key
 * even though graphMessageId held the authoritative source message identity.
 */
export function findAttachRecordByMessageId(
  records: AttachRecord[],
  messageId: string,
): AttachRecord | undefined {
  return records.find(record =>
    (record.snapshot as EmailMessage & { sharedDeliveryState?: string } | undefined)?.sharedDeliveryState !== "pending" &&
    (record.graphMessageId === messageId || record.snapshot?.id === messageId),
  );
}

// ---------------------------------------------------------------------------
// Message preview cache — populated by browse so mock-mode attachments round-trip
// ---------------------------------------------------------------------------

const messageCache = new Map<string, EmailMessage>();

export function cacheMessage(msg: EmailMessage): void {
  messageCache.set(msg.id, msg);
}

/** Return a cached message by Graph ID — used by the attach route to pass snapshots. */
export function getCachedMessage(graphMessageId: string): EmailMessage | undefined {
  return messageCache.get(graphMessageId);
}

// ---------------------------------------------------------------------------
// In-memory attachment store (fallback when no DB)
// ---------------------------------------------------------------------------

const memoryStore = new Map<string, AttachRecord[]>(); // keyed by caseId

/** Reset all in-memory state — for use in tests only. */
export function __resetStoreForTests(): void {
  memoryStore.clear();
  messageCache.clear();
}

function memList(caseId: string): AttachRecord[] {
  if (!memoryStore.has(caseId)) memoryStore.set(caseId, []);
  return memoryStore.get(caseId)!;
}

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

interface AttachRow {
  id: string;
  case_id: string;
  graph_message_id: string;
  mailbox_email: string;
  attached_by: string;
  attached_at: string;
  /**
   * Snapshot of the EmailMessage at attach time.
   * Postgres JSONB → pg driver returns a parsed object; TEXT fallback (legacy) returns a string.
   * May be absent in rows predating this column.
   */
  message_snapshot?: string | Record<string, unknown> | null;
}

function rowToRecord(row: AttachRow): AttachRecord {
  let snapshot: EmailMessage | undefined;
  if (row.message_snapshot) {
    try {
      snapshot = typeof row.message_snapshot === "string"
        ? JSON.parse(row.message_snapshot) as EmailMessage
        : row.message_snapshot as unknown as EmailMessage;
    } catch { /* ignore malformed snapshot */ }
  }
  return {
    id: row.id,
    caseId: row.case_id,
    graphMessageId: row.graph_message_id,
    mailboxEmail: row.mailbox_email,
    attachedBy: row.attached_by,
    attachedAt: row.attached_at,
    snapshot,
  };
}

// ---------------------------------------------------------------------------
// Public store API
// ---------------------------------------------------------------------------

/**
 * Upsert an attachment record. Idempotent: re-attaching the same message to the
 * same case silently returns the existing record.
 *
 * The caller should pass `snapshot` (the normalized EmailMessage captured at
 * browse time) so the record is durable against Graph message moves.
 */
export async function upsertAttachment(
  record: Omit<AttachRecord, "id">,
  existingClient?: PoolClient,
): Promise<AttachRecord> {
  const snapshotJson = record.snapshot ? JSON.stringify(record.snapshot) : null;

  const pool = getD365CrmPool();
  if (pool || existingClient) {
    const client = existingClient ?? await pool!.connect();
    try {
      // message_snapshot column is provisioned by MIGRATION_SQL at startup.
      // Cast the JSON string to JSONB so Postgres stores it typed.
      const result = await client.query<AttachRow>(
        `INSERT INTO crm.techdesk_case_email_attachments
           (id, case_id, graph_message_id, mailbox_email, attached_by, attached_at, message_snapshot)
         VALUES (gen_random_uuid()::TEXT, $1, $2, $3, $4, $5, $6::JSONB)
         ON CONFLICT (case_id, graph_message_id) DO UPDATE
           SET attached_by       = EXCLUDED.attached_by,
               message_snapshot  = COALESCE(EXCLUDED.message_snapshot, crm.techdesk_case_email_attachments.message_snapshot)
         RETURNING *`,
        [
          record.caseId,
          record.graphMessageId,
          record.mailboxEmail,
          record.attachedBy,
          record.attachedAt,
          snapshotJson,
        ],
      );
      return rowToRecord(result.rows[0]);
    } finally {
      if (!existingClient) client.release();
    }
  }

  // In-memory fallback
  const records = memList(record.caseId);
  const existing = records.find(r => r.graphMessageId === record.graphMessageId);
  if (existing) {
    existing.snapshot = record.snapshot ?? existing.snapshot;
    existing.attachedBy = record.attachedBy;
    return existing;
  }
  const newRecord: AttachRecord = { ...record, id: `attach-${Date.now()}-${Math.random().toString(36).slice(2)}` };
  records.push(newRecord);
  return newRecord;
}

export async function getAttachRecords(caseId: string, existingClient?: PoolClient): Promise<AttachRecord[]> {
  const pool = getD365CrmPool();
  if (pool || existingClient) {
    const client = existingClient ?? await pool!.connect();
    try {
      const result = await client.query<AttachRow>(
        `SELECT * FROM crm.techdesk_case_email_attachments WHERE case_id = $1`,
        [caseId],
      );
      return result.rows.map(rowToRecord);
    } finally {
      if (!existingClient) client.release();
    }
  }
  return memList(caseId).slice();
}

/** Resolve durable case associations for a mailbox page. */
export type EmailLinkAnchor = {
  caseId: string;
  mailboxEmail: string;
  graphMessageId: string;
  snapshot?: Partial<EmailMessage> & {
    conversationId?: string;
    smtpMessageId?: string;
    sourceGraphMessageId?: string;
    sharedDeliveryState?: string;
  };
};

/** Read only association metadata, never all archived bodies for a mailbox. */
export async function getEmailLinkAnchors(mailboxEmail: string, smtpIds: string[], caseIds: string[], identities: EmailLinkIdentities, existingClient?: PoolClient): Promise<EmailLinkAnchor[]> {
  const pool = getD365CrmPool();
  if (!pool && !existingClient) return [...memoryStore.values()].flat().filter(record =>
    record.mailboxEmail.toLowerCase() === mailboxEmail.toLowerCase()
      && ([record.graphMessageId, record.snapshot?.id, (record.snapshot as EmailLinkAnchor["snapshot"])?.sourceGraphMessageId]
        .some(id => !!id && identities.messageIds.includes(id))
        || identities.conversationIds.includes((record.snapshot as EmailLinkAnchor["snapshot"])?.conversationId ?? ""))
      || caseIds.includes(record.caseId)
      || smtpIds.includes((record.snapshot as EmailLinkAnchor["snapshot"])?.smtpMessageId ?? ""));
  const result = await (existingClient ?? pool!).query<{
    case_id: string; mailbox_email: string; graph_message_id: string; snapshot: EmailLinkAnchor["snapshot"];
  }>(
    EMAIL_LINK_CANDIDATES_SQL,
    [mailboxEmail, smtpIds, caseIds, identities.messageIds, identities.conversationIds],
  );
  return result.rows.map(row => ({
    caseId: row.case_id, mailboxEmail: row.mailbox_email,
    graphMessageId: row.graph_message_id, snapshot: row.snapshot,
  }));
}

export async function getAttachedCaseIdsByGraphIds(graphMessageIds: string[]): Promise<Map<string, string>> {
  if (graphMessageIds.length === 0) return new Map();
  const pool = getD365CrmPool();
  if (pool) {
    const client = await pool.connect();
    try {
      const result = await client.query<{ graph_message_id: string; case_id: string }>(
        `SELECT DISTINCT ON (graph_message_id) graph_message_id, case_id FROM (
           SELECT graph_message_id, case_id, attached_at
           FROM crm.techdesk_case_email_attachments WHERE graph_message_id = ANY($1::text[])
           UNION ALL
           SELECT message_snapshot->>'sourceGraphMessageId' AS graph_message_id, case_id, attached_at
           FROM crm.techdesk_case_email_attachments WHERE message_snapshot->>'sourceGraphMessageId' = ANY($1::text[])
         ) associations ORDER BY graph_message_id, attached_at DESC`,
        [graphMessageIds],
      );
      return new Map(result.rows.map(row => [row.graph_message_id, row.case_id]));
    } finally {
      client.release();
    }
  }
  const wanted = new Set(graphMessageIds);
  const associations = new Map<string, string>();
  for (const [caseId, records] of memoryStore) {
    for (const record of records) {
      if (wanted.has(record.graphMessageId)) associations.set(record.graphMessageId, caseId);
    }
  }
  return associations;
}

// ---------------------------------------------------------------------------
// Graph: fetch a single message by ID
// ---------------------------------------------------------------------------

function graphHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId", outlook.body-content-type="html"' };
}

async function fetchGraphMessageById(
  messageId: string,
  mailboxEmail: string,
  token: string,
  graphOwner = `users/${encodeURIComponent(mailboxEmail)}`,
): Promise<(EmailMessage & { source: "attached" }) | null> {
  // Attaching an email creates a durable full-body snapshot. Mailbox and case
  // list endpoints can return previews without weakening that snapshot.
  const select = "id,subject,from,sender,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isRead,hasAttachments,body,bodyPreview,conversationId,internetMessageId";
  const expand = "$expand=attachments($select=id,name,size,contentType)";
  // Encode both mailboxEmail and messageId as opaque path components to prevent
  // dot-segment traversal (e.g. ../../other-user) escaping the resolved mailbox.
  const url = `${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(messageId)}?$select=${select}&${expand}`;
  try {
    const res = await fetch(url, { headers: graphHeaders(token) });
    if (!res.ok) {
      logger.warn({ status: res.status, messageId, mailboxEmail }, "Graph fetchGraphMessageById failed");
      return null;
    }
    const gm = (await res.json()) as Record<string, unknown>;
    const normalized = normalizeGraphMessage(gm, "inbound");
    const normAny = normalized as unknown as Record<string, unknown>;
    delete normAny["__isoTime"];
    return { ...normalized, source: "attached" as const };
  } catch (err) {
    logger.warn({ err, messageId }, "Graph fetchGraphMessageById error");
    return null;
  }
}

/**
 * Resolve a full message snapshot at attach time. Live callers must provide
 * the server-resolved token/owner; cache fallback is reserved for mock mode.
 */
export async function fetchMessageSnapshot(opts: {
  messageId: string;
  mailboxEmail: string;
  accessToken?: string;
  graphOwner?: string;
}): Promise<EmailMessage | undefined> {
  if (opts.accessToken) {
    return await fetchGraphMessageById(
      opts.messageId,
      opts.mailboxEmail,
      opts.accessToken,
      opts.graphOwner,
    ) ?? undefined;
  }
  const token = await getGraphToken();
  if (!token) return getCachedMessage(opts.messageId);
  return await fetchGraphMessageById(opts.messageId, opts.mailboxEmail, token, opts.graphOwner) ?? undefined;
}

function asAttachedMessage(
  message: EmailMessage,
  mailboxEmail: string,
  sourceMessageId: string,
): EmailMessage & { source: "attached" } {
  const isMailbox = (address: string) => address.trim().toLowerCase() === mailboxEmail.trim().toLowerCase();
  return {
    ...message,
    id: (message as EmailMessage & { sharedCaseMessageId?: string }).sharedCaseMessageId ?? sourceMessageId,
    // The mailbox that received the message is the agent/shared support
    // identity. Never include it in a Reply All draft.
    toRecipients: message.toRecipients?.filter(recipient => !isMailbox(recipient.address)),
    ccRecipients: message.ccRecipients?.filter(recipient => !isMailbox(recipient.address)),
    attachments: message.attachments?.map(attachment => ({
      ...attachment,
      emailId: sourceMessageId,
    })),
    source: "attached" as const,
  };
}

/**
 * Fetch all attached emails for a case. Content is resolved in priority order:
 *   1. Persisted snapshot stored at attach time (durable; survives Graph message moves)
 *   2. Process-level message cache (populated by browse in the same session)
 *   3. Live Graph fetch (fallback only — requires token and message still accessible)
 *   4. Minimal placeholder (last resort — logged as a warning)
 *
 * Priority 1 ensures content is always available regardless of Graph availability.
 */
export async function getAttachedEmails(
  caseId: string,
): Promise<(EmailMessage & { source: "attached" })[]> {
  const records = (await getAttachRecords(caseId)).filter(record =>
    (record.snapshot as EmailMessage & { sharedDeliveryState?: string } | undefined)?.sharedDeliveryState !== "pending",
  );
  if (records.length === 0) return [];

  const [token, archivedAttachments] = await Promise.all([
    records.some(record => isServerOwnedEmailMailbox(record.mailboxEmail) &&
      (!record.snapshot || (record.snapshot.hasAttachment && !record.snapshot.attachments?.length)))
      ? getGraphToken()
      : Promise.resolve(null),
    listEmailAttachmentRecords(caseId),
  ]);
  const availability = new Map(
    archivedAttachments.map(record => [
      `${record.graphMessageId}\0${record.attachmentId}`,
      record.availability,
    ]),
  );

  const results = await Promise.all(
    records.map(async (record) => {
      // 1. Persisted snapshot — captured at attach time; durable across Graph message moves
      if (record.snapshot) {
        // Older snapshots can retain hasAttachment without the individual Graph
        // attachment records. Refresh only that missing metadata while the
        // original message remains available, so replies can safely reuse it.
        if (record.snapshot.hasAttachment && !record.snapshot.attachments?.length && token && isServerOwnedEmailMailbox(record.mailboxEmail)) {
          const live = await fetchGraphMessageById(record.graphMessageId, record.mailboxEmail, token);
          if (live?.attachments?.length) {
            return asAttachedMessage({
              ...record.snapshot,
              attachments: live.attachments,
              toRecipients: live.toRecipients,
              ccRecipients: live.ccRecipients,
            }, record.mailboxEmail, record.graphMessageId);
          }
        }
        const attached = asAttachedMessage(record.snapshot, record.mailboxEmail, record.graphMessageId);
        attached.attachments = attached.attachments?.map(item => ({
          ...item,
          availability: availability.get(`${record.graphMessageId}\0${item.id}`) ?? "recoverable",
        }));
        return attached;
      }

      // 2. Process-level message cache (mock mode or same-session browse)
      const cached = messageCache.get(record.graphMessageId);
      if (cached) {
        if (cached.hasAttachment && !cached.attachments?.length && token && isServerOwnedEmailMailbox(record.mailboxEmail)) {
          const live = await fetchGraphMessageById(record.graphMessageId, record.mailboxEmail, token);
          if (live?.attachments?.length) {
            return asAttachedMessage({
              ...cached,
              attachments: live.attachments,
              toRecipients: live.toRecipients,
              ccRecipients: live.ccRecipients,
            }, record.mailboxEmail, record.graphMessageId);
          }
        }
        return asAttachedMessage(cached, record.mailboxEmail, record.graphMessageId);
      }

      // 3. Live Graph fetch (token required; message must still be accessible)
      if (token && isServerOwnedEmailMailbox(record.mailboxEmail)) {
        const live = await fetchGraphMessageById(record.graphMessageId, record.mailboxEmail, token);
        if (live) return asAttachedMessage(live, record.mailboxEmail, record.graphMessageId);
      }

      // 4. Placeholder — log a warning so ops can investigate
      logger.warn(
        { caseId, graphMessageId: record.graphMessageId },
        "Attached email content unavailable — no snapshot, no cache, Graph not reachable",
      );
      return {
        id: record.graphMessageId,
        from: record.mailboxEmail,
        fromEmail: record.mailboxEmail,
        direction: "inbound" as const,
        timestamp: record.attachedAt,
        subject: "(Attached email)",
        body: "Email content unavailable.",
        isRead: true,
        source: "attached" as const,
      };
    }),
  );

  const seen = new Set<string>();
  return results.filter((m): m is EmailMessage & { source: "attached" } => {
    if (!m) return false;
    const key = (m as EmailMessage & { smtpMessageId?: string }).smtpMessageId ?? m.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Graph: browse an inbox
// ---------------------------------------------------------------------------

const MOCK_BROWSE_MESSAGES: (EmailMessage & { source: "attached" })[] = [
  {
    id: "mock-browse-1",
    from: "David Chen",
    fromEmail: "dchen@acmecorp.com",
    direction: "inbound",
    timestamp: "Today 10:14 AM",
    subject: "Intermittent network drops on production cluster",
    body: "Hi team,\n\nWe've been seeing sporadic network drops on our primary production cluster since last Tuesday. The issue happens roughly every 4 hours and takes about 2 minutes to recover. Could someone look into this urgently?\n\nDavid Chen\nAcme Corp IT",
    isRead: false,
    hasAttachment: false,
    source: "attached",
  },
  {
    id: "mock-browse-2",
    from: "Maria Santos",
    fromEmail: "msantos@betasystems.com",
    direction: "inbound",
    timestamp: "Yesterday 3:45 PM",
    subject: "License key not accepted after renewal",
    body: "Hello,\n\nWe renewed our license last week but the portal still shows expired. We've tried re-entering the key three times with no luck.\n\nPlease help us resolve this.\n\nMaria Santos\nBeta Systems",
    isRead: true,
    hasAttachment: false,
    source: "attached",
  },
  {
    id: "mock-browse-3",
    from: "Tom Richardson",
    fromEmail: "trichardson@novacorp.io",
    direction: "inbound",
    timestamp: "Aug 8, 2026 11:22 AM",
    subject: "Performance degradation after latest update",
    body: "Since the v4.2 update last Friday, our dashboards take 30+ seconds to load. Before the update they were under 3 seconds. We have 50 users affected. I've attached a performance trace.\n\nTom Richardson\nNovaCorp",
    isRead: true,
    hasAttachment: true,
    source: "attached",
  },
  {
    id: "mock-browse-4",
    from: "Priya Nair",
    fromEmail: "pnair@globaltech.com",
    direction: "inbound",
    timestamp: "Aug 7, 2026 9:05 AM",
    subject: "Cannot export reports to PDF",
    body: "The report export feature stopped working yesterday. When I click Export → PDF nothing happens. No error message, just silence. This is blocking our weekly reporting.\n\nPriya Nair\nGlobal Tech",
    isRead: true,
    hasAttachment: false,
    source: "attached",
  },
  {
    id: "mock-browse-5",
    from: "James O'Brien",
    fromEmail: "jobrien@midwestmanuf.com",
    direction: "inbound",
    timestamp: "Aug 6, 2026 2:30 PM",
    subject: "Backup job failing silently",
    body: "Our nightly backup job appears to complete successfully in the UI but backup files aren't being created. We discovered this when we tried to restore yesterday.\n\nJames O'Brien\nMidwest Manufacturing",
    isRead: true,
    hasAttachment: true,
    source: "attached",
  },
  {
    id: "mock-browse-6",
    from: "Keiko Yamamoto",
    fromEmail: "kyamamoto@techsol.jp",
    direction: "inbound",
    timestamp: "Aug 5, 2026 7:15 AM",
    subject: "Two-factor authentication not sending SMS",
    body: "Since yesterday afternoon, none of our users are receiving SMS codes for two-factor authentication. We're completely locked out of the admin portal.\n\nKeiko Yamamoto\nTechSol Japan",
    isRead: true,
    hasAttachment: false,
    source: "attached",
  },
];

/**
 * Browse a mailbox inbox for recent messages.
 * In mock mode (no Graph token) returns hardcoded demo messages.
 */
export async function browseInbox(opts: {
  mailboxEmail: string;
  query?: string;
  accessToken?: string;
  graphOwner?: string;
}): Promise<(EmailMessage & { source: "attached" })[]> {
  const { mailboxEmail, query } = opts;
  const token = opts.accessToken ?? await getGraphToken();

  if (!token) {
    // Mock mode: pre-cache the demo messages so attach round-trips work
    MOCK_BROWSE_MESSAGES.forEach(m => cacheMessage(m));
    const q = query?.toLowerCase().trim();
    if (!q) return MOCK_BROWSE_MESSAGES;
    return MOCK_BROWSE_MESSAGES.filter(
      m =>
        m.subject.toLowerCase().includes(q) ||
        m.from.toLowerCase().includes(q) ||
        m.fromEmail.toLowerCase().includes(q),
    );
  }

  // Live Graph browse
  // Note: $search and $orderby are mutually exclusive on the messages endpoint;
  // use $search (with ConsistencyLevel: eventual) when a query is provided,
  // otherwise use $orderby for chronological order.
  // We select the full body (not just bodyPreview) and expand attachments so
  // that the message cache contains complete content — ensuring attached emails
  // render with their full body and attachment list in the case thread.
  const select = "id,subject,from,sender,toRecipients,ccRecipients,receivedDateTime,isRead,hasAttachments,body";
  const expand = "$expand=attachments($select=id,name,size,contentType)";
  const isSearch = Boolean(query?.trim());
  let url: string;
  const fetchHeaders: Record<string, string> = { ...graphHeaders(token) };

  // Encode mailboxEmail as an opaque path component to prevent traversal attacks.
  const graphOwner = opts.graphOwner ?? `users/${encodeURIComponent(mailboxEmail)}`;

  if (isSearch) {
    // Graph $search requires ConsistencyLevel: eventual and is incompatible with $orderby
    url = `${GRAPH_BASE}/${graphOwner}/mailFolders/inbox/messages?$top=30&$select=${select}&${expand}&$search=${encodeURIComponent(`"${query!.trim()}"`) }`;
    fetchHeaders["ConsistencyLevel"] = "eventual";
  } else {
    url = `${GRAPH_BASE}/${graphOwner}/mailFolders/inbox/messages?$top=30&$select=${select}&${expand}&$orderby=receivedDateTime desc`;
  }

  try {
    const res = await fetch(url, { headers: fetchHeaders });
    if (!res.ok) {
      logger.warn({ status: res.status, mailboxEmail }, "Graph browseInbox failed");
      return [];
    }
    const data = (await res.json()) as { value: Record<string, unknown>[] };
    return (data.value ?? []).map(gm => {
      const normalized = normalizeGraphMessage(gm, "inbound");
      const normAny = normalized as unknown as Record<string, unknown>;
      delete normAny["__isoTime"];
      const msg = { ...normalized, source: "attached" as const };
      cacheMessage(msg);
      return msg;
    });
  } catch (err) {
    logger.warn({ err, mailboxEmail }, "Graph browseInbox error");
    return [];
  }
}
