/**
 * Azure PostgreSQL connection for the Dynamics 365 CRM database.
 *
 * Schema layout (schema: crm, database: D365crm):
 *
 *   crm.account        — accounts / customers  (PK: accountid)
 *   crm.contact        — contacts              (FK: parentcustomerid → crm.account.accountid)
 *   crm.customerasset  — assets                (FK: accountid        → crm.account.accountid)
 *
 * Activated when D365CRM_DATABASE_URL is set. Falls back gracefully so the
 * rest of the API server continues to operate without it.
 *
 * Connection string format:
 *   postgresql://user:password@host:5432/D365crm?sslmode=require
 */

import { Pool, type PoolClient, type PoolConfig } from "pg";
import { buildAzurePgPoolConfig, getValidatedAzurePgSchema, isAzurePostgresConfigured } from "@workspace/db/azure-config";
import { logger } from "./logger.js";
import { CaseDatabaseError } from "./case-database-error.js";

// Re-export for use in other modules
export type { PoolClient };

const CRM_SCHEMA = getValidatedAzurePgSchema();

// ---------------------------------------------------------------------------
// Row types
// ---------------------------------------------------------------------------

export interface AccountRow {
  accountid: string;
  name: string;
  telephone1?: string | null;
  emailaddress1?: string | null;
  address1_city?: string | null;
  address1_country?: string | null;
  statecode?: number | null;       // 0 = active, 1 = inactive
  [key: string]: unknown;
}

export interface ContactRow {
  contactid: string;
  fullname?: string | null;
  firstname?: string | null;
  lastname?: string | null;
  emailaddress1?: string | null;
  telephone1?: string | null;
  parentcustomerid: string;        // FK → crm.account.accountid
  [key: string]: unknown;
}

