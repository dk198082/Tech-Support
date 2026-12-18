import { getD365CrmPool } from "./d365crm-db.js";
import {
  createCaseEmailAttachmentObjectPath,
  fetchCaseFile,
  storeCaseFile,
  storeCaseFileStream,
} from "./case-file-storage.js";
import { syncFileAttachmentPointerBestEffort } from "./file-attachment-store.js";
import { logger } from "./logger.js";
import { getGraphToken } from "./graph-client.js";
import { getSupportMailboxEmail, LEGACY_SUPPORT_MAILBOX } from "./support-mailbox.js";

export type EmailAttachmentAvailability = "available" | "recoverable" | "unavailable";

export interface CaseEmailAttachmentRecord {
  caseId: string;
  graphMessageId: string;
  attachmentId: string;
  name: string;
  sizeBytes?: number;
  contentType: string;
  objectPath?: string;
  availability: EmailAttachmentAvailability;
  lastRecoveryError?: string;
}

const memory = new Map<string, CaseEmailAttachmentRecord>();
// Recovery accounting is store-internal, not part of the attachment API.
const memoryRecoveryAttempts = new Map<string, number>();
const key = (caseId: string, messageId: string, attachmentId: string) =>
  `${caseId}\0${messageId}\0${attachmentId}`;

export function isServerOwnedEmailMailbox(mailboxEmail: string): boolean {
  const normalized = mailboxEmail.trim().toLowerCase();
  return [
    getSupportMailboxEmail(),
    LEGACY_SUPPORT_MAILBOX,
  ].some(candidate => candidate?.trim().toLowerCase() === normalized);
}

function fromRow(row: Record<string, unknown>): CaseEmailAttachmentRecord {
  return {
    caseId: String(row["case_id"]),
    graphMessageId: String(row["graph_message_id"]),
    attachmentId: String(row["attachment_id"]),
    name: String(row["name"]),
    ...(row["size_bytes"] !== null && row["size_bytes"] !== undefined
      ? { sizeBytes: Number(row["size_bytes"]) }
      : {}),
    contentType: String(row["content_type"] ?? "application/octet-stream"),
    ...(row["object_path"] ? { objectPath: String(row["object_path"]) } : {}),
    availability: String(row["status"]) as EmailAttachmentAvailability,
    ...(row["last_recovery_error"] ? { lastRecoveryError: String(row["last_recovery_error"]) } : {}),
  };
}

export async function ensureEmailAttachmentRecord(input: Omit<CaseEmailAttachmentRecord, "availability">): Promise<CaseEmailAttachmentRecord> {
  const pool = getD365CrmPool();
  if (pool) {
    const result = await pool.query(
      `INSERT INTO crm.techdesk_case_email_attachment_files
         (case_id, graph_message_id, attachment_id, name, size_bytes, content_type, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'recoverable')
       ON CONFLICT (case_id, graph_message_id, attachment_id) DO UPDATE SET
         name = EXCLUDED.name,
         size_bytes = COALESCE(EXCLUDED.size_bytes, crm.techdesk_case_email_attachment_files.size_bytes),
         content_type = EXCLUDED.content_type
       RETURNING *`,
      [input.caseId, input.graphMessageId, input.attachmentId, input.name, input.sizeBytes ?? null, input.contentType],
    );
    return fromRow(result.rows[0] as Record<string, unknown>);
  }
  const recordKey = key(input.caseId, input.graphMessageId, input.attachmentId);
  const existing = memory.get(recordKey);
  if (existing?.availability === "available") return existing;
  const record: CaseEmailAttachmentRecord = {
    ...existing,
    ...input,
    sizeBytes: input.sizeBytes ?? existing?.sizeBytes,
    availability: existing?.availability ?? "recoverable",
  };
  memory.set(recordKey, record);
  return record;
}

export async function getEmailAttachmentRecord(
  caseId: string,
  messageIds: string[],
  attachmentId: string,
): Promise<CaseEmailAttachmentRecord | undefined> {
  const pool = getD365CrmPool();
  if (pool) {
    const result = await pool.query(
      `SELECT * FROM crm.techdesk_case_email_attachment_files
       WHERE case_id = $1 AND graph_message_id = ANY($2::text[]) AND attachment_id = $3
       ORDER BY CASE WHEN status = 'available' THEN 0 ELSE 1 END LIMIT 1`,
      [caseId, messageIds, attachmentId],
    );
    return result.rows[0] ? fromRow(result.rows[0] as Record<string, unknown>) : undefined;
  }
  let fallback: CaseEmailAttachmentRecord | undefined;
  for (const messageId of messageIds) {
    const found = memory.get(key(caseId, messageId, attachmentId));
    if (found?.availability === "available") return found;
    fallback ??= found;
  }
  return fallback;
}

