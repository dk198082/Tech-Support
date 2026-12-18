import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import {
  buildAzurePgPoolConfig,
  getValidatedAzurePgSchema,
  isAzurePostgresConfigured,
} from "./azure-config";

const { Pool } = pg;

export {
  buildAzurePgPoolConfig,
  getValidatedAzurePgSchema,
  isAzurePostgresConfigured,
};

export const isAzurePostgresActive = isAzurePostgresConfigured();
export const activeSchema = isAzurePostgresActive ? getValidatedAzurePgSchema() : "public";

const azureConfig = buildAzurePgPoolConfig();

if (!azureConfig && !process.env.DATABASE_URL) {
  throw new Error(
    "Azure PostgreSQL secrets (AZURE_PG_HOST, AZURE_PG_DATABASE, AZURE_PG_USER, AZURE_PG_PASSWORD) or DATABASE_URL must be set.",
  );
}

export const pool = azureConfig
  ? new Pool(azureConfig)
  : new Pool({ connectionString: process.env.DATABASE_URL });

export const db = drizzle(pool, { schema });

export * from "./schema";
