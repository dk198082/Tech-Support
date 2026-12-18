import type { PoolConfig } from "pg";

const VALID_SCHEMA_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function getValidatedAzurePgSchema(): string {
  const raw = (process.env.AZURE_PG_SCHEMA ?? "crm").trim();
  if (!VALID_SCHEMA_RE.test(raw)) {
    throw new Error(`Invalid AZURE_PG_SCHEMA identifier: "${raw}"`);
  }
  return raw;
}

export function isAzurePostgresConfigured(): boolean {
  return Boolean(
    process.env.AZURE_PG_HOST?.trim() &&
      process.env.AZURE_PG_DATABASE?.trim() &&
      process.env.AZURE_PG_USER?.trim() &&
      process.env.AZURE_PG_PASSWORD,
  );
}

export function buildAzurePgPoolConfig(): PoolConfig | null {
  if (!isAzurePostgresConfigured()) return null;

  const targetSchema = getValidatedAzurePgSchema();
  const port = Number(process.env.AZURE_PG_PORT || "5432");
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid AZURE_PG_PORT: "${process.env.AZURE_PG_PORT}"`);
  }

  const sslMode = (process.env.AZURE_PG_SSLMODE ?? "require").trim().toLowerCase();
  const ssl = sslMode === "disable" ? false : { rejectUnauthorized: false };

  return {
    host: process.env.AZURE_PG_HOST!.trim(),
    port,
    database: process.env.AZURE_PG_DATABASE!.trim(),
    user: process.env.AZURE_PG_USER!.trim(),
    password: process.env.AZURE_PG_PASSWORD!,
    ssl,
    options: `-c search_path=${targetSchema},public`,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };
}