export async function listEmailAttachmentRecords(caseId: string): Promise<CaseEmailAttachmentRecord[]> {
  const pool = getD365CrmPool();
  if (pool) {
    try {
      const result = await pool.query(
        `SELECT * FROM crm.techdesk_case_email_attachment_files WHERE case_id = $1`,
        [caseId],
      );
      return result.rows.map(row => fromRow(row as Record<string, unknown>));
    } catch (error) {
      // Startup requests and rolling deployments can briefly race the
      // idempotent migration. Message snapshots remain readable while the
      // durable-file table catches up.
      logger.warn({ error, caseId }, "Email attachment durability metadata is temporarily unavailable");
    }
  }
  return [...memory.values()].filter(record => record.caseId === caseId);
}

export async function persistEmailAttachmentBytes(
  metadata: Omit<CaseEmailAttachmentRecord, "availability" | "objectPath" | "lastRecoveryError">,
  content: Buffer,
): Promise<CaseEmailAttachmentRecord> {
  await ensureEmailAttachmentRecord(metadata);
  const objectPath = createCaseEmailAttachmentObjectPath();
  const stored = await storeCaseFile(objectPath, content, metadata.contentType);
  return markArchivedAttachment(metadata, objectPath, content.length, stored?.sha256);
}

async function markArchivedAttachment(
  metadata: Omit<CaseEmailAttachmentRecord, "availability" | "objectPath" | "lastRecoveryError">,
  objectPath: string, sizeBytes: number, sha256?: string,
): Promise<CaseEmailAttachmentRecord> {
  const pool = getD365CrmPool();
  if (pool) {
    const result = await pool.query(
      `UPDATE crm.techdesk_case_email_attachment_files
       SET object_path = $4, status = 'available', size_bytes = $5,
           sha256 = COALESCE($6, sha256),
           last_recovery_error = NULL, recovery_attempts = 0,
           archived_at = NOW(), updated_at = NOW()
       WHERE case_id = $1 AND graph_message_id = $2 AND attachment_id = $3
       RETURNING *`,
      [metadata.caseId, metadata.graphMessageId, metadata.attachmentId, objectPath, sizeBytes, sha256 ?? null],
    );
    const row = result.rows[0] as Record<string, unknown>;
    const record = fromRow(row);
    await syncFileAttachmentPointerBestEffort({
      id: typeof row["id"] === "string" && row["id"]
        ? `email-att-${row["id"]}`
        : `email-att-${metadata.caseId}:${metadata.graphMessageId}:${metadata.attachmentId}`,
      entityType: "email_attachment",
      entityId: `${metadata.caseId}:${metadata.graphMessageId}:${metadata.attachmentId}`,
      storageKey: objectPath,
      originalFilename: metadata.name,
      contentType: metadata.contentType,
      sizeBytes,
      ...(sha256 ? { sha256 } : {}),
      uploadedBy: "system",
      status: "ready",
    });
    return record;
  }
  const record = {
    ...metadata, sizeBytes, objectPath,
    availability: "available" as const,
  };
  const recordKey = key(metadata.caseId, metadata.graphMessageId, metadata.attachmentId);
  memory.set(recordKey, record);
  memoryRecoveryAttempts.delete(recordKey);
  return record;
}

