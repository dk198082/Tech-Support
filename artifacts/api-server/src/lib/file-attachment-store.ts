import { randomUUID } from "node:crypto";
import { getD365CrmPool } from "./d365crm-db.js";
import { logger } from "./logger.js";

export type FileAttachmentEntityType =
  | "case"
  | "kb_article"
  | "email_attachment"
  | "signature_image";

export type FileAttachmentStatus = "pending" | "ready" | "archived";

export interface FileAttachmentPointer {
  id: string;
  entityType: FileAttachmentEntityType;
  entityId: string;
  storageKey: string;
  originalFilename: string;
  contentType: string;
  sizeBytes: number;
  sha256?: string;
  uploadedBy: string;
  uploadedAt: string;
  status: FileAttachmentStatus;
}

interface FileAttachmentRow {
  id: string;
  entity_type: FileAttachmentEntityType;
  entity_id: string;
  storage_key: string;
  original_filename: string;
  content_type: string;
  size_bytes: string | number;
  sha256: string | null;
  uploaded_by: string;
  uploaded_at: string | Date;
  status: FileAttachmentStatus;
}

const memoryPointers = new Map<string, FileAttachmentPointer>();

function rowToPointer(row: FileAttachmentRow): FileAttachmentPointer {
  const uploadedAt = row.uploaded_at instanceof Date
    ? row.uploaded_at.toISOString()
    : String(row.uploaded_at);
  return {
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    storageKey: row.storage_key,
    originalFilename: row.original_filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    ...(row.sha256 ? { sha256: row.sha256 } : {}),
    uploadedBy: row.uploaded_by,
    uploadedAt,
    status: row.status,
  };
}

export async function createFileAttachmentPointer(input: {
  id?: string;
  entityType: FileAttachmentEntityType;
  entityId: string;
  storageKey: string;
  originalFilename: string;
  contentType: string;
  sizeBytes: number;
  sha256?: string;
  uploadedBy: string;
  uploadedAt?: string;
  status?: FileAttachmentStatus;
}): Promise<FileAttachmentPointer> {
  const id = input.id ?? randomUUID();
  const status: FileAttachmentStatus = input.status ?? "pending";
  const uploadedAt = input.uploadedAt ?? new Date().toISOString();
  const pool = getD365CrmPool();

  if (pool) {
    const result = await pool.query<FileAttachmentRow>(
      `INSERT INTO crm.techdesk_file_attachments
         (id, entity_type, entity_id, storage_key, original_filename, content_type, size_bytes, sha256, uploaded_by, uploaded_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11)
       ON CONFLICT (id) DO UPDATE SET
         storage_key = EXCLUDED.storage_key,
         size_bytes = EXCLUDED.size_bytes,
         sha256 = COALESCE(EXCLUDED.sha256, crm.techdesk_file_attachments.sha256),
         status = EXCLUDED.status,
         updated_at = NOW()
       RETURNING *`,
      [
        id,
        input.entityType,
        input.entityId,
        input.storageKey,
        input.originalFilename,
        input.contentType || "application/octet-stream",
        input.sizeBytes,
        input.sha256 ?? null,
        input.uploadedBy,
        uploadedAt,
        status,
      ],
    );
    return rowToPointer(result.rows[0]);
  }

  const pointer: FileAttachmentPointer = {
    id,
    entityType: input.entityType,
    entityId: input.entityId,
    storageKey: input.storageKey,
    originalFilename: input.originalFilename,
    contentType: input.contentType || "application/octet-stream",
    sizeBytes: input.sizeBytes,
    ...(input.sha256 ? { sha256: input.sha256 } : {}),
    uploadedBy: input.uploadedBy,
    uploadedAt,
    status,
  };
  memoryPointers.set(pointer.id, pointer);
  return pointer;
}

/**
 * Best-effort mirror helper used by existing case/email/signature stores so
 * the unified pointer table tracks every file without breaking unit tests
 * that stub only the legacy table queries.
 */
export async function syncFileAttachmentPointerBestEffort(
  input: Parameters<typeof createFileAttachmentPointer>[0],
): Promise<void> {
  try {
    await createFileAttachmentPointer(input);
  } catch (err) {
    logger.debug({ err, entityType: input.entityType, entityId: input.entityId }, "Could not mirror file attachment pointer");
  }
}