export interface CustomerAssetRow {
  customerassetid: string;
  accountid: string;               // FK → crm.account.accountid
  cf_serialnumber?: string | null; // Custom field — only serial column in this org
  statecode?: number | null;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Pool singleton
// ---------------------------------------------------------------------------

/**
 * Parse a postgresql:// URL into individual pg.PoolConfig parameters.
 *
 * Using individual parameters instead of `connectionString` avoids the
 * `pg-connection-string` URL parser choking on passwords that contain
 * unencoded special characters such as @, #, %, $, ^.
 *
 * Strategy: find the LAST '@' before the host — everything before it is
 * the user:password pair, everything after is host:port/database.
 */
function parsePoolConfig(urlStr: string): PoolConfig {
  const protoEnd = urlStr.indexOf("://");
  if (protoEnd === -1) throw new Error("D365CRM_DATABASE_URL must be a postgresql:// URL");

  const afterProto = urlStr.slice(protoEnd + 3);
  const lastAt = afterProto.lastIndexOf("@");
  if (lastAt === -1) throw new Error("D365CRM_DATABASE_URL must include user:password@host");

  const userInfo = afterProto.slice(0, lastAt);
  const hostPath = afterProto.slice(lastAt + 1);

  const colonInUser = userInfo.indexOf(":");
  const user = colonInUser >= 0 ? userInfo.slice(0, colonInUser) : userInfo;
  const password = colonInUser >= 0 ? userInfo.slice(colonInUser + 1) : "";

  const qIdx = hostPath.indexOf("?");
  const pathPart = qIdx >= 0 ? hostPath.slice(0, qIdx) : hostPath;
  const query = qIdx >= 0 ? hostPath.slice(qIdx + 1) : "";

  const slashIdx = pathPart.indexOf("/");
  const hostPort = slashIdx >= 0 ? pathPart.slice(0, slashIdx) : pathPart;
  const database = slashIdx >= 0 ? pathPart.slice(slashIdx + 1) : "";

  const colonInHost = hostPort.lastIndexOf(":");
  const host = colonInHost >= 0 ? hostPort.slice(0, colonInHost) : hostPort;
  const port = colonInHost >= 0 ? parseInt(hostPort.slice(colonInHost + 1), 10) : 5432;

  return {
    host,
    port,
    database,
    user,
    password,
    // Azure PostgreSQL always requires SSL — force it regardless of whether
    // sslmode=require appears in the connection string.
    ssl: { rejectUnauthorized: false },
  };
}

let _pool: Pool | null = null;

export function isD365CrmConfigured(): boolean {
  return isAzurePostgresConfigured() || Boolean(process.env.D365CRM_DATABASE_URL);
}

export function getD365CrmPool(): Pool | null {
  if (_pool) return _pool;

  let poolConfig: PoolConfig | null = null;
  try {
    poolConfig = buildAzurePgPoolConfig();
  } catch (err) {
    logger.error({ err }, "AZURE_PG_* configuration is invalid");
    return null;
  }

  if (!poolConfig) {
    const connStr = process.env.D365CRM_DATABASE_URL;
    if (!connStr) {
      logger.warn("AZURE_PG_* and D365CRM_DATABASE_URL not set — Azure CRM database unavailable");
      return null;
    }
    try {
      poolConfig = parsePoolConfig(connStr);
    } catch (err) {
      logger.error({ err }, "D365CRM_DATABASE_URL could not be parsed — check the connection string format");
      return null;
    }
  }

  _pool = new Pool({
    ...poolConfig,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  _pool.on("error", (err: Error) => {
    logger.error({ err }, "D365 CRM pool error");
  });

  return _pool;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Diagnose acquisition failures without logging connection strings or queries. */
export async function acquireOutlookCaseClient(): Promise<PoolClient> {
  const pool = getD365CrmPool();
  if (!pool) throw new CaseDatabaseError();
  const started = Date.now();
  try { return await pool.connect(); }
  catch (error) {
    logger.warn({
      dependency: "case_database", phase: "outlook_acquire",
      elapsedMs: Date.now() - started,
      total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount,
    }, "Outlook database connection unavailable");
    throw new CaseDatabaseError(error);
  }
}

/** Test the connection and return the server version string, or null if not configured. */
export async function testD365CrmConnection(): Promise<string | null> {
  const pool = getD365CrmPool();
  if (!pool) return null;

  const client = await pool.connect();
  try {
    const result = await client.query<{ version: string }>("SELECT version()");
    return result.rows[0]?.version ?? null;
  } finally {
    client.release();
  }
}

/** List all tables in the crm schema. */
export async function listD365CrmTables(): Promise<string[]> {
  const pool = getD365CrmPool();
  if (!pool) return [];

  const client = await pool.connect();
  try {
    const result = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename`,
      [CRM_SCHEMA],
    );
    return result.rows.map((r: { tablename: string }) => r.tablename);
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Account queries
// ---------------------------------------------------------------------------

/** Search accounts by name (case-insensitive prefix/contains match). */
export async function searchAccounts(
  query: string,
  limit = 25,
): Promise<AccountRow[]> {
  const pool = getD365CrmPool();
  if (!pool) return [];

  const client = await pool.connect();
  try {
    const result = await client.query<AccountRow>(
      `SELECT * FROM ${CRM_SCHEMA}.account
       WHERE name ILIKE $1
       ORDER BY name
       LIMIT $2`,
      [`%${query}%`, limit],
    );
    return result.rows;
  } finally {
    client.release();
  }
}

/** Fetch a single account by its accountid. */
export async function getAccountById(
  accountId: string,
): Promise<AccountRow | null> {
  const pool = getD365CrmPool();
  if (!pool) return null;

  const client = await pool.connect();
  try {
    const result = await client.query<AccountRow>(
      `SELECT * FROM ${CRM_SCHEMA}.account WHERE accountid = $1 LIMIT 1`,
      [accountId],
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Contact queries
// ---------------------------------------------------------------------------

/** Return all contacts linked to an account via parentcustomerid. */
export async function getContactsByAccount(
  accountId: string,
): Promise<ContactRow[]> {
  const pool = getD365CrmPool();
  if (!pool) return [];

  const client = await pool.connect();
  try {
    const result = await client.query<ContactRow>(
      `SELECT * FROM ${CRM_SCHEMA}.contact
       WHERE parentcustomerid = $1
       ORDER BY fullname`,
      [accountId],
    );
    return result.rows;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// System user queries  (directory / employee lookup)
// ---------------------------------------------------------------------------

export interface SystemUserRow {
  systemuserid: string;
  fullname: string | null;
  firstname: string | null;
  lastname: string | null;
  jobtitle: string | null;
  internalemailaddress: string | null;
  domainname: string | null;
  isdisabled: boolean | null;
  isintegrationuser: boolean | null;
  islicensed: boolean | null;
  [key: string]: unknown;
}

/**
 * Return active, licensed, non-integration system users.
 * Excludes obvious service/bot accounts (fullname starting with # or null).
 * Optionally filters by a search string (name, email, jobtitle).
 */
export async function listSystemUsers(
  query?: string,
  limit = 500,
): Promise<SystemUserRow[]> {
  const pool = getD365CrmPool();
  if (!pool) return [];

  const client = await pool.connect();
  try {
    if (query && query.trim()) {
      const pattern = `%${query.trim().toLowerCase()}%`;
      const result = await client.query<SystemUserRow>(
        `SELECT systemuserid, fullname, firstname, lastname, jobtitle,
                internalemailaddress, domainname, isdisabled, isintegrationuser, islicensed
         FROM ${CRM_SCHEMA}.systemuser
         WHERE isdisabled = false
           AND isintegrationuser = false
           AND islicensed = true
           AND fullname IS NOT NULL
           AND fullname NOT LIKE '#%'
           AND (
             LOWER(fullname) LIKE $1
             OR LOWER(COALESCE(internalemailaddress, '')) LIKE $1
             OR LOWER(COALESCE(jobtitle, '')) LIKE $1
           )
         ORDER BY fullname
         LIMIT $2`,
        [pattern, limit],
      );
      return result.rows;
    }

    const result = await client.query<SystemUserRow>(
      `SELECT systemuserid, fullname, firstname, lastname, jobtitle,
              internalemailaddress, domainname, isdisabled, isintegrationuser, islicensed
       FROM ${CRM_SCHEMA}.systemuser
       WHERE isdisabled = false
         AND isintegrationuser = false
         AND islicensed = true
         AND fullname IS NOT NULL
         AND fullname NOT LIKE '#%'
       ORDER BY fullname
       LIMIT $1`,
      [limit],
    );
    return result.rows;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Customer asset queries
// ---------------------------------------------------------------------------

/** Return all customer assets linked to an account. */
export async function getAssetsByAccount(
  accountId: string,
): Promise<CustomerAssetRow[]> {
  const pool = getD365CrmPool();
  if (!pool) return [];

  const client = await pool.connect();
  try {
    const result = await client.query<CustomerAssetRow>(
      `SELECT * FROM ${CRM_SCHEMA}.customerasset
       WHERE accountid = $1
       ORDER BY cf_serialnumber NULLS LAST`,
      [accountId],
    );
    return result.rows;
  } finally {
    client.release();
  }
}
