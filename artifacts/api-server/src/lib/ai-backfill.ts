/**
 * ai-backfill.ts
 *
 * Backfills ai_summary and description for cases created before the
 * AI summariser was added.
 *
 * Strategy:
 *   1. Find all cases that have a stored email snapshot
 *      (crm.techdesk_case_email_attachments with message_snapshot set)
 *      and whose ai_summary is currently blank.
 *   2. For each, call summariseEmail with the snapshot body.
 *   3. Write prose → ai_summary, entities → description (if entities are found).
 *
 * This runs server-side via POST /api/cases/backfill-ai-summaries and
 * streams progress as newline-delimited JSON so the caller can track it.
 */

import { getD365CrmPool } from "./d365crm-db.js";
import { summariseEmail, summariseLatestUpdate } from "./ai-summarizer.js";
import { parseEmailTimestamp } from "./email-utils.js";
import { logger } from "./logger.js";
import type { EmailMessage } from "@workspace/api-zod";

const SCHEMA = "crm";

export interface BackfillProgress {
  total: number;
  processed: number;
  updated: number;
  skipped: number;
  errors: number;
}

export interface BackfillCaseRow {
  caseId: string;
  subject: string;
  body: string;
}

/**
 * Find all cases needing a backfill, trying two sources in priority order:
 *
 *  1. Stored email snapshot (crm.techdesk_case_email_attachments.message_snapshot)
 *     — richest source; used for cases created after the snapshot column was added.
 *
 *  2. Case log entry of type='email'
 *     — fallback for older cases where the snapshot column was not yet populated;
 *       strips the "Inbound email — auto-created case\n\nSubject: ...\n\n" header
 *       written by email-case-intake.ts to recover the original body.
 *
 * Only cases missing ai_summary are returned.
 */
async function findCasesNeedingBackfill(): Promise<BackfillCaseRow[]> {
  const pool = getD365CrmPool();
  if (!pool) return [];

  const client = await pool.connect();
  try {
    const rows: BackfillCaseRow[] = [];
    const seen = new Set<string>();

    // Source 1 — email snapshots (preferred)
    const snapResult = await client.query<{
      case_id: string;
      message_snapshot: Record<string, unknown> | string | null;
    }>(
      `SELECT DISTINCT ON (a.case_id)
         a.case_id,
         a.message_snapshot
       FROM ${SCHEMA}.techdesk_case_email_attachments a
       JOIN ${SCHEMA}.techdesk_case c ON c.id = a.case_id
       WHERE a.message_snapshot IS NOT NULL
          AND (c.ai_summary IS NULL OR c.ai_summary = '')
          AND COALESCE(c.ai_summary_is_manual, FALSE) = FALSE
       ORDER BY a.case_id, a.attached_at ASC`,
    );

    for (const row of snapResult.rows) {
      if (!row.message_snapshot) continue;
      try {
        const snap: EmailMessage =
          typeof row.message_snapshot === "string"
            ? JSON.parse(row.message_snapshot)
            : (row.message_snapshot as unknown as EmailMessage);
        if (!snap.body) continue;
        seen.add(row.case_id);
        rows.push({ caseId: row.case_id, subject: snap.subject ?? "", body: snap.body });
      } catch { /* skip malformed */ }
    }

    // Source 2 — case log entries of type='email' (fallback for older cases)
    const logResult = await client.query<{
      case_id: string;
      title: string;
      description: string;
    }>(
      `SELECT DISTINCT ON (c.id)
         c.id AS case_id,
         c.title,
         l.description
       FROM ${SCHEMA}.techdesk_case c
       JOIN ${SCHEMA}.techdesk_case_log l ON l.case_id = c.id AND l.type = 'email'
        WHERE (c.ai_summary IS NULL OR c.ai_summary = '')
          AND COALESCE(c.ai_summary_is_manual, FALSE) = FALSE
       ORDER BY c.id, l.id ASC`,
    );

    for (const row of logResult.rows) {
      if (seen.has(row.case_id)) continue; // already covered by snapshot
      // Strip the fixed intake header to recover the original body text
      let body = row.description ?? "";
      // Remove "Inbound email — auto-created case\n\nSubject: ...\n\n" header block
      body = body.replace(/^Inbound email[^\n]*\n\nSubject:[^\n]*\n\n/, "").trim();
      if (!body) continue;
      seen.add(row.case_id);
      rows.push({ caseId: row.case_id, subject: row.title ?? "", body });
    }

    return rows;
  } finally {
    client.release();
  }
}

