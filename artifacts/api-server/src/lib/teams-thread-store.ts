import crypto from "crypto";
import { getD365CrmPool } from "./d365crm-db.js";

/**
 * Server-side mapping between a TechDesk case thread and its Graph chat.
 * Graph chat IDs deliberately never leave the API server; the cockpit uses
 * the opaque thread `id` below instead.
 */
export interface StoredTeamsThread {
  id: string;
  caseId: string;
  chatId: string;
  label: string;
  isLegacy: boolean;
  createdAt: string;
  updatedAt: string;
}

const TABLE = "crm.techdesk_case_teams_thread";
const memoryThreads = new Map<string, StoredTeamsThread>();

function getThreadStorePool() {
  // Tests run against the same configured D365 connection as the dev server.
  // Thread mappings must not escape a test process or make a later "first
  // chat" fixture resolve a real production-like chat ID.
  return process.env.NODE_ENV === "test" ? null : getD365CrmPool();
}

function memoryKey(caseId: string, threadId: string): string {
  return `${caseId}:${threadId}`;
}

function rowToThread(row: Record<string, unknown>): StoredTeamsThread {
  return {
    id: String(row.id),
    caseId: String(row.case_id),
    chatId: String(row.chat_id),
    label: String(row.label),
    isLegacy: Boolean(row.is_legacy),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function ensureTeamsThreadTable(): Promise<void> {
  const pool = getThreadStorePool();
  if (!pool) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      id         TEXT        NOT NULL,
      case_id    TEXT        NOT NULL,
      chat_id    TEXT        NOT NULL,
      label      TEXT        NOT NULL,
      is_legacy  BOOLEAN     NOT NULL DEFAULT FALSE,
      created_at TEXT        NOT NULL,
      updated_at TEXT        NOT NULL,
      PRIMARY KEY (case_id, id),
      CONSTRAINT techdesk_case_teams_thread_chat_unique UNIQUE (chat_id)
    );
    CREATE INDEX IF NOT EXISTS techdesk_case_teams_thread_case_id_idx
      ON ${TABLE} (case_id, updated_at DESC);
  `);
}

export async function listStoredTeamsThreads(caseId: string): Promise<StoredTeamsThread[]> {
  const pool = getThreadStorePool();
  if (!pool) {
    return [...memoryThreads.values()]
      .filter(thread => thread.caseId === caseId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  const result = await pool.query(
    `SELECT id, case_id, chat_id, label, is_legacy, created_at, updated_at
       FROM ${TABLE}
      WHERE case_id = $1
      ORDER BY updated_at DESC`,
    [caseId],
  );
  return result.rows.map(row => rowToThread(row as Record<string, unknown>));
}

export async function getStoredTeamsThread(
  caseId: string,
  threadId: string,
): Promise<StoredTeamsThread | null> {
  const threads = await listStoredTeamsThreads(caseId);
  return threads.find(thread => thread.id === threadId) ?? null;
}

export async function saveStoredTeamsThread(
  input: Omit<StoredTeamsThread, "id" | "createdAt" | "updatedAt"> & Partial<Pick<StoredTeamsThread, "id" | "createdAt" | "updatedAt">>,
): Promise<StoredTeamsThread> {
  const now = new Date().toISOString();
  const thread: StoredTeamsThread = {
    id: input.id ?? `thread-${crypto.randomUUID()}`,
    caseId: input.caseId,
    chatId: input.chatId,
    label: input.label.trim() || "Case discussion",
    isLegacy: input.isLegacy,
    createdAt: input.createdAt ?? now,
    updatedAt: input.updatedAt ?? now,
  };
  const pool = getThreadStorePool();
  if (!pool) {
    memoryThreads.set(memoryKey(thread.caseId, thread.id), thread);
    return thread;
  }

  const result = await pool.query(
    `INSERT INTO ${TABLE} (id, case_id, chat_id, label, is_legacy, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (case_id, id) DO UPDATE SET
       chat_id = EXCLUDED.chat_id,
       label = EXCLUDED.label,
       is_legacy = EXCLUDED.is_legacy,
       updated_at = EXCLUDED.updated_at
     RETURNING id, case_id, chat_id, label, is_legacy, created_at, updated_at`,
    [
      thread.id,
      thread.caseId,
      thread.chatId,
      thread.label,
      thread.isLegacy,
      thread.createdAt,
      thread.updatedAt,
    ],
  );
  return rowToThread(result.rows[0] as Record<string, unknown>);
}

export async function touchStoredTeamsThread(caseId: string, threadId: string): Promise<void> {
  const updatedAt = new Date().toISOString();
  const memory = memoryThreads.get(memoryKey(caseId, threadId));
  if (memory) memoryThreads.set(memoryKey(caseId, threadId), { ...memory, updatedAt });

  const pool = getThreadStorePool();
  if (!pool) return;
  await pool.query(
    `UPDATE ${TABLE} SET updated_at = $3 WHERE case_id = $1 AND id = $2`,
    [caseId, threadId, updatedAt],
  );
}