export async function getFileAttachmentPointer(
  entityType: FileAttachmentEntityType,
  entityId: string,
  id: string,
  includePending = false,
): Promise<FileAttachmentPointer | undefined> {
  const pool = getD365CrmPool();
  if (pool) {
    const result = await pool.query<FileAttachmentRow>(
      `SELECT * FROM crm.techdesk_file_attachments
       WHERE entity_type = $1 AND entity_id = $2 AND id = $3
         ${includePending ? "AND status IN ('pending', 'ready')" : "AND status = 'ready'"}
       LIMIT 1`,
      [entityType, entityId, id],
    );
    return result.rows[0] ? rowToPointer(result.rows[0]) : undefined;
  }

  const pointer = memoryPointers.get(id);
  if (!pointer || pointer.entityType !== entityType || pointer.entityId !== entityId) return undefined;
  if (!includePending && pointer.status !== "ready") return undefined;
  if (pointer.status === "archived") return undefined;
  return pointer;
}

export async function getFileAttachmentPointerById(
  id: string,
  entityType?: FileAttachmentEntityType,
): Promise<FileAttachmentPointer | undefined> {
  const pool = getD365CrmPool();
  if (pool) {
    const result = entityType
      ? await pool.query<FileAttachmentRow>(
          `SELECT * FROM crm.techdesk_file_attachments
           WHERE id = $1 AND entity_type = $2 AND status = 'ready'
           LIMIT 1`,
          [id, entityType],
        )
      : await pool.query<FileAttachmentRow>(
          `SELECT * FROM crm.techdesk_file_attachments
           WHERE id = $1 AND status = 'ready'
           LIMIT 1`,
          [id],
        );
    return result.rows[0] ? rowToPointer(result.rows[0]) : undefined;
  }

  const pointer = memoryPointers.get(id);
  if (!pointer || pointer.status !== "ready") return undefined;
  if (entityType && pointer.entityType !== entityType) return undefined;
  return pointer;
}

export async function completeFileAttachmentPointer(
  entityType: FileAttachmentEntityType,
  entityId: string,
  id: string,
  sha256?: string,
): Promise<FileAttachmentPointer | undefined> {
  const pool = getD365CrmPool();
  if (pool) {
    const result = await pool.query<FileAttachmentRow>(
      `UPDATE crm.techdesk_file_attachments
       SET status = 'ready',
           sha256 = COALESCE($4, sha256),
           updated_at = NOW()
       WHERE entity_type = $1 AND entity_id = $2 AND id = $3 AND status = 'pending'
       RETURNING *`,
      [entityType, entityId, id, sha256 ?? null],
    );
    return result.rows[0] ? rowToPointer(result.rows[0]) : undefined;
  }

  const pointer = memoryPointers.get(id);
  if (!pointer || pointer.entityType !== entityType || pointer.entityId !== entityId || pointer.status !== "pending") {
    return undefined;
  }
  const updated: FileAttachmentPointer = {
    ...pointer,
    status: "ready",
    ...(sha256 ? { sha256 } : {}),
  };
  memoryPointers.set(id, updated);
  return updated;
}

export async function listFileAttachmentPointers(
  entityType: FileAttachmentEntityType,
  entityId: string,
): Promise<FileAttachmentPointer[]> {
  const pool = getD365CrmPool();
  if (pool) {
    const result = await pool.query<FileAttachmentRow>(
      `SELECT * FROM crm.techdesk_file_attachments
       WHERE entity_type = $1 AND entity_id = $2 AND status = 'ready'
       ORDER BY uploaded_at DESC`,
      [entityType, entityId],
    );
    return result.rows.map(rowToPointer);
  }

  return [...memoryPointers.values()]
    .filter(p => p.entityType === entityType && p.entityId === entityId && p.status === "ready")
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

/**
 * Soft-archives a file pointer (never hard-deletes the underlying blob).
 */
export async function archiveFileAttachmentPointer(
  entityType: FileAttachmentEntityType,
  entityId: string,
  id: string,
): Promise<boolean> {
  const pool = getD365CrmPool();
  if (pool) {
    const result = await pool.query(
      `UPDATE crm.techdesk_file_attachments
       SET status = 'archived', updated_at = NOW()
       WHERE entity_type = $1 AND entity_id = $2 AND id = $3 AND status <> 'archived'`,
      [entityType, entityId, id],
    );
    return (result.rowCount ?? 0) > 0;
  }

  const pointer = memoryPointers.get(id);
  if (!pointer || pointer.entityType !== entityType || pointer.entityId !== entityId || pointer.status === "archived") {
    return false;
  }
  memoryPointers.set(id, { ...pointer, status: "archived" });
  return true;
}

export function __resetFileAttachmentPointersForTests(): void {
  memoryPointers.clear();
}