/**
 * Write ai_summary and optionally description for a case.
 * description is only updated when the LLM found extractable entities —
 * we never overwrite a manually edited description with "None".
 */
async function updateCaseAiFields(
  caseId: string,
  prose: string,
  entities: string | null,
): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;

  const client = await pool.connect();
  try {
    if (entities) {
      await client.query(
        `UPDATE ${SCHEMA}.techdesk_case
         SET ai_summary  = $1,
              ai_summary_is_manual = FALSE,
             description = $2,
             modified_at = to_char(NOW() AT TIME ZONE 'UTC', 'Mon DD, YYYY HH12:MI AM')
          WHERE id = $3
            AND COALESCE(ai_summary_is_manual, FALSE) = FALSE`,
        [prose, entities, caseId],
      );
    } else {
      await client.query(
        `UPDATE ${SCHEMA}.techdesk_case
         SET ai_summary  = $1,
              ai_summary_is_manual = FALSE,
             modified_at = to_char(NOW() AT TIME ZONE 'UTC', 'Mon DD, YYYY HH12:MI AM')
          WHERE id = $2
            AND COALESCE(ai_summary_is_manual, FALSE) = FALSE`,
        [prose, caseId],
      );
    }
  } finally {
    client.release();
  }
}

/**
 * Run the backfill. Calls `onProgress` after each case so the route can
 * stream updates to the caller.
 *
 * Returns a final summary object.
 */
export async function runAiBackfill(
  onProgress?: (p: BackfillProgress) => void,
): Promise<BackfillProgress> {
  const cases = await findCasesNeedingBackfill();
  const progress: BackfillProgress = {
    total: cases.length,
    processed: 0,
    updated: 0,
    skipped: 0,
    errors: 0,
  };

  logger.info({ total: cases.length }, "ai-backfill: starting");

  for (const c of cases) {
    try {
      const { prose, entities } = await summariseEmail({
        subject: c.subject,
        bodyText: c.body,
      });

      if (!prose) {
        progress.skipped++;
        logger.warn({ caseId: c.caseId }, "ai-backfill: summariser returned null — skipping");
      } else {
        await updateCaseAiFields(c.caseId, prose, entities);
        progress.updated++;
        logger.info({ caseId: c.caseId, hasEntities: entities !== null }, "ai-backfill: case updated");
      }
    } catch (err) {
      progress.errors++;
      logger.error({ err, caseId: c.caseId }, "ai-backfill: error processing case");
    }

    progress.processed++;
    onProgress?.(progress);
  }

  logger.info(progress, "ai-backfill: complete");
  return progress;
}

// ---------------------------------------------------------------------------
// Latest-update backfill
// ---------------------------------------------------------------------------

/**
 * Find the latest email snapshot for every case.
 *
 * Ordering strategy: `attached_at` is a TEXT column with locale-formatted
 * values that sort lexicographically, not chronologically. Instead we fetch
 * ALL snapshots and select the latest per case by parsing the machine-readable
 * `timestamp` field stored inside each snapshot's EmailMessage JSON, using
 * Date.parse() in JavaScript. Rows with unparseable timestamps are treated as
 * epoch 0 so they only win if nothing better exists.
 */
