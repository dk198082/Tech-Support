/**
 * D365CRM PostgreSQL — async case store functions.
 *
 * Tables used:
 *   crm.techdesk_case      (18 cols) — PK: id (varchar 50)
 *   crm.techdesk_case_log  ( 6 cols) — FK: case_id → crm.techdesk_case.id
 *
 * Important schema notes:
 *   - created_at, modified_at, resolved_at are TEXT columns storing values
 *     in "Mon DD, YYYY HH12:MI AM" format (e.g. "Oct 15, 2023 11:30 AM").
 *     Do NOT pass NOW() directly — cast to text via to_char() first.
 *   - sla_seconds_remaining and resolved_in_minutes are INTEGER.
 *   - newly allocated case IDs use "CASE-NNNNN" (sequential integers, padded
 *     to at least five digits); older CRM IDs are returned unchanged.
 *   - Ordering uses the numeric suffix of the ID rather than created_at text
 *     to get reliable chronological ordering.
 *
 * Activated when D365CRM_DATABASE_URL is set (shared pool via getD365CrmPool).
 * Functions throw explicitly when the pool is unavailable so routes receive a
 * clear 503-able error rather than silent stale data.
 */

import crypto from "crypto";
import { getD365CrmPool, type PoolClient } from "./d365crm-db.js";
import { parseEmailTimestamp } from "./email-utils.js";
import { recordResolutionActivity } from "./resolution-auto-close.js";
import { insertTechDeskAsset, insertTechDeskContact } from "./crm-d365db.js";
import { applyAssetCustomer } from "./case-customer.js";

const SCHEMA = "crm";

// Consistent timestamp text format that matches existing DB values.
const TS_FORMAT = "Mon DD, YYYY HH12:MI AM";
const NOW_TEXT = `to_char(NOW() AT TIME ZONE 'UTC', '${TS_FORMAT}')`;

function canonicalEmailTimestamp(value: string | undefined): string | null {
  return value?.trim() ? new Date(parseEmailTimestamp(value)).toISOString() : null;
}

// ---------------------------------------------------------------------------
// Exported types
// ---------------------------------------------------------------------------

/**
 * Full case record as stored in crm.techdesk_case.
 *
 * Timestamp fields (createdAt, modifiedAt, resolvedAt, solutionIdentifiedAt) are
 * text strings in "Mon DD, YYYY HH12:MI AM" format — matching the existing DB column type.
 */
export interface StoredCase {
  id: string;
  title: string;
  accountId: string;
  contactId: string | null;
  assetId: string | null;
  priority: string;
  status: string;
  slaSecondsRemaining: number;
  description: string;
  category: string;
  owner: string;
  assignedTo: string;
  nextActionBy: string;
  createdAt: string;
  modifiedAt: string;
  aiSummary: string;
  latestUpdate?: string;
  /** Whether the displayed latest update was manually saved by an agent. */
  latestUpdateIsManual?: boolean;
  /** Email ID the stored latest update reflects, when available. */
  latestUpdateEmailId?: string;
  /** Timestamp of the email the stored latest update reflects, when available. */
  latestUpdateEmailAt?: string;
  /** Text timestamp as stored in the DB (e.g. "Oct 16, 2023 02:00 PM"). */
  resolvedAt?: string;
  /** Minutes from case creation to resolution — reported by the cockpit. */
  resolvedInMinutes?: number;
  /**
   * Text timestamp set the first time a case transitions to "Solution Identified".
   * Null / undefined for cases that have never reached that stage.
   */
  solutionIdentifiedAt?: string;
  resolutionData?: ConfirmedResolution | null;
  resolutionDraft?: ResolutionDraftRecord | null;
  resolutionEmailStatus?: "claimed" | "sent" | "failed" | "unknown" | null;
  resolutionEmailError?: string | null;
}

export interface ResolutionDraftRecord {
  summary: string;
  steps: string[];
  revision: number;
  unavailableSources?: string[];
}

export class CaseMutationError extends Error {
  constructor(public readonly code: "not_found" | "closed" | "conflict") {
    super(code);
  }
}

export interface ConfirmedResolution {
  type: "confirmed" | "no_response";
  summary: string;
  steps: Array<{ id: string; text: string }>;
  confirmedAt: string;
  saveToKB: boolean;
  sendEmail: boolean;
  rootCause: string;
}

export type ResolutionEmailClaim = "claimed" | "already_sent" | "unknown";

export interface CreateCaseInput {
  title: string;
  accountId: string;
  contactId: string | null;
  assetId?: string | null;
  priority: string;
  category: string;
  description: string;
  owner?: string;
  assignedTo?: string;
  phone?: string;
  email?: string;
  /** AI-generated summary of the originating email (stored in ai_summary column). */
  aiSummary?: string | null;
  /** Durable mailbox-scoped source key used to make automatic intake idempotent. */
  sourceEmailKey?: string | null;
}

export interface CreateCaseWithRecordsInput extends CreateCaseInput {
  newContact?: {
    accountId: string;
    name: string;
    phone?: string;
    email?: string;
  };
  newAsset?: {
    accountId: string;
    name: string;
    serialNumber: string;
  };
}

export interface CreatedTechDeskContact {
  id: string;
  accountId: string;
  name: string;
  phone: string;
  email?: string;
}

