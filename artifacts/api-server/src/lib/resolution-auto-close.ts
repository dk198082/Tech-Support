import { getD365CrmPool, type PoolClient } from "./d365crm-db.js";
import { logger } from "./logger.js";
import { reconcileCaseEmailReplies } from "./case-email-reconciliation.js";

/** Only agent/communication activity resets the clock, not AI backfills. */
export async function recordResolutionActivity(caseId: string, existingClient?: PoolClient) {
  const pool = getD365CrmPool();
  if (!existingClient && !pool) return;
  const client = existingClient ?? await pool!.connect();
  try {
    await client.query(
      `UPDATE crm.techdesk_case
          SET resolution_auto_close_at = NOW() + INTERVAL '7 days'
        WHERE id = $1 AND status = 'Pending Resolution'
          AND resolution_data->>'type' = 'no_response'`,
      [caseId],
    );
  } finally {
    if (!existingClient) client.release();
  }
}

/** Closing and its audit entry commit together and are safe across workers. */
export async function closeInactiveResolutions(): Promise<number> {
  const pool = getD365CrmPool();
  if (!pool) return 0;
  // Never close against stale mailbox evidence, including after downtime.
  const decisionAt = await reconcileCaseEmailReplies();
  if (!decisionAt) return 0;
  const client = await pool.connect();
  try {
    const result = await client.query(
      `WITH closed AS (
        UPDATE crm.techdesk_case
           SET status = 'Closed', resolution_auto_close_at = NULL,
               modified_at = to_char(NOW() AT TIME ZONE 'UTC', 'Mon DD, YYYY HH12:MI AM')
         WHERE status = 'Pending Resolution'
           AND resolution_data->>'type' = 'no_response'
           AND resolution_auto_close_at <= $1::timestamptz
        RETURNING id
      )
      INSERT INTO crm.techdesk_case_log (id, case_id, type, actor, timestamp, description)
      SELECT 'auto-close-' || id || '-' || extract(epoch FROM NOW())::text,
             id, 'status_change', 'System', NOW()::text,
             'Case closed automatically after 7 days without further activity (Resolved: No Response).'
        FROM closed
      RETURNING case_id`,
      [decisionAt],
    );
    return result.rows.length;
  } finally {
    client.release();
  }
}

export function startResolutionAutoCloseJob() {
  if (process.env.NODE_ENV === "test" || !getD365CrmPool()) return;
  if (autoCloseTimer) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const closed = await closeInactiveResolutions();
      if (closed) logger.info({ closed }, "Inactive No Response cases closed");
    } catch (err) {
      logger.error({ err }, "Resolution auto-close check failed");
    } finally {
      running = false;
    }
  };
  void tick();
  autoCloseTimer = setInterval(() => void tick(), 60_000);
  autoCloseTimer.unref();
}

let autoCloseTimer: NodeJS.Timeout | undefined;
