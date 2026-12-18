import { getD365CrmPool } from "./d365crm-db.js";
import { getDelegatedTokenState } from "./microsoft-auth.js";
import { GRAPH_BASE } from "./graph-client.js";
import { logger } from "./logger.js";
import { buildEmailPreview } from "./email-preview.js";
import { findMessagesMissingFromInbox } from "./graph-inbox-sync.js";
import { ensurePersonalMailboxSubscription } from "./teams-subscriptions.js";

const SCHEMA = "crm";
const TABLE = `${SCHEMA}.personal_email_triage_queue`;

export interface PersonalTriageItem {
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
  status: "pending" | "processing" | "accepted" | "rejected";
  caseId: string | null;
  createdAt: string;
}

export class PersonalMailboxError extends Error {
  constructor(
    message: string,
    readonly code: "not_connected" | "reconnect_required" | "mail_permission_required" | "mailbox_unavailable",
  ) {
    super(message);
  }
}

function graphHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Prefer: 'IdType="ImmutableId"',
  };
}

function toItem(row: Record<string, unknown>): PersonalTriageItem {
  return {
    id: row["id"] as number,
    graphMessageId: row["graph_message_id"] as string,
    fromEmail: row["from_email"] as string,
    fromName: row["from_name"] as string,
    subject: row["subject"] as string,
    receivedAt: row["received_at"] as string,
    bodyPreview: row["body_preview"] as string,
    bodyHtml: row["body_html"] as string,
    hasAttachments: Boolean(row["has_attachments"]),
    isRead: Boolean(row["is_read"]),
    status: row["status"] as PersonalTriageItem["status"],
    caseId: (row["case_id"] as string | null) ?? null,
    createdAt: row["created_at"] as string,
  };
}