export interface CreatedTechDeskAsset {
  id: string;
  accountId: string;
  name: string;
  serialNumber: string;
}

export interface CaseLogEntry {
  id: string;
  caseId: string;
  type: string;
  actor: string;
  timestamp: string;
  description: string;
}

// ---------------------------------------------------------------------------
// Row helpers
// ---------------------------------------------------------------------------

/** Pick the first non-null column value from a result row. */
function col(row: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    const v = row[name];
    if (v !== undefined && v !== null) return v;
  }
  return null;
}

function str(v: unknown): string {
  return v == null ? "" : String(v).trim();
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function rowToCase(row: Record<string, unknown>): StoredCase {
  const resolvedAt = col(row, "resolved_at");
  const resolvedInMinutes = col(row, "resolved_in_minutes");
  const solutionIdentifiedAt = col(row, "solution_identified_at");
  const rawResolution = col(row, "resolution_data");
  const rawDraft = col(row, "resolution_draft");
  let resolutionData: ConfirmedResolution | null = null;
  if (rawResolution != null) {
    try {
      resolutionData = typeof rawResolution === "string"
        ? JSON.parse(rawResolution) as ConfirmedResolution
        : rawResolution as ConfirmedResolution;
    } catch { /* Ignore malformed legacy values. */ }
  }
  let resolutionDraft: ResolutionDraftRecord | null = null;
  if (rawDraft != null) {
    try {
      const parsed = typeof rawDraft === "string" ? JSON.parse(rawDraft) : rawDraft;
      if (parsed && typeof parsed.summary === "string" && Array.isArray(parsed.steps)) {
        resolutionDraft = {
          summary: parsed.summary, steps: parsed.steps.filter((s: unknown): s is string => typeof s === "string"),
          revision: Number.isFinite(Number(parsed.revision)) ? Number(parsed.revision) : 0,
          ...(Array.isArray(parsed.unavailableSources) ? { unavailableSources: parsed.unavailableSources } : {}),
        };
      }
    } catch { /* Ignore malformed legacy values. */ }
  }
  return {
    id: str(col(row, "id")),
    title: str(col(row, "title")),
    accountId: str(col(row, "account_id")),
    contactId: col(row, "contact_id") != null ? str(col(row, "contact_id")) : null,
    assetId: col(row, "asset_id") != null ? str(col(row, "asset_id")) : null,
    priority: str(col(row, "priority")),
    // "Assigned" was retired as a lifecycle stage. Normalize historical rows
    // while they are being migrated so every API consumer sees the new model.
    status: str(col(row, "status")) === "Assigned" ? "In Progress" : str(col(row, "status")),
    slaSecondsRemaining: num(col(row, "sla_seconds_remaining")),
    description: str(col(row, "description")),
    category: str(col(row, "category")),
    owner: str(col(row, "owner")),
    assignedTo: str(col(row, "assigned_to")) || "Unassigned",
    nextActionBy: str(col(row, "next_action_by")),
    createdAt: str(col(row, "created_at")),
    modifiedAt: str(col(row, "modified_at")),
    aiSummary: str(col(row, "ai_summary")),
    latestUpdate: col(row, "latest_update") != null ? str(col(row, "latest_update")) : undefined,
    latestUpdateIsManual: col(row, "latest_update_is_manual") === true,
    latestUpdateEmailId: col(row, "latest_update_email_id") != null
      ? str(col(row, "latest_update_email_id"))
      : undefined,
    latestUpdateEmailAt: col(row, "latest_update_email_at") != null
      ? str(col(row, "latest_update_email_at"))
      : undefined,
    resolvedAt: resolvedAt != null ? str(resolvedAt) : undefined,
    resolvedInMinutes: resolvedInMinutes != null ? num(resolvedInMinutes) : undefined,
    solutionIdentifiedAt: solutionIdentifiedAt != null ? str(solutionIdentifiedAt) : undefined,
    resolutionData,
    resolutionDraft,
    resolutionEmailStatus: col(row, "resolution_email_status") as StoredCase["resolutionEmailStatus"],
    resolutionEmailError: col(row, "resolution_email_error") != null ? str(col(row, "resolution_email_error")) : null,
  };
}

function rowToLogEntry(row: Record<string, unknown>): CaseLogEntry {
  return {
    id: str(col(row, "id")),
    caseId: str(col(row, "case_id")),
    type: str(col(row, "type")),
    actor: str(col(row, "actor")),
    timestamp: str(col(row, "timestamp")),
    description: str(col(row, "description")),
  };
}

function timestampFromLogId(id: string): number | null {
  const match = id.match(/(?:^|-)(\d{13})(?:-|$)/);
  if (!match) return null;
  const timestampMs = Number(match[1]);
  return Number.isFinite(timestampMs) ? timestampMs : null;
}

function logTimestampMs(entry: CaseLogEntry): number {
  const value = entry.timestamp.trim();
  const relative = value.match(/^(Today|Yesterday)\s+(.+)$/i);
  if (relative) {
    const idTimestamp = timestampFromLogId(entry.id);
    if (idTimestamp !== null) return idTimestamp;
    const time = new Date(`Jan 1, 2000 ${relative[2]}`).getTime();
    if (Number.isFinite(time)) {
      const clock = new Date(time);
      const date = new Date();
      if (relative[1].toLowerCase() === "yesterday") date.setDate(date.getDate() - 1);
      date.setHours(clock.getHours(), clock.getMinutes(), 0, 0);
      return date.getTime();
    }
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

// ---------------------------------------------------------------------------
// Pool helper
// ---------------------------------------------------------------------------

function requirePool() {
  const pool = getD365CrmPool();
  if (!pool) throw new Error("D365CRM_DATABASE_URL not set — case database unavailable");
  return pool;
}

/**
 * Store case people by their directory email rather than a mutable display
 * name. This keeps Owner and Assigned To aligned with the Entra-backed
 * employee identity used by the cockpit.
 *
 * The UI may send display labels such as "Brian Bushey · Internal", so the
 * optional label suffix is removed before looking up the CRM system user.
 * Values that are not directory users (for example "Unassigned" or a customer
 * email address) are returned unchanged.
 */
async function canonicalizeCasePerson(client: PoolClient, value: string): Promise<string> {
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "unassigned") return value;

  const displayName = trimmed.split("·", 1)[0].trim();
  const result = await client.query<{
    internalemailaddress: string | null;
    domainname: string | null;
  }>(
    `SELECT internalemailaddress, domainname
       FROM ${SCHEMA}.systemuser
      WHERE isdisabled = false
        AND isintegrationuser = false
        AND islicensed = true
        AND (
          LOWER(TRIM(fullname)) = LOWER($1)
          OR LOWER(TRIM(COALESCE(internalemailaddress, ''))) = LOWER($2)
          OR LOWER(TRIM(COALESCE(domainname, ''))) = LOWER($2)
        )
      ORDER BY
        CASE WHEN LOWER(TRIM(fullname)) = LOWER($1) THEN 0 ELSE 1 END
      LIMIT 1`,
    [displayName, trimmed],
  );

  const directoryEmail = result.rows[0]?.internalemailaddress ?? result.rows[0]?.domainname;
  return directoryEmail?.trim().toLowerCase() || value;
}

// ---------------------------------------------------------------------------
// Case queries
// ---------------------------------------------------------------------------

/**
 * Return all cases, newest first.
 *
 * Because `created_at` is a text column with "Mon DD, YYYY HH12:MI AM"
 * values that do not sort lexicographically, we sort by the numeric suffix of
 * the case ID (e.g. "CASE-01042" → 1042 DESC) which is assigned sequentially
 * and is a reliable chronological proxy.
 */
export async function listCases(): Promise<StoredCase[]> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    const result = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${SCHEMA}.techdesk_case
       ORDER BY
         CASE WHEN id ~ '^CASE-[0-9]+$'
              THEN (regexp_replace(id, '[^0-9]', '', 'g'))::integer
              ELSE 0
         END DESC,
         id DESC`,
    );
    return result.rows.map(rowToCase);
  } finally {
    client.release();
  }
}

/** Return a single case by ID, or undefined if not found. */
export async function getCaseById(id: string, existingClient?: PoolClient): Promise<StoredCase | undefined> {
  const pool = requirePool();
  const client = existingClient ?? await pool.connect();
  try {
    const result = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${SCHEMA}.techdesk_case WHERE id = $1 LIMIT 1`,
      [id],
    );
    return result.rows[0] ? rowToCase(result.rows[0]) : undefined;
  } finally {
    if (!existingClient) client.release();
  }
}

