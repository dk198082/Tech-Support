/**
 * One-shot backfill script — run via tsx from the api-server directory.
 *
 *   cd artifacts/api-server
 *   node_modules/.bin/tsx src/scripts/backfill-ai-summaries.ts
 *
 * Finds all cases that have a stored email snapshot but no ai_summary,
 * generates prose + entity summaries via OpenAI, and writes them back.
 */

import { getD365CrmPool } from "../lib/d365crm-db.js";
import { runAiBackfill } from "../lib/ai-backfill.js";
import { logger } from "../lib/logger.js";

async function main() {
  // Trigger lazy pool initialisation
  const pool = getD365CrmPool();
  if (!pool) {
    console.error("D365CRM_DATABASE_URL not set — cannot run backfill");
    process.exit(1);
  }

  console.log("Starting AI summary backfill…");

  const summary = await runAiBackfill((p) => {
    process.stdout.write(
      `  [${p.processed}/${p.total}] updated=${p.updated} skipped=${p.skipped} errors=${p.errors}\r`,
    );
  });

  process.stdout.write("\n");
  console.log(`Done. updated=${summary.updated} skipped=${summary.skipped} errors=${summary.errors}`);
  process.exit(0);
}

main().catch((err) => {
  logger.error({ err }, "backfill-ai-summaries: fatal error");
  process.exit(1);
});