export async function recordEmailAttachmentFailure(
  metadata: Omit<CaseEmailAttachmentRecord, "availability" | "objectPath" | "lastRecoveryError">,
  error: unknown,
  permanentlyUnavailable = false,
): Promise<void> {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
  try {
    await ensureEmailAttachmentRecord(metadata);
    const pool = getD365CrmPool();
    if (pool) {
      await pool.query(
        `UPDATE crm.techdesk_case_email_attachment_files
         SET status = CASE
               WHEN $4::boolean = TRUE AND recovery_attempts + 1 >= 3 THEN 'unavailable'
               ELSE 'recoverable'
             END,
             last_recovery_error = $5,
             recovery_attempts = CASE
               WHEN $4::boolean = TRUE THEN recovery_attempts + 1
               ELSE 0
             END,
             updated_at = NOW()
         WHERE case_id = $1 AND graph_message_id = $2 AND attachment_id = $3
           AND status <> 'available'`,
        [metadata.caseId, metadata.graphMessageId, metadata.attachmentId, permanentlyUnavailable, message],
      );
      return;
    }
  } catch (storeError) {
    logger.warn({ storeError, caseId: metadata.caseId }, "Could not persist email attachment recovery state");
  }
  const recordKey = key(metadata.caseId, metadata.graphMessageId, metadata.attachmentId);
  // Re-read after the awaits: another recovery may have archived the file.
  const existing = memory.get(recordKey);
  // A late Graph failure must not invalidate bytes already archived.
  if (existing?.availability === "available") return;
  const recoveryAttempts = permanentlyUnavailable ? (memoryRecoveryAttempts.get(recordKey) ?? 0) + 1 : 0;
  memoryRecoveryAttempts.set(recordKey, recoveryAttempts);
  memory.set(recordKey, {
    ...existing,
    ...metadata,
    availability: permanentlyUnavailable && recoveryAttempts >= 3 ? "unavailable" : "recoverable",
    lastRecoveryError: message,
  });
}

export async function fetchArchivedEmailAttachment(record: CaseEmailAttachmentRecord): Promise<Response | null> {
  if (record.availability !== "available" || !record.objectPath) return null;
  const response = await fetchCaseFile(record.objectPath);
  if (!response.ok) {
    logger.warn({ status: response.status, caseId: record.caseId, attachmentId: record.attachmentId }, "Archived email attachment fetch failed");
    return null;
  }
  return response;
}