/**
 * Return an emailed case from the customer-response queue to its owner.
 * The update is guarded by both the current customer-wait marker and the
 * case's CRM contact email so stale messages cannot overwrite a newer assignment.
 */
export async function assignCaseOwnerAfterCustomerReply(caseId: string, senderEmail: string, existingClient?: PoolClient): Promise<StoredCase | null> {
  const pool = requirePool();
  const client = existingClient ?? await pool.connect();
  try {
    const result = await client.query<Record<string, unknown>>(
      `UPDATE ${SCHEMA}.techdesk_case AS tc
          SET assigned_to = tc.owner,
              modified_at = ${NOW_TEXT}
        WHERE tc.id = $1
          AND LOWER(TRIM(tc.assigned_to)) IN ('customer', 'waiting on customer')
          AND NULLIF(TRIM(tc.owner), '') IS NOT NULL
          AND LOWER(TRIM(tc.owner)) NOT IN ('unassigned', 'customer', 'waiting on customer')
          AND (EXISTS (
            SELECT 1
              FROM ${SCHEMA}.contact AS c
             WHERE c.contactid::text = tc.contact_id
               AND LOWER(TRIM(COALESCE(c.emailaddress1, ''))) = LOWER(TRIM($2))
          ) OR EXISTS (
            SELECT 1
              FROM ${SCHEMA}.techdesk_contact AS c
             WHERE c.id = tc.contact_id
               AND LOWER(TRIM(COALESCE(c.email, ''))) = LOWER(TRIM($2))
          ))
        RETURNING tc.*`,
      [caseId, senderEmail],
    );
    return result.rows[0] ? rowToCase(result.rows[0]) : null;
  } finally {
    if (!existingClient) client.release();
  }
}

/** Native Outlook sends must make the same customer handoff as TechDesk sends.
 * Run inside the evidence transaction; never replay history over a newer edit.
 */
