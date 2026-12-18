/**
 * email-triage-store.ts
 *
 * Persistent queue for emails awaiting human triage.
 *
 * When the poller receives a new email from the shared Tech Support mailbox it writes
 * a row here with status="pending" instead of immediately creating a case.
 * The triage agent then:
 *   - Accepts  → processInboundEmail is called, row updated to "accepted"
 *   - Rejects  → Graph message moved to Deleted Items, row updated to "rejected"
 *
 * Table: crm.email_triage_queue
 */

import { getD365CrmPool } from "./d365crm-db.js";
import { getGraphToken, GRAPH_BASE } from "./graph-client.js";
import { logger } from "./logger.js";
import type { InboundEmailMessage } from "./email-case-intake.js";
import { buildEmailPreview } from "./email-preview.js";
import { findMessagesMissingFromInbox } from "./graph-inbox-sync.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";

const SCHEMA = "crm";
const TABLE  = `${SCHEMA}.email_triage_queue`;
const INTAKE_MAILBOX = getSupportMailboxEmail();

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TriageItem {
  id: number;
  graphMessageId: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  receivedAt: string;
  bodyPreview: string;
  bodyHtml: string;
  hasAttachments: boolean;
  isRead: boolean;
  status: "pending" | "accepted" | "rejected";
  caseId: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

function rowToItem(row: Record<string, unknown>): TriageItem {
  return {
    id:             row["id"] as number,
    graphMessageId: row["graph_message_id"] as string,
    fromEmail:      row["from_email"] as string,
    fromName:       row["from_name"] as string,
    subject:        row["subject"] as string,
    receivedAt:     row["received_at"] as string,
    bodyPreview:    row["body_preview"] as string,
    bodyHtml:       row["body_html"] as string,
    hasAttachments: Boolean(row["has_attachments"]),
    isRead:         Boolean(row["is_read"]),
    status:         row["status"] as TriageItem["status"],
    caseId:         (row["case_id"] as string | null) ?? null,
    createdAt:      row["created_at"] as string,
  };
}

// ---------------------------------------------------------------------------
// Table bootstrap
// ---------------------------------------------------------------------------

/**
 * Ensure the triage queue table exists.  Called once on server startup.
 */
export async function ensureTriageTable(): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id               SERIAL PRIMARY KEY,
        graph_message_id TEXT UNIQUE NOT NULL,
        from_email       TEXT NOT NULL DEFAULT '',
        from_name        TEXT NOT NULL DEFAULT '',
        subject          TEXT NOT NULL DEFAULT '',
        received_at      TEXT NOT NULL DEFAULT '',
        body_preview     TEXT NOT NULL DEFAULT '',
        body_html        TEXT NOT NULL DEFAULT '',
         has_attachments  BOOLEAN NOT NULL DEFAULT FALSE,
         is_read          BOOLEAN NOT NULL DEFAULT FALSE,
        status           TEXT NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending','accepted','rejected')),
        case_id          TEXT NULL,
        created_at       TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'Mon DD, YYYY HH12:MI AM')
      )
    `);
    await client.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS has_attachments BOOLEAN NOT NULL DEFAULT FALSE`);
    await client.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT FALSE`);
    const pending = await client.query<{ id: number; body_html: string; body_preview: string }>(
      `SELECT id, body_html, body_preview FROM ${TABLE} WHERE status = 'pending'`,
    );
    for (const row of pending.rows) {
      if (!row.body_html) continue;
      const preview = buildEmailPreview(row.body_html);
      if (preview !== row.body_preview) {
        await client.query(
          `UPDATE ${TABLE} SET body_preview = $1 WHERE id = $2 AND status = 'pending'`,
          [preview, row.id],
        );
      }
    }
    logger.info("email-triage-store: table ensured");
  } catch (err) {
    logger.warn({ err }, "email-triage-store: could not ensure table");
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Write operations
// ---------------------------------------------------------------------------

/**
 * Insert an email into the triage queue.
 * Silently no-ops on duplicate (graph_message_id UNIQUE constraint).
 */
export async function insertTriageItem(msg: InboundEmailMessage): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) {
    logger.warn("email-triage-store: no DB pool — cannot queue triage item");
    return;
  }

  const bodyPreview = buildEmailPreview(msg.body);

  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO ${TABLE}
         (graph_message_id, from_email, from_name, subject, received_at, body_preview, body_html, has_attachments, is_read)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (graph_message_id) DO UPDATE
         SET has_attachments = EXCLUDED.has_attachments,
             is_read = EXCLUDED.is_read
         WHERE ${TABLE}.status = 'pending'`,
      [msg.id, msg.fromEmail, msg.from, msg.subject, msg.receivedAt, bodyPreview, msg.body, msg.hasAttachments, msg.isRead ?? false],
    );
    logger.info({ graphMessageId: msg.id, from: msg.fromEmail, subject: msg.subject },
      "email-triage-store: queued email for triage");
  } catch (err) {
    logger.warn({ err, graphMessageId: msg.id }, "email-triage-store: failed to insert triage item");
  } finally {
    client.release();
  }
}

/**
 * Mark a triage item as accepted and record the resulting caseId.
 */
