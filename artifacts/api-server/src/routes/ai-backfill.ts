/**
 * POST /api/cases/backfill-ai-summaries
 *
 * Triggers the AI backfill for cases that have a stored email snapshot but
 * no ai_summary yet. Streams newline-delimited JSON progress events so the
 * caller can watch in real time, then sends a final summary object.
 *
 * Requires authentication (covered by the global requireAuth middleware).
 */

import { Router } from "express";
import { runAiBackfill } from "../lib/ai-backfill.js";
import { logger } from "../lib/logger.js";

const router = Router();

router.post("/cases/backfill-ai-summaries", async (req, res) => {
  logger.info("ai-backfill: route triggered");

  // Stream newline-delimited JSON so the caller sees progress in real time.
  res.setHeader("Content-Type", "application/x-ndjson");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Transfer-Encoding", "chunked");

  try {
    const summary = await runAiBackfill((progress) => {
      res.write(JSON.stringify({ event: "progress", ...progress }) + "\n");
    });

    res.write(JSON.stringify({ event: "complete", ...summary }) + "\n");
    res.end();
  } catch (err) {
    logger.error({ err }, "ai-backfill: route error");
    res.write(JSON.stringify({ event: "error", message: String(err) }) + "\n");
    res.end();
  }
});

export default router;