export async function assignCustomerAfterOutlookSend(caseId: string, sentAt: string, existingClient?: PoolClient): Promise<StoredCase | null> {
  const sent = Date.parse(sentAt);
  if (!Number.isFinite(sent) || sent > Date.now()) return null;
  const client = existingClient ?? await requirePool().connect();
  try {
    const result = await client.query<Record<string, unknown>>(
      `UPDATE ${SCHEMA}.techdesk_case AS tc
          SET assigned_to = 'Customer',
              status = CASE WHEN tc.status = 'New/Unassigned' THEN 'In Progress' ELSE tc.status END,
              next_action_by = $3,
              modified_at = to_char($2::timestamptz AT TIME ZONE 'UTC', '${TS_FORMAT}')
        WHERE tc.id = $1
          AND tc.status <> 'Closed'
          AND (to_timestamp(tc.modified_at, '${TS_FORMAT}')::timestamp AT TIME ZONE 'UTC') <= $2::timestamptz
        RETURNING tc.*`,
      [caseId, new Date(sent).toISOString(), new Date(sent + 48 * 60 * 60 * 1000).toISOString()],
    );
    return result.rows[0] ? rowToCase(result.rows[0]) : null;
  } finally {
    if (!existingClient) client.release();
  }
}

/**
 * Apply a partial status/owner/assignee update to a case.
 *
 * modified_at is written as a formatted text string to match the existing
 * text column type: to_char(NOW() AT TIME ZONE 'UTC', 'Mon DD, YYYY HH12:MI AM').
 *
 * Returns the updated row, or null if the ID was not found.
 * An empty patch fetches and returns the current row unchanged.
 */