export async function acceptTriageItem(id: number, caseId: string): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE ${TABLE} SET status = 'accepted', case_id = $1 WHERE id = $2`,
      [caseId, id],
    );
  } finally {
    client.release();
  }
}

/**
 * Mark a triage item as rejected.
 * The database row changes only after Graph confirms the message moved to
 * Deleted Items, keeping Outlook and the cockpit inbox in sync.
 */
export async function rejectTriageItem(id: number, graphMessageId: string): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;

  const token = await getGraphToken();
  if (!token) throw new Error("Microsoft could not delete this email. It remains in the inbox.");

  const encoded = encodeURIComponent(INTAKE_MAILBOX);
  const url = `${GRAPH_BASE}/users/${encoded}/messages/${encodeURIComponent(graphMessageId)}/move`;
  const res = await fetch(url, {
    method:  "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body:    JSON.stringify({ destinationId: "deleteditems" }),
  });
  if (!res.ok) {
    const text = await res.text();
    logger.warn({ status: res.status, body: text.slice(0, 200), graphMessageId },
      "email-triage-store: Graph move-to-deleted failed");
    throw new Error("Microsoft could not delete this email. It remains in the inbox.");
  }
  logger.info({ graphMessageId }, "email-triage-store: Graph message moved to Deleted Items");

  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE ${TABLE} SET status = 'rejected' WHERE id = $1`,
      [id],
    );
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Read operations
// ---------------------------------------------------------------------------

/** Return all pending triage items, newest first. */
export async function listPendingTriageItems(): Promise<TriageItem[]> {
  const pool = getD365CrmPool();
  if (!pool) return [];
  const client = await pool.connect();
  let items: TriageItem[];
  try {
    const result = await client.query(
      `SELECT * FROM ${TABLE} WHERE status = 'pending' ORDER BY id DESC`,
    );
    items = result.rows.map(r => rowToItem(r as Record<string, unknown>));
  } catch (err) {
    logger.warn({ err }, "email-triage-store: listPendingTriageItems failed");
    return [];
  } finally {
    client.release();
  }

  const token = await getGraphToken();
  if (!token || items.length === 0) return items;

  const metadataByMessageId = new Map<string, { hasAttachments?: boolean; isRead?: boolean }>();
  const missingIds = await findMessagesMissingFromInbox(
    token,
    INTAKE_MAILBOX,
    items.map(item => item.graphMessageId),
    (graphMessageId, metadata) => {
      metadataByMessageId.set(graphMessageId, metadata);
    },
  );
  const refreshedItems = items.map(item => {
    const metadata = metadataByMessageId.get(item.graphMessageId);
    if (!metadata) return item;
    return {
      ...item,
      ...(metadata.hasAttachments !== undefined ? { hasAttachments: metadata.hasAttachments } : {}),
      ...(metadata.isRead !== undefined ? { isRead: metadata.isRead } : {}),
    };
  });
  const metadataUpdates = refreshedItems.filter((item, index) =>
    item.hasAttachments !== items[index]?.hasAttachments ||
    item.isRead !== items[index]?.isRead,
  );
  if (missingIds.size === 0 && metadataUpdates.length === 0) return refreshedItems;

  const updateClient = await pool.connect();
  try {
    for (const graphMessageId of missingIds) {
      await updateClient.query(
        `UPDATE ${TABLE} SET status = 'rejected'
         WHERE graph_message_id = $1 AND status = 'pending'`,
        [graphMessageId],
      );
    }
    for (const item of metadataUpdates) {
      await updateClient.query(
        `UPDATE ${TABLE} SET has_attachments = $1, is_read = $2
          WHERE graph_message_id = $3 AND status = 'pending'`,
        [item.hasAttachments, item.isRead, item.graphMessageId],
      );
    }
  } finally {
    updateClient.release();
  }
  return refreshedItems.filter(item => !missingIds.has(item.graphMessageId));
}

/** Map a mailbox page's Graph IDs to pending triage row IDs without reconciling the full queue. */
export async function getPendingTriageIdsByGraphIds(graphMessageIds: string[]): Promise<Map<string, number>> {
  if (graphMessageIds.length === 0) return new Map();
  const pool = getD365CrmPool();
  if (!pool) return new Map();
  const client = await pool.connect();
  try {
    const result = await client.query<{ graph_message_id: string; id: number }>(
      `SELECT graph_message_id, id FROM ${TABLE}
       WHERE status = 'pending' AND graph_message_id = ANY($1::text[])`,
      [graphMessageIds],
    );
    return new Map(result.rows.map(row => [row.graph_message_id, row.id]));
  } catch (err) {
    logger.warn({ err }, "email-triage-store: pending mailbox page lookup failed");
    return new Map();
  } finally {
    client.release();
  }
}

/** Map mailbox messages that already created cases to their case IDs. */
export async function getTriageCaseIdsByGraphIds(graphMessageIds: string[]): Promise<Map<string, string>> {
  if (graphMessageIds.length === 0) return new Map();
  const pool = getD365CrmPool();
  if (!pool) return new Map();
  const client = await pool.connect();
  try {
    const result = await client.query<{ graph_message_id: string; case_id: string }>(
      `SELECT graph_message_id, case_id FROM ${TABLE}
       WHERE status = 'accepted' AND case_id IS NOT NULL
         AND graph_message_id = ANY($1::text[])`,
      [graphMessageIds],
    );
    return new Map(result.rows.map(row => [row.graph_message_id, row.case_id]));
  } finally {
    client.release();
  }
}

/** Return the graph_message_id values already in the queue (any status). */
export async function getQueuedGraphMessageIds(): Promise<Set<string>> {
  const pool = getD365CrmPool();
  if (!pool) return new Set();
  const client = await pool.connect();
  try {
    const result = await client.query<{ graph_message_id: string }>(
      `SELECT graph_message_id FROM ${TABLE}`,
    );
    return new Set(result.rows.map(r => r.graph_message_id));
  } catch {
    return new Set();
  } finally {
    client.release();
  }
}

/** Look up a triage item by its row ID. */
export async function getTriageItemById(id: number): Promise<TriageItem | null> {
  const pool = getD365CrmPool();
  if (!pool) return null;
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT * FROM ${TABLE} WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? rowToItem(row as Record<string, unknown>) : null;
  } finally {
    client.release();
  }
}
