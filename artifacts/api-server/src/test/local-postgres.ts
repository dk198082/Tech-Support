import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";

/**
 * Isolated PostgreSQL, never the configured application/production database.
 * Requires initdb/pg_ctl on PATH. Unix socket only; no TCP listener or secrets.
 */
export function startLocalPostgres() {
  const root = mkdtempSync(join(tmpdir(), "outlook-pg-"));
  const data = join(root, "data");
  try {
    execFileSync("initdb", ["-D", data, "-U", "test", "--auth=trust", "--no-locale", "--encoding=UTF8"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", join(root, "postgres.log"), "-o",
      `-F -k ${root} -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  const config = { host: root, user: "test", database: "postgres", port: 5432, connectionTimeoutMillis: 2500 };
  return {
    pool: (max: number) => new Pool({ ...config, max }),
    stop() {
      try { execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" }); }
      finally { rmSync(root, { recursive: true, force: true }); }
    },
  };
}