export async function patchCase(
  id: string,
  patch: {
    accountId?: string;
    contactId?: string | null;
    assetId?: string | null;
    priority?: string;
    status?: string;
    category?: string;
    owner?: string;
    assignedTo?: string;
    nextActionBy?: string;
    aiSummary?: string;
    latestUpdate?: string;
    latestUpdateEmailId?: string;
    latestUpdateEmailAt?: string;
  },
): Promise<StoredCase | null> {
  const pool = requirePool();

  if (patch.assetId) {
    const current = await getCaseById(id);
    if (!current) return null;
    const selected = applyAssetCustomer({ ...current, ...patch });
    patch = { ...patch, accountId: selected.accountId, contactId: selected.contactId };
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  const client = await pool.connect();

  try {
    if (patch.accountId !== undefined) {
      params.push(patch.accountId);
      sets.push(`account_id = $${params.length}`);
    }
    if (patch.contactId !== undefined) {
      params.push(patch.contactId);
      sets.push(`contact_id = $${params.length}`);
    }
    if (patch.assetId !== undefined) {
      params.push(patch.assetId);
      sets.push(`asset_id = $${params.length}`);
    }
    if (patch.priority !== undefined) {
      params.push(patch.priority);
      sets.push(`priority = $${params.length}`);
    }
    if (patch.status !== undefined) {
      params.push(patch.status === "Assigned" ? "In Progress" : patch.status);
      sets.push(`status = $${params.length}`);
      if (patch.status === "In Progress") {
        sets.push(`resolution_data = NULL`);
      }
    }
    if (patch.category !== undefined) {
      params.push(patch.category);
      sets.push(`category = $${params.length}`);
    }
    if (patch.owner !== undefined) {
      params.push(await canonicalizeCasePerson(client, patch.owner));
      sets.push(`owner = $${params.length}`);
    }
    if (patch.assignedTo !== undefined) {
      const canonicalAssignee = await canonicalizeCasePerson(client, patch.assignedTo);
      params.push(canonicalAssignee);
      sets.push(`assigned_to = $${params.length}`);
      // Assignment starts active work, but must not regress later lifecycle
      // stages. This also upgrades any historical Assigned rows atomically.
      if (canonicalAssignee !== "Unassigned" && patch.status === undefined) {
        sets.push(`status = CASE WHEN status IN ('New/Unassigned', 'Assigned') THEN 'In Progress' ELSE status END`);
      }
    }
    if (patch.nextActionBy !== undefined) {
      params.push(patch.nextActionBy);
      sets.push(`next_action_by = $${params.length}`);
    }
    if (patch.aiSummary !== undefined) {
      params.push(patch.aiSummary);
      sets.push(`ai_summary = $${params.length}`);
      sets.push(`ai_summary_is_manual = TRUE`);
    }
    if (patch.latestUpdate !== undefined) {
      params.push(patch.latestUpdate);
      sets.push(`latest_update = $${params.length}`);
      sets.push(`latest_update_is_manual = TRUE`);
      params.push(patch.latestUpdateEmailId ?? null);
      sets.push(`latest_update_email_id = $${params.length}`);
      params.push(canonicalEmailTimestamp(patch.latestUpdateEmailAt));
      sets.push(`latest_update_email_at = $${params.length}`);
    }

    // Set solution_identified_at the FIRST time a case transitions to this stage.
    // Uses a conditional SQL expression so it never overwrites an existing timestamp.
    if (patch.status === "Solution Identified") {
      sets.push(
        `solution_identified_at = CASE WHEN solution_identified_at IS NULL THEN ${NOW_TEXT} ELSE solution_identified_at END`,
      );
    }

    if (sets.length === 0) {
      return (await getCaseById(id)) ?? null;
    }
    sets.push(`resolution_auto_close_at = CASE
      WHEN ${patch.status !== undefined ? (patch.status === "Pending Resolution" ? "TRUE" : "FALSE") : "status = 'Pending Resolution'"}
        AND resolution_data->>'type' = 'no_response'
      THEN NOW() + INTERVAL '7 days' ELSE NULL END`);

    // Append the id parameter after the field params.
    params.push(id);
    const sql = `
      UPDATE ${SCHEMA}.techdesk_case
      SET ${sets.join(", ")}, modified_at = ${NOW_TEXT}
      WHERE id = $${params.length}
      RETURNING *
    `;

    const result = await client.query<Record<string, unknown>>(sql, params);
    return result.rows[0] ? rowToCase(result.rows[0]) : null;
  } finally {
    client.release();
  }
}

/**
 * Record a case resolution: sets category, resolved_at, resolved_in_minutes,
 * and modified_at. Both timestamp columns are written as formatted text to
 * match the text column schema.
 *
 * Returns the updated row, or null if the ID was not found.
 */
export async function resolveCase(
  id: string,
  data: { category: string; resolvedInMinutes: number; confirmedResolution?: ConfirmedResolution; resolutionEmailHash?: string },
): Promise<StoredCase | null> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    const hasConfirmedResolution = data.confirmedResolution !== undefined;
    const reservesEmail = data.confirmedResolution?.sendEmail === true && Boolean(data.resolutionEmailHash);
    const result = await client.query<Record<string, unknown>>(
      `UPDATE ${SCHEMA}.techdesk_case
       SET category         = $1,
           resolved_at      = ${NOW_TEXT},
           resolved_in_minutes = $2,
           ${hasConfirmedResolution ? "resolution_data = $3::jsonb," : ""}
            ${hasConfirmedResolution ? "status = CASE WHEN $3::jsonb->>'type' = 'confirmed' THEN 'Closed' ELSE 'Pending Resolution' END, resolution_auto_close_at = CASE WHEN $3::jsonb->>'type' = 'no_response' THEN NOW() + INTERVAL '7 days' ELSE NULL END," : ""}
            ${reservesEmail ? "resolution_email_status = 'claimed', resolution_email_hash = $4, resolution_email_error = NULL," : ""}
           modified_at      = ${NOW_TEXT}
        WHERE id = $${reservesEmail ? 5 : hasConfirmedResolution ? 4 : 3}
          AND status <> 'Closed'
          AND (${reservesEmail ? "resolution_email_status IS NULL OR resolution_email_status = 'failed'" : "resolution_email_status IS NULL"})
       RETURNING *`,
       reservesEmail
         ? [data.category, data.resolvedInMinutes, JSON.stringify(data.confirmedResolution), data.resolutionEmailHash, id]
         : hasConfirmedResolution
           ? [data.category, data.resolvedInMinutes, JSON.stringify(data.confirmedResolution), id]
           : [data.category, data.resolvedInMinutes, id],
    );
    if (result.rows[0]) return rowToCase(result.rows[0]);
    // A repeated send request must not rewrite an already claimed/sent/unknown
    // resolution; return its durable row so the route can report the outcome.
    const current = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${SCHEMA}.techdesk_case WHERE id = $1 LIMIT 1`, [id],
    );
    return current.rows[0] && current.rows[0].status !== "Closed" ? rowToCase(current.rows[0]) : null;
  } finally {
    client.release();
  }
}

/** Resolve and reserve the email atomically, returning whether this caller won the CAS. */
export async function resolveCaseWithEmailClaim(
  id: string,
  data: { category: string; resolvedInMinutes: number; confirmedResolution: ConfirmedResolution; resolutionEmailHash: string },
): Promise<{ case: StoredCase; acquired: boolean } | null> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    const result = await client.query<Record<string, unknown>>(
      `UPDATE ${SCHEMA}.techdesk_case
       SET category = $1, resolved_at = ${NOW_TEXT}, resolved_in_minutes = $2,
           resolution_data = $3::jsonb,
           status = CASE WHEN $3::jsonb->>'type' = 'confirmed' THEN 'Closed' ELSE 'Pending Resolution' END,
           resolution_auto_close_at = CASE WHEN $3::jsonb->>'type' = 'no_response' THEN NOW() + INTERVAL '7 days' ELSE NULL END,
           resolution_email_status = 'claimed', resolution_email_hash = $4,
           resolution_email_error = NULL, modified_at = ${NOW_TEXT}
       WHERE id = $5 AND status <> 'Closed'
         AND (resolution_email_status IS NULL OR resolution_email_status = 'failed')
       RETURNING *`,
      [data.category, data.resolvedInMinutes, JSON.stringify(data.confirmedResolution), data.resolutionEmailHash, id],
    );
    if (result.rows[0]) return { case: rowToCase(result.rows[0]), acquired: true };
    const current = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${SCHEMA}.techdesk_case WHERE id = $1 LIMIT 1`, [id],
    );
    if (!current.rows[0] || current.rows[0].status === "Closed") return null;
    return { case: rowToCase(current.rows[0]), acquired: false };
  } finally {
    client.release();
  }
}