async function findLatestEmailPerCase(): Promise<BackfillCaseRow[]> {
  const pool = getD365CrmPool();
  if (!pool) return [];

  const client = await pool.connect();
  try {
    const rows: BackfillCaseRow[] = [];
    const seen = new Set<string>();

    // Source 1 — all email snapshots; we pick the latest per case in JS
    const snapResult = await client.query<{
      case_id: string;
      message_snapshot: Record<string, unknown> | string | null;
    }>(
      `SELECT case_id, message_snapshot
       FROM ${SCHEMA}.techdesk_case_email_attachments
       WHERE message_snapshot IS NOT NULL`,
    );

    // Group by case_id and track the snapshot with the highest parsed timestamp
    const latestByCase = new Map<string, { tsMs: number; subject: string; body: string }>();

    for (const row of snapResult.rows) {
      if (!row.message_snapshot) continue;
      try {
        const snap: EmailMessage =
          typeof row.message_snapshot === "string"
            ? JSON.parse(row.message_snapshot)
            : (row.message_snapshot as unknown as EmailMessage);
        if (!snap.body) continue;

        // Use parseEmailTimestamp so relative values like "Today" and
        // "Yesterday" resolve to actual dates instead of falling back to 0.
        const safeTsMs = parseEmailTimestamp(snap.timestamp ?? "");
        const existing = latestByCase.get(row.case_id);

        if (!existing || safeTsMs > existing.tsMs) {
          latestByCase.set(row.case_id, {
            tsMs: safeTsMs,
            subject: snap.subject ?? "",
            body: snap.body,
          });
        }
      } catch { /* skip malformed */ }
    }

    for (const [caseId, entry] of latestByCase) {
      seen.add(caseId);
      rows.push({ caseId, subject: entry.subject, body: entry.body });
    }

    // Source 2 — latest case log entry of type='email' (for cases with no snapshot).
    // Log IDs are sequential strings (log-CASE-XXXX-<epoch>); ORDER BY id DESC
    // gives the latest without relying on a text timestamp column.
    const logResult = await client.query<{
      case_id: string;
      title: string;
      description: string;
    }>(
      `SELECT DISTINCT ON (c.id)
         c.id AS case_id,
         c.title,
         l.description
       FROM ${SCHEMA}.techdesk_case c
       JOIN ${SCHEMA}.techdesk_case_log l ON l.case_id = c.id AND l.type = 'email'
       ORDER BY c.id, l.id DESC`,
    );

    for (const row of logResult.rows) {
      if (seen.has(row.case_id)) continue;
      let body = row.description ?? "";
      body = body.replace(/^Inbound email[^\n]*\n\nSubject:[^\n]*\n\n/, "").trim();
      if (!body) continue;
      seen.add(row.case_id);
      rows.push({ caseId: row.case_id, subject: row.title ?? "", body });
    }

    return rows;
  } finally {
    client.release();
  }
}

/**
 * Write an AI-generated Latest Update only when it changes the stored value.
 * Latest Update changes are intentionally not Case Log events.
 */
async function updateLatestUpdateField(caseId: string, latestUpdate: string): Promise<boolean> {
  const pool = getD365CrmPool();
  if (!pool) return false;

  const client = await pool.connect();
  try {
    const result = await client.query<{ id: string }>(
      `UPDATE ${SCHEMA}.techdesk_case
       SET latest_update = $1,
           latest_update_is_manual = FALSE,
            latest_update_email_id = NULL,
            latest_update_email_at = NULL
       WHERE id = $2
          AND COALESCE(latest_update_is_manual, FALSE) = FALSE
          AND (
            latest_update IS DISTINCT FROM $1
            OR latest_update_email_id IS NOT NULL
            OR latest_update_email_at IS NOT NULL
          )
        RETURNING id`,
      [latestUpdate, caseId],
    );
    return Boolean(result.rows[0]);
  } finally {
    client.release();
  }
}

/**
 * Backfill latest_update for ALL cases from their most recent email.
 * Runs fire-and-forget at server startup. Never touches ai_summary or description.
 */
export async function runLatestUpdateBackfill(): Promise<void> {
  const cases = await findLatestEmailPerCase();
  logger.info({ total: cases.length }, "ai-backfill: latest-update backfill starting");

  let updated = 0;
  let skipped = 0;
  let errors = 0;

  for (const c of cases) {
    try {
      const latestUpdate = await summariseLatestUpdate({ subject: c.subject, bodyText: c.body });
      if (!latestUpdate) {
        skipped++;
        logger.warn({ caseId: c.caseId }, "ai-backfill: latest-update summariser returned null — skipping");
      } else {
        if (await updateLatestUpdateField(c.caseId, latestUpdate)) {
          updated++;
          logger.info({ caseId: c.caseId }, "ai-backfill: latest_update written");
        } else {
          skipped++;
          logger.info({ caseId: c.caseId }, "ai-backfill: latest_update unchanged — skipping");
        }
      }
    } catch (err) {
      errors++;
      logger.error({ err, caseId: c.caseId }, "ai-backfill: error writing latest_update");
    }
  }

  logger.info({ total: cases.length, updated, skipped, errors }, "ai-backfill: latest-update backfill complete");
}