export async function ensurePersonalTriageTable(): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id SERIAL PRIMARY KEY,
        owner_agent_id TEXT NOT NULL,
        mailbox_email TEXT NOT NULL,
        graph_message_id TEXT NOT NULL,
        from_email TEXT NOT NULL DEFAULT '',
        from_name TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        received_at TEXT NOT NULL DEFAULT '',
        body_preview TEXT NOT NULL DEFAULT '',
        body_html TEXT NOT NULL DEFAULT '',
        has_attachments BOOLEAN NOT NULL DEFAULT FALSE,
        is_read BOOLEAN NOT NULL DEFAULT FALSE,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'processing', 'accepted', 'rejected')),
        case_id TEXT NULL,
        created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'Mon DD, YYYY HH12:MI AM'),
        UNIQUE (owner_agent_id, graph_message_id)
      )
    `);
    await client.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS has_attachments BOOLEAN NOT NULL DEFAULT FALSE`);
    await client.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT FALSE`);
    await client.query(`CREATE INDEX IF NOT EXISTS personal_email_triage_owner_status_idx ON ${TABLE} (owner_agent_id, status, id DESC)`);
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
    logger.info("personal-email-triage-store: table ensured");
  } finally {
    client.release();
  }
}

export async function getPersonalMailboxConnection(agentId: string): Promise<{
  accessToken: string;
  mailboxEmail: string;
}> {
  const state = await getDelegatedTokenState(agentId);
  if (state.status === "none") {
    throw new PersonalMailboxError("Connect your Microsoft account to view your personal inbox.", "not_connected");
  }
  if (state.status === "reconnect_required") {
    throw new PersonalMailboxError("Reconnect your Microsoft account to continue using your personal inbox.", "reconnect_required");
  }
  if (!state.token.email) {
    throw new PersonalMailboxError("Microsoft did not return an email address for this account.", "mailbox_unavailable");
  }
  return { accessToken: state.token.accessToken, mailboxEmail: state.token.email };
}

/**
 * Confirm that a delegated token can access this agent's mailbox before
 * starting an action that would create a CRM case. A token can be valid and
 * refreshable while its Mail.ReadWrite consent has been revoked separately.
 */
export async function verifyPersonalMailboxAccess(accessToken: string): Promise<void> {
  const res = await fetch(`${GRAPH_BASE}/me/mailFolders/inbox?$select=id`, {
    headers: graphHeaders(accessToken),
  });
  if (res.ok) return;

  const body = await res.text();
  logger.warn({ status: res.status, body: body.slice(0, 200) }, "personal inbox access probe failed");
  if (res.status === 401 || res.status === 403) {
    throw new PersonalMailboxError(
      "Reconnect Microsoft and approve mailbox access to use personal inbox actions.",
      "mail_permission_required",
    );
  }
  throw new PersonalMailboxError("Microsoft could not verify your personal inbox. Please try again.", "mailbox_unavailable");
}

async function insertPendingItems(
  agentId: string,
  mailboxEmail: string,
  messages: Array<Record<string, unknown>>,
): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) throw new PersonalMailboxError("The personal inbox is temporarily unavailable.", "mailbox_unavailable");
  const client = await pool.connect();
  try {
    for (const message of messages) {
      const sender =
        ((message["sender"] as Record<string, unknown> | undefined)?.["emailAddress"] as Record<string, string> | undefined) ??
        ((message["from"] as Record<string, unknown> | undefined)?.["emailAddress"] as Record<string, string> | undefined);
      // Inbox synchronization deliberately stores metadata only.  Fetching an
      // entire body for every unread message is both expensive and unnecessary;
      // the body is loaded when the agent opens or promotes the message.
      const bodyHtml = "";
      const preview = typeof message["bodyPreview"] === "string"
        ? message["bodyPreview"]
        : "";
      await client.query(
        `INSERT INTO ${TABLE}
           (owner_agent_id, mailbox_email, graph_message_id, from_email, from_name, subject, received_at, body_preview, body_html, has_attachments, is_read)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (owner_agent_id, graph_message_id) DO UPDATE
           SET from_email = EXCLUDED.from_email,
               from_name = EXCLUDED.from_name,
               subject = EXCLUDED.subject,
               received_at = EXCLUDED.received_at,
               body_preview = EXCLUDED.body_preview,
                has_attachments = EXCLUDED.has_attachments,
                is_read = EXCLUDED.is_read
           WHERE ${TABLE}.status = 'pending'`,
        [
          agentId,
          mailboxEmail,
          String(message["id"] ?? ""),
          sender?.["address"] ?? "",
          sender?.["name"] ?? sender?.["address"] ?? "Unknown",
          String(message["subject"] ?? "(no subject)"),
          String(message["receivedDateTime"] ?? new Date().toISOString()),
          preview,
          bodyHtml,
            Boolean(message["hasAttachments"]),
            Boolean(message["isRead"]),
        ],
      );
    }
  } finally {
    client.release();
  }
}

async function getKnownPersonalMessageIds(agentId: string): Promise<Set<string>> {
  const pool = getD365CrmPool();
  if (!pool) throw new PersonalMailboxError("The personal inbox is temporarily unavailable.", "mailbox_unavailable");
  const client = await pool.connect();
  try {
    const result = await client.query<{ graph_message_id: string }>(
      `SELECT graph_message_id FROM ${TABLE} WHERE owner_agent_id = $1`,
      [agentId],
    );
    return new Set(result.rows.map(row => row.graph_message_id));
  } finally {
    client.release();
  }
}

async function fetchUnreadMessageMetadata(accessToken: string, agentId: string): Promise<Array<Record<string, unknown>>> {
   const select = "id,subject,from,sender,receivedDateTime,hasAttachments,isRead,bodyPreview";
  const url = `${GRAPH_BASE}/me/mailFolders/inbox/messages?$filter=isRead eq false&$select=${select}&$orderby=receivedDateTime desc&$top=50`;
  const res = await fetch(url, { headers: graphHeaders(accessToken) });
  if (!res.ok) {
    const body = await res.text();
    logger.warn({ agentId, status: res.status, body: body.slice(0, 200) }, "personal inbox Graph metadata fetch failed");
    if (res.status === 401 || res.status === 403) {
      throw new PersonalMailboxError("Reconnect Microsoft and approve mailbox access to view your personal inbox.", "mail_permission_required");
    }
    throw new PersonalMailboxError("Microsoft could not load your personal inbox. Please try again.", "mailbox_unavailable");
  }
  const data = (await res.json()) as { value?: Array<Record<string, unknown>> };
  return data.value ?? [];
}

async function fetchFullPersonalMessage(
  accessToken: string,
  agentId: string,
  graphMessageId: string,
): Promise<Record<string, unknown> | null> {
  const select = "id,body,bodyPreview";
  const url = `${GRAPH_BASE}/me/mailFolders/inbox/messages/${encodeURIComponent(graphMessageId)}?$select=${select}`;
  try {
    const res = await fetch(url, { headers: graphHeaders(accessToken) });
    if (res.status === 404) return null;
    if (!res.ok) {
      logger.warn({ agentId, graphMessageId, status: res.status }, "personal inbox full-message fetch failed");
      return null;
    }
    return (await res.json()) as Record<string, unknown>;
  } catch (err) {
    logger.warn({ err, agentId, graphMessageId }, "personal inbox full-message request failed");
    return null;
  }
}

export async function syncAndListPersonalTriage(agentId: string): Promise<{
  mailboxEmail: string;
  items: PersonalTriageItem[];
}> {
  const { accessToken, mailboxEmail } = await getPersonalMailboxConnection(agentId);
  // Notification subscriptions are an optimization only. Do not make inbox
  // loading depend on Graph accepting the optional webhook subscription.
  void ensurePersonalMailboxSubscription(agentId, mailboxEmail, accessToken);
  const [knownIds, unreadMetadata] = await Promise.all([
    getKnownPersonalMessageIds(agentId),
    fetchUnreadMessageMetadata(accessToken, agentId),
  ]);
  const newMessages = unreadMetadata
    .filter(message => {
      const messageId = String(message["id"] ?? "");
      return messageId && !knownIds.has(messageId);
    });
  await insertPendingItems(agentId, mailboxEmail, newMessages);

  const pool = getD365CrmPool();
  if (!pool) throw new PersonalMailboxError("The personal inbox is temporarily unavailable.", "mailbox_unavailable");
  const client = await pool.connect();
  let items: PersonalTriageItem[];
  try {
    const result = await client.query(
      `SELECT * FROM ${TABLE} WHERE owner_agent_id = $1 AND status = 'pending' ORDER BY id DESC`,
      [agentId],
    );
    items = result.rows.map(row => toItem(row as Record<string, unknown>));
  } finally {
    client.release();
  }

  const metadataByMessageId = new Map<string, { hasAttachments?: boolean; isRead?: boolean }>();
  const missingIds = await findMessagesMissingFromInbox(
    accessToken,
    null,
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
  if (missingIds.size === 0 && metadataUpdates.length === 0) return { mailboxEmail, items: refreshedItems };

  const updateClient = await pool.connect();
  try {
    for (const graphMessageId of missingIds) {
      await updateClient.query(
        `UPDATE ${TABLE} SET status = 'rejected'
         WHERE owner_agent_id = $1 AND graph_message_id = $2 AND status = 'pending'`,
        [agentId, graphMessageId],
      );
    }
    for (const item of metadataUpdates) {
      await updateClient.query(
        `UPDATE ${TABLE} SET has_attachments = $1, is_read = $2
         WHERE owner_agent_id = $3 AND graph_message_id = $4 AND status = 'pending'`,
        [item.hasAttachments, item.isRead, agentId, item.graphMessageId],
      );
    }
  } finally {
    updateClient.release();
  }
  return {
    mailboxEmail,
    items: refreshedItems.filter(item => !missingIds.has(item.graphMessageId)),
  };
}

export async function getPersonalTriageItem(agentId: string, id: number): Promise<PersonalTriageItem | null> {
  const pool = getD365CrmPool();
  if (!pool) return null;
  const client = await pool.connect();
  try {
    const result = await client.query(`SELECT * FROM ${TABLE} WHERE id = $1 AND owner_agent_id = $2`, [id, agentId]);
    return result.rows[0] ? toItem(result.rows[0] as Record<string, unknown>) : null;
  } finally {
    client.release();
  }
}

/** Map one agent's mailbox page to pending triage rows without running a mailbox-wide sync. */
export async function getPendingPersonalTriageIdsByGraphIds(
  agentId: string,
  graphMessageIds: string[],
): Promise<Map<string, number>> {
  if (graphMessageIds.length === 0) return new Map();
  const pool = getD365CrmPool();
  if (!pool) return new Map();
  const client = await pool.connect();
  try {
    const result = await client.query<{ graph_message_id: string; id: number }>(
      `SELECT graph_message_id, id FROM ${TABLE}
       WHERE owner_agent_id = $1 AND status = 'pending'
         AND graph_message_id = ANY($2::text[])`,
      [agentId, graphMessageIds],
    );
    return new Map(result.rows.map(row => [row.graph_message_id, row.id]));
  } finally {
    client.release();
  }
}

export async function getPersonalTriageCaseIdsByGraphIds(
  agentId: string,
  graphMessageIds: string[],
): Promise<Map<string, string>> {
  if (graphMessageIds.length === 0) return new Map();
  const pool = getD365CrmPool();
  if (!pool) return new Map();
  const client = await pool.connect();
  try {
    const result = await client.query<{ graph_message_id: string; case_id: string }>(
      `SELECT graph_message_id, case_id FROM ${TABLE}
       WHERE owner_agent_id = $1 AND status = 'accepted' AND case_id IS NOT NULL
         AND graph_message_id = ANY($2::text[])`,
      [agentId, graphMessageIds],
    );
    return new Map(result.rows.map(row => [row.graph_message_id, row.case_id]));
  } finally {
    client.release();
  }
}

/** Fetch and persist an owner's message body only when it is actually needed. */
export async function loadPersonalTriageBody(
  agentId: string,
  id: number,
  accessToken: string,
): Promise<PersonalTriageItem | null> {
  const item = await getPersonalTriageItem(agentId, id);
  if (!item || item.bodyHtml) return item;
  const message = await fetchFullPersonalMessage(accessToken, agentId, item.graphMessageId);
  if (!message) return item;
  const bodyHtml = ((message["body"] as Record<string, unknown> | undefined)?.["content"] as string | undefined) ?? "";
  const bodyPreview = typeof message["bodyPreview"] === "string"
    ? message["bodyPreview"]
    : buildEmailPreview(bodyHtml);
  const pool = getD365CrmPool();
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query(
        `UPDATE ${TABLE} SET body_html = $1, body_preview = $2 WHERE id = $3 AND owner_agent_id = $4`,
        [bodyHtml, bodyPreview, id, agentId],
      );
    } finally {
      client.release();
    }
  }
  return { ...item, bodyHtml, bodyPreview };
}

export async function claimPersonalTriageItem(agentId: string, id: number): Promise<PersonalTriageItem | null> {
  const pool = getD365CrmPool();
  if (!pool) return null;
  const client = await pool.connect();
  try {
    const result = await client.query(
      `UPDATE ${TABLE} SET status = 'processing'
       WHERE id = $1 AND owner_agent_id = $2 AND status = 'pending'
       RETURNING *`,
      [id, agentId],
    );
    return result.rows[0] ? toItem(result.rows[0] as Record<string, unknown>) : null;
  } finally {
    client.release();
  }
}

export async function finishPersonalTriageItem(
  agentId: string,
  id: number,
  status: "accepted" | "rejected",
  caseId?: string,
): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE ${TABLE} SET status = $3, case_id = $4
       WHERE id = $1 AND owner_agent_id = $2 AND status = 'processing'`,
      [id, agentId, status, caseId ?? null],
    );
  } finally {
    client.release();
  }
}

export async function releasePersonalTriageItem(agentId: string, id: number): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE ${TABLE} SET status = 'pending' WHERE id = $1 AND owner_agent_id = $2 AND status = 'processing'`,
      [id, agentId],
    );
  } finally {
    client.release();
  }
}

export async function markPersonalMessageRead(accessToken: string, graphMessageId: string): Promise<void> {
  const res = await fetch(`${GRAPH_BASE}/me/messages/${encodeURIComponent(graphMessageId)}`, {
    method: "PATCH",
    headers: graphHeaders(accessToken),
    body: JSON.stringify({ isRead: true }),
  });
  if (!res.ok) logger.warn({ status: res.status, graphMessageId }, "personal inbox mark-read failed");
}

export async function movePersonalMessageToDeleted(accessToken: string, graphMessageId: string): Promise<void> {
  const res = await fetch(`${GRAPH_BASE}/me/messages/${encodeURIComponent(graphMessageId)}/move`, {
    method: "POST",
    headers: graphHeaders(accessToken),
    body: JSON.stringify({ destinationId: "deleteditems" }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Microsoft could not move this email to Deleted Items (${res.status}): ${body.slice(0, 200)}`);
  }
}