/** Atomically reserve the one resolution email for a case. */
export async function claimResolutionEmail(id: string, hash: string): Promise<ResolutionEmailClaim> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    const result = await client.query<{ resolution_email_status: string | null }>(
      `UPDATE ${SCHEMA}.techdesk_case
       SET resolution_email_status = 'claimed', resolution_email_hash = $2,
           resolution_email_error = NULL
       WHERE id = $1 AND status = 'Pending Resolution'
         AND resolution_email_status IS NULL
       RETURNING resolution_email_status`,
      [id, hash],
    );
    if (result.rows[0]) return "claimed";
    const current = await client.query<{ resolution_email_status: string | null; resolution_email_hash: string | null }>(
      `SELECT resolution_email_status, resolution_email_hash FROM ${SCHEMA}.techdesk_case WHERE id = $1`,
      [id],
    );
    if (current.rows[0]?.resolution_email_status === "sent"
      && current.rows[0].resolution_email_hash === hash) return "already_sent";
    if (current.rows[0]?.resolution_email_status === "unknown"
      && current.rows[0].resolution_email_hash === hash) return "unknown";
    // A failed prior attempt is represented by a cleared claim and can be retried.
    return "unknown";
  } finally {
    client.release();
  }
}

export async function markResolutionEmailSent(id: string, hash: string): Promise<boolean> {
  const pool = requirePool();
  const result = await pool.query(
    `UPDATE ${SCHEMA}.techdesk_case
     SET resolution_email_status = 'sent', resolution_email_hash = $2,
         resolution_email_error = NULL
     WHERE id = $1 AND resolution_email_status = 'claimed' AND resolution_email_hash = $2`,
    [id, hash],
  );
  return result.rowCount === 1;
}

export async function markResolutionEmailFailed(id: string, hash: string, error: string, unknown: boolean): Promise<void> {
  const pool = requirePool();
  await pool.query(
    `UPDATE ${SCHEMA}.techdesk_case
     SET resolution_email_status = CASE WHEN $3 THEN 'unknown' ELSE 'failed' END,
         resolution_email_hash = $2,
         resolution_email_error = $4
     WHERE id = $1 AND resolution_email_status = 'claimed' AND resolution_email_hash = $2`,
    [id, hash, unknown, error.slice(0, 1000)],
  );
}

export async function getResolutionDraft(id: string): Promise<ResolutionDraftRecord | null | undefined> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    const result = await client.query<{ resolution_draft: unknown }>(
      `SELECT resolution_draft FROM ${SCHEMA}.techdesk_case WHERE id = $1 LIMIT 1`, [id],
    );
    if (!result.rows[0]) return undefined;
    const raw = result.rows[0].resolution_draft;
    if (!raw) return null;
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw as ResolutionDraftRecord;
    return parsed as ResolutionDraftRecord;
  } finally { client.release(); }
}

/** CAS draft update. expectedRevision null means create only when empty. */
export async function saveResolutionDraft(
  id: string,
  draft: Omit<ResolutionDraftRecord, "revision">,
  expectedRevision: number | null,
): Promise<ResolutionDraftRecord> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    const nextRevision = expectedRevision === null ? 1 : expectedRevision + 1;
    const value = JSON.stringify({ ...draft, revision: nextRevision });
    // Confirmed resolution steps use the legacy {id,text} shape. Keep IDs
    // deterministic so editing a draft never produces malformed Closed views.
    const confirmedSteps = JSON.stringify(draft.steps.map((text, index) => ({
      id: `draft-step-${index + 1}`,
      text,
    })));
    const result = await client.query<Record<string, unknown>>(
      `UPDATE ${SCHEMA}.techdesk_case
       SET resolution_draft = $1::jsonb,
           resolution_data = CASE
             WHEN status = 'Pending Resolution' AND resolution_data IS NOT NULL
             THEN jsonb_set(jsonb_set(resolution_data, '{summary}', to_jsonb($2::text)), '{steps}', to_jsonb($3::jsonb))
             ELSE resolution_data END,
           modified_at = ${NOW_TEXT}
       WHERE id = $4 AND status <> 'Closed'
         AND ${expectedRevision === null
           ? "resolution_draft IS NULL"
           : "resolution_draft IS NOT NULL AND (resolution_draft->>'revision')::integer = $5"}
       RETURNING resolution_draft`,
        expectedRevision === null
        ? [value, draft.summary, confirmedSteps, id]
        : [value, draft.summary, confirmedSteps, id, expectedRevision],
    );
    if (result.rows[0]) return rowToCase({ resolution_draft: result.rows[0].resolution_draft }).resolutionDraft!;
    const current = await client.query<{ status: string; resolution_draft: unknown }>(
      `SELECT status, resolution_draft FROM ${SCHEMA}.techdesk_case WHERE id = $1`, [id],
    );
    if (!current.rows[0]) throw new CaseMutationError("not_found");
    if (current.rows[0].status === "Closed") throw new CaseMutationError("closed");
    throw new CaseMutationError("conflict");
  } finally { client.release(); }
}

