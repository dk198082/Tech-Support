/**
 * routes/email-intake.ts
 *
 * Admin endpoints for the email → case auto-intake pipeline.
 *
 *   GET  /api/email-intake/status   — poller health, stats, last result
 *   POST /api/email-intake/trigger  — trigger an immediate poll cycle
 *
 * Both endpoints require an authenticated session (protected by the global
 * requireAuth middleware applied in routes/index.ts).
 */

import { Router } from "express";
import { getPollerStatus, triggerPollNow } from "../lib/email-poller.js";
import { logger } from "../lib/logger.js";
import { getSupportMailboxEmail } from "../lib/support-mailbox.js";

const router = Router();

/**
 * GET /api/email-intake/status
 *
 * Returns current poller state:
 * {
 *   running: boolean,
 *   lastPollAt: string | null,
 *   lastPollResult: string | null,
 *   totalCasesCreated: number,
 *   totalEmailsSkipped: number,
 *   totalErrors: number,
 *   intervalMs: number,
 *   intakeMailbox: string
 * }
 */
router.get("/status", (_req, res) => {
  const status = getPollerStatus();
  res.json({
    ...status,
    intakeMailbox: getSupportMailboxEmail(),
  });
});

/**
 * POST /api/email-intake/trigger
 *
 * Immediately runs a poll cycle regardless of the scheduled interval.
 * Useful for testing the pipeline or processing emails on demand.
 *
 * Returns the updated poller status after the cycle completes.
 */
router.post("/trigger", async (_req, res) => {
  logger.info("email-intake: manual trigger requested");
  try {
    const status = await triggerPollNow();
    res.json({
      triggered: true,
      ...status,
      intakeMailbox: getSupportMailboxEmail(),
    });
  } catch (err) {
    logger.error({ err }, "email-intake: manual trigger failed");
    res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

export default router;
