import { randomUUID } from "node:crypto";
import { getD365CrmPool } from "./d365crm-db.js";
import { syncFileAttachmentPointerBestEffort } from "./file-attachment-store.js";

export interface CaseFileAttachmentRecord {
  id: string;
  caseId: string;
  objectPath: string;
  name: string;
  sizeBytes: number;
  contentType: string;
  sha256?: string;
  uploadedBy: string;
  uploadedAt: string;
  status: "pending" | "ready";
}

interface CaseFileAttachmentRow {
  id: string;
  case_id: string;
  object_path: string;
  name: string;
  size_bytes: string | number;
  content_type: string;
  sha256?: string | null;
  uploaded_by: string;
  uploaded_at: string;
  status: "pending" | "ready";
}

const memoryStore = new Map<string, CaseFileAttachmentRecord>();

function rowToRecord(row: CaseFileAttachmentRow): CaseFileAttachmentRecord {
  return {
    id: row.id,
    caseId: row.case_id,
    objectPath: row.object_path,
    name: row.name,
    sizeBytes: Number(row.size_bytes),
    contentType: row.content_type,
    ...(row.sha256 ? { sha256: row.sha256 } : {}),
    uploadedBy: row.uploaded_by,
    uploadedAt: row.uploaded_at,
    status: row.status,
  };
}

export async function createPendingCaseFileAttachment(
  input: Omit<CaseFileAttachmentRecord, "id" | "status">,
): Promise<CaseFileAttachmentRecord> {
  const pool = getD365CrmPool();
  if (pool) {
    const client = await pool.connect();
    let record: CaseFileAttachmentRecord;
    try {
      const result = await client.query<CaseFileAttachmentRow>(
        `INSERT INTO crm.techdesk_case_file_attachments
           (case_id, object_path, name, size_bytes, content_type, uploaded_by, uploaded_at, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
         RETURNING *`,
        [input.caseId, input.objectPath, input.name, input.sizeBytes, input.contentType, input.uploadedBy, input.uploadedAt],
      );
      record = rowToRecord(result.rows[0]);
    } finally {
      client.release();
    }
    await syncFileAttachmentPointerBestEffort({
      id: record.id,
      entityType: "case",
      entityId: record.caseId,
      storageKey: record.objectPath,
      originalFilename: record.name,
      contentType: record.contentType,
      sizeBytes: record.sizeBytes,
      uploadedBy: record.uploadedBy,
      uploadedAt: record.uploadedAt,
      status: "pending",
    });
    return record;
  }

  const record: CaseFileAttachmentRecord = {
    ...input,
    id: randomUUID(),
    status: "pending",
  };
  memoryStore.set(record.id, record);
  await syncFileAttachmentPointerBestEffort({
    id: record.id,
    entityType: "case",
    entityId: record.caseId,
    storageKey: record.objectPath,
    originalFilename: record.name,
    contentType: record.contentType,
    sizeBytes: record.sizeBytes,
    uploadedBy: record.uploadedBy,
    uploadedAt: record.uploadedAt,
    status: "pending",
  });
  return record;
}

export async function getCaseFileAttachment(
  caseId: string,
  id: string,
  includePending = false,
): Promise<CaseFileAttachmentRecord | undefined> {
  const pool = getD365CrmPool();
  if (pool) {
    const client = await pool.connect();
    try {
      const result = await client.query<CaseFileAttachmentRow>(
        `SELECT * FROM crm.techdesk_case_file_attachments
         WHERE case_id = $1 AND id = $2 ${includePending ? "" : "AND status = 'ready'"}
         LIMIT 1`,
        [caseId, id],
      );
      return result.rows[0] ? rowToRecord(result.rows[0]) : undefined;
    } finally {
      client.release();
    }
  }
  const record = memoryStore.get(id);
  if (!record || record.caseId !== caseId || (!includePending && record.status !== "ready")) return undefined;
  return record;
}

export async function completeCaseFileAttachment(
  caseId: string,
  id: string,
  sha256?: string,
): Promise<CaseFileAttachmentRecord | undefined> {
  const pool = getD365CrmPool();
  if (pool) {
    const client = await pool.connect();
    let record: CaseFileAttachmentRecord | undefined;
    try {
      const result = await client.query<CaseFileAttachmentRow>(
        `UPDATE crm.techdesk_case_file_attachments
         SET status = 'ready', sha256 = COALESCE($3, sha256)
         WHERE case_id = $1 AND id = $2 AND status = 'pending'
         RETURNING *`,
        [caseId, id, sha256 ?? null],
      );
      record = result.rows[0] ? rowToRecord(result.rows[0]) : undefined;
    } finally {
      client.release();
    }
    if (record) {
      await syncFileAttachmentPointerBestEffort({
        id: record.id,
        entityType: "case",
        entityId: record.caseId,
        storageKey: record.objectPath,
        originalFilename: record.name,
        contentType: record.contentType,
        sizeBytes: record.sizeBytes,
        ...(record.sha256 ? { sha256: record.sha256 } : {}),
        uploadedBy: record.uploadedBy,
        uploadedAt: record.uploadedAt,
        status: "ready",
      });
    }
    return record;
  }
  const record = memoryStore.get(id);
  if (!record || record.caseId !== caseId || record.status !== "pending") return undefined;
  const ready: CaseFileAttachmentRecord = {
    ...record,
    ...(sha256 ? { sha256 } : {}),
    status: "ready",
  };
  memoryStore.set(id, ready);
  await syncFileAttachmentPointerBestEffort({
    id: ready.id,
    entityType: "case",
    entityId: ready.caseId,
    storageKey: ready.objectPath,
    originalFilename: ready.name,
    contentType: ready.contentType,
    sizeBytes: ready.sizeBytes,
    ...(ready.sha256 ? { sha256: ready.sha256 } : {}),
    uploadedBy: ready.uploadedBy,
    uploadedAt: ready.uploadedAt,
    status: "ready",
  });
  return ready;
}

export async function listCaseFileAttachments(caseId: string): Promise<CaseFileAttachmentRecord[]> {
  const pool = getD365CrmPool();
  if (pool) {
    const client = await pool.connect();
    try {
      const result = await client.query<CaseFileAttachmentRow>(
        `SELECT * FROM crm.techdesk_case_file_attachments
         WHERE case_id = $1 AND status = 'ready'
         ORDER BY uploaded_at DESC`,
        [caseId],
      );
      return result.rows.map(rowToRecord);
    } finally {
      client.release();
    }
  }
  return [...memoryStore.values()]
    .filter(record => record.caseId === caseId && record.status === "ready")
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}