/** Save an AI draft only if the case remains draft-empty; a concurrent winner is returned. */
export async function saveGeneratedResolutionDraft(
  id: string,
  draft: Omit<ResolutionDraftRecord, "revision">,
): Promise<ResolutionDraftRecord> {
  try {
    return await saveResolutionDraft(id, draft, null);
  } catch (err) {
    if (!(err instanceof CaseMutationError) || err.code !== "conflict") throw err;
    const existing = await getResolutionDraft(id);
    if (existing) return existing;
    throw err;
  }
}

/**
 * Insert a new case.
 *
 * ID allocation strategy: a PostgreSQL advisory lock (pg_advisory_xact_lock)
 * serialises concurrent inserts so the MAX(numeric suffix)+1 pattern is safe.
 * The lock is automatically released when the transaction commits or rolls
 * back.  No DDL changes are required.
 *
 * created_at and modified_at are written as formatted text strings to match
 * the existing text column schema.
 *
 * Returns the created row. Throws if the INSERT fails.
 */
async function insertCaseWithClient(
  client: PoolClient,
  input: CreateCaseInput,
): Promise<StoredCase> {
  const sla = slaSeconds(input.priority);
  const assignedTo = await canonicalizeCasePerson(client, input.assignedTo ?? "Unassigned");
  const owner = await canonicalizeCasePerson(client, input.owner ?? assignedTo);

  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('crm.techdesk_case.id_alloc'))",
  );

  const result = await client.query<Record<string, unknown>>(
    `WITH next_id AS (
       SELECT 'CASE-' || LPAD((
         COALESCE(
           MAX((regexp_replace(id, '[^0-9]', '', 'g'))::integer),
           1042
         ) + 1
       )::text, 5, '0') AS id
       FROM ${SCHEMA}.techdesk_case
       WHERE id ~ '^CASE-[0-9]+$'
     )
     INSERT INTO ${SCHEMA}.techdesk_case
        (id, title, account_id, contact_id, asset_id, priority, status,
          sla_seconds_remaining, next_action_by, category, description, owner, assigned_to,
         ai_summary, source_email_key, created_at, modified_at)
     SELECT
        next_id.id, $1, $2, $3, $4, $5, 'New/Unassigned',
          $6,
          to_char(
            (NOW() AT TIME ZONE 'UTC') + ($7::double precision * INTERVAL '1 second'),
            'YYYY-MM-DD"T"HH24:MI'
          ),
          $8, $9, $10, $11, $12, $13,
        ${NOW_TEXT},
        ${NOW_TEXT}
     FROM next_id
      ON CONFLICT (source_email_key) WHERE source_email_key IS NOT NULL
      DO UPDATE SET source_email_key = EXCLUDED.source_email_key
     RETURNING *`,
    [
      input.title,
      input.accountId,
      input.contactId,
      input.assetId ?? null,
      input.priority,
      sla,
      sla,
      input.category,
      input.description,
      owner,
      assignedTo,
      input.aiSummary ?? null,
      input.sourceEmailKey ?? null,
    ],
  );

  if (!result.rows[0]) throw new Error("INSERT INTO crm.techdesk_case returned no rows");
  return rowToCase(result.rows[0]);
}

export async function insertCase(input: CreateCaseInput): Promise<StoredCase> {
  input = applyAssetCustomer(input);
  const pool = requirePool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const created = await insertCaseWithClient(client, input);
    await client.query("COMMIT");
    return created;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { /* ignore rollback errors */ });
    throw err;
  } finally {
    client.release();
  }
}

export async function insertCaseWithRecords(input: CreateCaseWithRecordsInput, existingClient?: PoolClient): Promise<{
  case: StoredCase;
  contact: CreatedTechDeskContact | null;
  asset: CreatedTechDeskAsset | null;
}> {
  input = applyAssetCustomer(input);
  const pool = requirePool();
  // A borrowed client must be outside a transaction. Outlook holds a session
  // lock on it, allowing this transaction to commit before evidence admission.
  const client = existingClient ?? await pool.connect();
  try {
    await client.query("BEGIN");
    let contact: CreatedTechDeskContact | null = null;
    let asset: CreatedTechDeskAsset | null = null;

    if (input.sourceEmailKey) {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('crm.techdesk_case.source_email_key:' || $1))",
        [input.sourceEmailKey],
      );
      const existingResult = await client.query<Record<string, unknown>>(
        `SELECT * FROM ${SCHEMA}.techdesk_case
         WHERE source_email_key = $1
         LIMIT 1`,
        [input.sourceEmailKey],
      );
      const existingRow = existingResult.rows[0];
      if (existingRow) {
        const existingCase = rowToCase(existingRow);
        if (existingCase.contactId) {
          const contactResult = await client.query<Record<string, unknown>>(
            `SELECT id, account_id, name, phone, email
             FROM ${SCHEMA}.techdesk_contact
             WHERE id = $1
             LIMIT 1`,
            [existingCase.contactId],
          );
          const row = contactResult.rows[0];
          if (row) {
            contact = {
              id: str(row.id),
              accountId: str(row.account_id),
              name: str(row.name),
              phone: str(row.phone),
              ...(row.email ? { email: str(row.email) } : {}),
            };
          }
        }
        if (existingCase.assetId) {
          const assetResult = await client.query<Record<string, unknown>>(
            `SELECT id, account_id, name, serial_number
             FROM ${SCHEMA}.techdesk_asset
             WHERE id = $1
             LIMIT 1`,
            [existingCase.assetId],
          );
          const row = assetResult.rows[0];
          if (row) {
            asset = {
              id: str(row.id),
              accountId: str(row.account_id),
              name: str(row.name),
              serialNumber: str(row.serial_number),
            };
          }
        }
        await client.query("COMMIT");
        return { case: existingCase, contact, asset };
      }
    }

    if (input.newContact) {
      contact = await insertTechDeskContact(client, {
        ...input.newContact,
        accountId: input.accountId,
      });
    }

    if (input.newAsset) {
      asset = await insertTechDeskAsset(client, {
        ...input.newAsset,
        accountId: input.accountId,
      });
    }

    const createdCase = await insertCaseWithClient(client, {
      ...input,
      contactId: contact?.id ?? input.contactId,
      assetId: asset?.id ?? input.assetId,
    });
    await client.query("COMMIT");
    return { case: createdCase, contact, asset };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { /* ignore rollback errors */ });
    throw err;
  } finally {
    if (!existingClient) client.release();
  }
}

