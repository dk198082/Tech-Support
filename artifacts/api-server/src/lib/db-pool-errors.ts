import type { Pool } from "pg";
import type { Logger } from "pino";

/** pg removes failed idle clients itself; observe the error so it is not fatal. */
export function handleIdleDatabaseErrors(pool: Pick<Pool, "on">, logger: Pick<Logger, "warn">) {
  pool.on("error", (error: Error & { code?: string }) => {
    // Never serialize the accompanying pg Client: it contains connection secrets.
    logger.warn(
      { errorName: error.name, databaseErrorCode: error.code },
      "Idle database connection closed; the pool will replace it on demand",
    );
  });
}