export async function archiveGraphEmailAttachments(input: {
  caseId: string;
  graphMessageId: string;
  archiveMessageId?: string;
  graphOwner: string;
  token: string;
  attachments: Array<{ id: string; name: string; sizeBytes?: number; contentType?: string }>;
  recoveryMessage?: { subject: string; fromEmail: string; timestamp: string };
  throwOnFailure?: boolean;
  /** Accepted streamed files use raw bytes, not Graph's base64 JSON response. */
  streamFiles?: boolean;
}): Promise<void> {
  let firstFailure: Error | null = null;
  for (const attachment of input.attachments) {
    const metadata = {
      caseId: input.caseId,
      graphMessageId: input.archiveMessageId ?? input.graphMessageId,
      attachmentId: attachment.id,
      name: attachment.name,
      ...(attachment.sizeBytes !== undefined ? { sizeBytes: attachment.sizeBytes } : {}),
      contentType: attachment.contentType ?? "application/octet-stream",
    };
    try {
      const existing = await getEmailAttachmentRecord(input.caseId, [metadata.graphMessageId], attachment.id);
      if (existing?.availability === "available") continue;
      if (input.streamFiles || (attachment.sizeBytes ?? 0) >= 3 * 1024 * 1024) {
        if (!Number.isSafeInteger(attachment.sizeBytes) || attachment.sizeBytes! < 0 || attachment.sizeBytes! > 150 * 1024 * 1024) {
          throw new Error("Email attachment archive size is unavailable or exceeds 150 MB");
        }
        await ensureEmailAttachmentRecord(metadata);
        const response = await fetch(
          `https://graph.microsoft.com/v1.0/${input.graphOwner}/messages/${encodeURIComponent(input.graphMessageId)}/attachments/${encodeURIComponent(attachment.id)}/$value`,
          { headers: { Authorization: `Bearer ${input.token}`, Prefer: 'IdType="ImmutableId"' },
            signal: AbortSignal.timeout(10 * 60_000), redirect: "error" },
        );
        if (!response.ok || !response.body) throw new Error(`Microsoft attachment fetch failed (${response.status})`);
        const objectPath = createCaseEmailAttachmentObjectPath();
        const streamed = await storeCaseFileStream(objectPath, response.body, attachment.sizeBytes!, metadata.contentType);
        await markArchivedAttachment(metadata, objectPath, attachment.sizeBytes!, streamed?.sha256);
        continue;
      }
      let attachmentUrl = `https://graph.microsoft.com/v1.0/${input.graphOwner}/messages/${encodeURIComponent(input.graphMessageId)}/attachments/${encodeURIComponent(attachment.id)}`;
      let response = await fetch(
        attachmentUrl,
        { headers: { Authorization: `Bearer ${input.token}` }, signal: AbortSignal.timeout(30_000) },
      );
      if (response.status === 404 && input.recoveryMessage) {
        const search = encodeURIComponent(`"${input.recoveryMessage.subject.replace(/"/g, '\\"')}"`);
        const candidatesResponse = await fetch(
          `https://graph.microsoft.com/v1.0/${input.graphOwner}/messages?$search=${search}&$top=25&$select=id,subject,from,sender,receivedDateTime,sentDateTime`,
          { headers: { Authorization: `Bearer ${input.token}`, ConsistencyLevel: "eventual" } },
        );
        if (candidatesResponse.ok) {
          const candidates = await candidatesResponse.json() as { value?: Array<Record<string, unknown>> };
          const expectedTime = Date.parse(input.recoveryMessage.timestamp);
          const ordered = (candidates.value ?? []).flatMap(candidate => {
            const sender = (candidate["sender"] as Record<string, unknown> | undefined)?.["emailAddress"] as Record<string, unknown> | undefined;
            const from = (candidate["from"] as Record<string, unknown> | undefined)?.["emailAddress"] as Record<string, unknown> | undefined;
            const address = String(sender?.["address"] ?? from?.["address"] ?? "").toLowerCase();
            const candidateId = typeof candidate["id"] === "string" ? candidate["id"] : "";
            const candidateTime = Date.parse(String(candidate["receivedDateTime"] ?? candidate["sentDateTime"] ?? ""));
            if (!candidateId || String(candidate["subject"] ?? "") !== input.recoveryMessage!.subject) return [];
            if (input.recoveryMessage!.fromEmail && address !== input.recoveryMessage!.fromEmail.toLowerCase()) return [];
            return [{ candidateId, distance: Number.isFinite(expectedTime) && Number.isFinite(candidateTime) ? Math.abs(expectedTime - candidateTime) : Number.MAX_SAFE_INTEGER }];
          }).sort((a, b) => a.distance - b.distance);
          for (const candidate of ordered) {
            if (candidate.distance > 5 * 60_000) continue;
            const listResponse = await fetch(
              `https://graph.microsoft.com/v1.0/${input.graphOwner}/messages/${encodeURIComponent(candidate.candidateId)}/attachments?$select=id,name,size,contentType`,
              { headers: { Authorization: `Bearer ${input.token}` } },
            );
            if (!listResponse.ok) continue;
            const list = await listResponse.json() as { value?: Array<{ id?: string; name?: string; size?: number; contentType?: string }> };
            const match = list.value?.find(item =>
              item.name === attachment.name
              && (attachment.sizeBytes === undefined || item.size === attachment.sizeBytes)
              && (!attachment.contentType || item.contentType === attachment.contentType)
            );
            if (!match?.id) continue;
            attachmentUrl = `https://graph.microsoft.com/v1.0/${input.graphOwner}/messages/${encodeURIComponent(candidate.candidateId)}/attachments/${encodeURIComponent(match.id)}`;
            response = await fetch(attachmentUrl, { headers: { Authorization: `Bearer ${input.token}` } });
            if (response.ok) break;
          }
        }
      }
      if (!response.ok) throw new Error(`Microsoft attachment fetch failed (${response.status})`);
      const body = await response.json() as { contentBytes?: string; contentType?: string; name?: string };
      let content: Buffer;
      let contentType = body.contentType ?? metadata.contentType;
      if (body.contentBytes) {
        content = Buffer.from(body.contentBytes, "base64");
      } else {
        const valueResponse = await fetch(`${attachmentUrl}/$value`, {
          headers: { Authorization: `Bearer ${input.token}` },
          signal: AbortSignal.timeout(60_000),
        });
        if (!valueResponse.ok) throw new Error(`Microsoft attachment content fetch failed (${valueResponse.status})`);
        content = Buffer.from(await valueResponse.arrayBuffer());
        contentType = valueResponse.headers.get("content-type") ?? contentType;
      }
      await persistEmailAttachmentBytes({
        ...metadata,
        name: body.name ?? metadata.name,
        contentType,
      }, content);
    } catch (error) {
      if (!firstFailure) firstFailure = error instanceof Error ? error : new Error(String(error));
      const permanentlyUnavailable = error instanceof Error
        && /Microsoft attachment fetch failed \(404\)/.test(error.message);
      await recordEmailAttachmentFailure(metadata, error, permanentlyUnavailable);
      logger.warn({ err: error, caseId: input.caseId, attachmentId: attachment.id }, "Email attachment remains recoverable from Microsoft");
    }
  }
  if (input.throwOnFailure && firstFailure) throw firstFailure;
}