function slaSeconds(priority: string): number {
  switch (priority) {
    case "CRITICAL": return 4 * 3600;
    case "HIGH":     return 8 * 3600;
    case "MEDIUM":   return 24 * 3600;
    default:         return 48 * 3600;
  }
}

// ---------------------------------------------------------------------------
// Case log queries
// ---------------------------------------------------------------------------

/** Insert a single log entry into crm.techdesk_case_log. */
export async function insertCaseLog(
  caseId: string,
  entry: { type: string; actor: string; timestamp: string; description: string },
  dedupeKey?: string,
): Promise<CaseLogEntry> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    const id = dedupeKey
      ? `log-${caseId}-${crypto.createHash("sha256").update(dedupeKey).digest("hex").slice(0, 20)}`
      : `log-${caseId}-${Date.now()}`;
    const result = await client.query<Record<string, unknown>>(
      `INSERT INTO ${SCHEMA}.techdesk_case_log (id, case_id, type, actor, timestamp, description)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
       RETURNING *`,
      [id, caseId, entry.type, entry.actor, entry.timestamp, entry.description],
    );
    if (!dedupeKey) await recordResolutionActivity(caseId, client);
    return rowToLogEntry(result.rows[0]!);
  } finally {
    client.release();
  }
}

/** Search cases similar to keywords and return them with their Teams chat log entries. */
export async function searchSimilarCases(
  keywords: string,
  category?: string,
  limit = 5,
): Promise<Array<{
  id: string; title: string; category: string; status: string; description: string;
  teamsChats: Array<{ actor: string; timestamp: string; description: string }>;
}>> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    // Find matching cases — boost exact category matches via ordering
    const pattern = `%${keywords.trim()}%`;
    const caseResult = await client.query<Record<string, unknown>>(
      `SELECT id, title, category, status, description
       FROM ${SCHEMA}.techdesk_case
       WHERE (title ILIKE $1 OR description ILIKE $1)
         AND id != ALL($2::text[])
       ORDER BY
         CASE WHEN LOWER(category) = LOWER($3) THEN 0 ELSE 1 END,
         (CASE WHEN title ILIKE $1 THEN 2 ELSE 0 END
          + CASE WHEN description ILIKE $1 THEN 1 ELSE 0 END) DESC,
         modified_at DESC
       LIMIT $4`,
      [pattern, [], category ?? "", limit],
    );

    if (caseResult.rows.length === 0) return [];

    const caseIds = caseResult.rows.map((r) => String(r["id"]));

    // Fetch Teams chat log entries for all matched cases in one query
    const logResult = await client.query<Record<string, unknown>>(
      `SELECT case_id, actor, timestamp, description
       FROM ${SCHEMA}.techdesk_case_log
       WHERE case_id = ANY($1::text[])
         AND (type = 'system' AND description ILIKE '%teams%')
       ORDER BY id ASC`,
      [caseIds],
    );

    const chatsByCase: Record<string, Array<{ actor: string; timestamp: string; description: string }>> = {};
    for (const row of logResult.rows) {
      const cid = String(row["case_id"]);
      if (!chatsByCase[cid]) chatsByCase[cid] = [];
      chatsByCase[cid].push({
        actor: str(row["actor"]),
        timestamp: str(row["timestamp"]),
        description: str(row["description"]),
      });
    }

    return caseResult.rows.map((row) => ({
      id: str(row["id"]),
      title: str(row["title"]),
      category: str(row["category"]),
      status: str(row["status"]),
      description: str(row["description"]),
      teamsChats: chatsByCase[str(row["id"])] ?? [],
    }));
  } finally {
    client.release();
  }
}

/**
 * Return all log entries for a case, newest-first. The legacy timestamp
 * column is text, so normalize sortable forms in application code rather
 * than relying on lexical database ordering.
 */
export async function listCaseLog(caseId: string): Promise<CaseLogEntry[]> {
  const pool = requirePool();
  const client = await pool.connect();
  try {
    const result = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${SCHEMA}.techdesk_case_log
       WHERE case_id = $1
       ORDER BY id ASC`,
      [caseId],
    );
    return result.rows
      .map(rowToLogEntry)
      .sort((a, b) => logTimestampMs(b) - logTimestampMs(a));
  } finally {
    client.release();
  }
}