/**
 * Idempotently archives legacy attachment snapshots in small batches. Existing
 * available objects are skipped, so startup interruption and reruns are safe.
 */
export async function runEmailAttachmentBackfill(): Promise<void> {
  const pool = getD365CrmPool();
  const token = await getGraphToken();
  if (!pool || !token) return;
  const result = await pool.query(
    `SELECT e.case_id, e.graph_message_id, e.mailbox_email, e.message_snapshot
     FROM crm.techdesk_case_email_attachments e
     WHERE e.message_snapshot IS NOT NULL
       AND e.message_snapshot->>'sharedDeliveryState' IS DISTINCT FROM 'pending'
       AND EXISTS (
         SELECT 1
         FROM jsonb_array_elements(COALESCE(e.message_snapshot->'attachments', '[]'::jsonb)) a
         WHERE NOT EXISTS (
           SELECT 1 FROM crm.techdesk_case_email_attachment_files f
           WHERE f.case_id = e.case_id
             AND f.graph_message_id = e.graph_message_id
             AND f.attachment_id = a->>'id'
             AND f.status IN ('available', 'unavailable')
         )
       )
     ORDER BY e.attached_at ASC`,
  );
  const rows = result.rows.filter(row =>
    isServerOwnedEmailMailbox(String((row as Record<string, unknown>)["mailbox_email"])),
  );
  let cursor = 0;
  const workers = Array.from({ length: 3 }, async () => {
    while (cursor < rows.length) {
      const row = rows[cursor++] as Record<string, unknown>;
      const snapshot = typeof row["message_snapshot"] === "string"
        ? JSON.parse(row["message_snapshot"]) as Record<string, unknown>
        : row["message_snapshot"] as Record<string, unknown>;
      if (snapshot?.["sharedDeliveryState"] === "pending") continue;
      const attachments = Array.isArray(snapshot?.["attachments"])
        ? snapshot["attachments"].flatMap(value => {
          const item = value as Record<string, unknown>;
          return typeof item["id"] === "string" && typeof item["name"] === "string"
            ? [{
              id: item["id"],
              name: item["name"],
              ...(typeof item["sizeBytes"] === "number" ? { sizeBytes: item["sizeBytes"] } : {}),
              ...(typeof item["contentType"] === "string" ? { contentType: item["contentType"] } : {}),
            }]
            : [];
        })
        : [];
      await archiveGraphEmailAttachments({
        caseId: String(row["case_id"]),
        graphMessageId: typeof snapshot?.["sourceGraphMessageId"] === "string"
          ? snapshot["sourceGraphMessageId"] : String(row["graph_message_id"]),
        archiveMessageId: String(row["graph_message_id"]),
        graphOwner: `users/${encodeURIComponent(String(row["mailbox_email"]))}`,
        token,
        attachments,
        ...(typeof snapshot?.["sourceGraphMessageId"] === "string" ? { streamFiles: true } : {}),
        recoveryMessage: {
          subject: typeof snapshot?.["subject"] === "string" ? snapshot["subject"] : "",
          fromEmail: typeof snapshot?.["fromEmail"] === "string" ? snapshot["fromEmail"] : "",
          timestamp: typeof snapshot?.["timestamp"] === "string" ? snapshot["timestamp"] : "",
        },
      });
    }
  });
  await Promise.all(workers);
  logger.info({ messages: rows.length }, "Legacy case email attachment backfill completed");
}

let backfillTimer: NodeJS.Timeout | null = null;

export function startEmailAttachmentBackfillJob(intervalMs = 5 * 60_000): void {
  if (backfillTimer) return;
  backfillTimer = setInterval(() => {
    runEmailAttachmentBackfill().catch(error => {
      logger.warn({ err: error }, "Scheduled case email attachment backfill failed");
    });
  }, intervalMs);
  backfillTimer.unref();
}

export function __resetEmailAttachmentStoreForTests(): void {
  memory.clear();
  memoryRecoveryAttempts.clear();
}