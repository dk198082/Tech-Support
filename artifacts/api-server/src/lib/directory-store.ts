import { getGraphToken, GRAPH_BASE } from "./graph-client";
import { getD365CrmPool, listSystemUsers } from "./d365crm-db";
import { logger } from "./logger";

export interface DirectoryUser {
  id: string;
  displayName: string;
  email: string | null;
  jobTitle: string | null;
  department: string | null;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Returns the string only if it looks like a valid RFC-5321 email address.
 * Filters out Azure AD guest UPNs (e.g. name_domain.com#EXT#@tenant.onmicrosoft.com)
 * and domain-only login names so they don't break the Zod .email() validator.
 */
function emailOrNull(value: string | null): string | null {
  if (!value) return null;
  const at = value.indexOf("@");
  if (at <= 0 || at !== value.lastIndexOf("@")) return null;
  if (value.includes("#")) return null;
  const domain = value.slice(at + 1);
  if (!domain.includes(".")) return null;
  return value;
}

function matchesQuery(user: DirectoryUser, query: string): boolean {
  if (!query) return true;
  const haystack = [
    user.displayName,
    user.email,
    user.jobTitle,
    user.department,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

const DIRECTORY_CACHE_TTL_MS = 5 * 60_000;
let cache: { users: DirectoryUser[]; expiresAt: number } | null = null;

// ---------------------------------------------------------------------------
// Source 1 — D365 CRM PostgreSQL (crm.systemuser)
// ---------------------------------------------------------------------------

async function fetchFromD365Db(): Promise<DirectoryUser[] | null> {
  const pool = getD365CrmPool();
  if (!pool) return null;

  try {
    const rows = await listSystemUsers(undefined, 500);
    if (rows.length === 0) return null; // pool connected but no rows — fall through to Graph

    return rows.map((row) => ({
      id: row.systemuserid,
      displayName: stringOrNull(row.fullname) ?? "(unknown)",
      email: emailOrNull(stringOrNull(row.internalemailaddress) ?? stringOrNull(row.domainname)),
      jobTitle: stringOrNull(row.jobtitle),
      department: null, // systemuser has no department column; join with businessunit is a future enhancement
    }));
  } catch (err) {
    logger.warn({ err }, "D365 systemuser query failed — falling back to Graph directory");
    return null;
  }
}

// ---------------------------------------------------------------------------
// Source 2 — Microsoft Graph /users (fallback)
// ---------------------------------------------------------------------------

interface GraphDirectoryUser {
  id?: unknown;
  displayName?: unknown;
  mail?: unknown;
  userPrincipalName?: unknown;
  jobTitle?: unknown;
  department?: unknown;
  accountEnabled?: unknown;
}

interface GraphDirectoryResponse {
  value?: GraphDirectoryUser[];
  "@odata.nextLink"?: string;
}

function normalizeGraphUser(user: GraphDirectoryUser): DirectoryUser | null {
  const id = stringOrNull(user.id);
  const displayName = stringOrNull(user.displayName);
  if (!id || !displayName) return null;

  const rawEmail =
    stringOrNull(user.mail) ?? stringOrNull(user.userPrincipalName);
  return {
    id,
    displayName,
    email: emailOrNull(rawEmail),
    jobTitle: stringOrNull(user.jobTitle),
    department: stringOrNull(user.department),
  };
}

async function fetchFromGraph(): Promise<DirectoryUser[]> {
  const token = await getGraphToken();
  if (!token) {
    throw new Error("Employee directory is not configured (no Graph token and D365 DB unavailable)");
  }

  const params = new URLSearchParams({
    $select: "id,displayName,mail,userPrincipalName,jobTitle,department,accountEnabled",
    $filter: "accountEnabled eq true",
    $orderby: "displayName",
    $top: "100",
  });

  const users: DirectoryUser[] = [];
  let url: string | undefined = `${GRAPH_BASE}/users?${params.toString()}`;

  while (url && users.length < 500) {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ConsistencyLevel: "eventual",
      },
    });
    if (!response.ok) {
      throw new Error(
        `Microsoft Graph directory request failed (${response.status})`,
      );
    }

    const payload = (await response.json()) as GraphDirectoryResponse;
    for (const rawUser of payload.value ?? []) {
      const user = normalizeGraphUser(rawUser);
      if (user) users.push(user);
    }
    url = payload["@odata.nextLink"];
  }

  return users.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

async function fetchDirectoryUsers(): Promise<DirectoryUser[]> {
  // Primary source: D365 CRM PostgreSQL
  const dbUsers = await fetchFromD365Db();
  if (dbUsers !== null) {
    logger.info({ count: dbUsers.length }, "Directory loaded from D365 CRM systemuser table");
    return dbUsers;
  }

  // Fallback: Microsoft Graph
  logger.info("D365 DB unavailable — fetching directory from Microsoft Graph");
  return fetchFromGraph();
}

export async function listDirectoryUsers(
  query?: string,
): Promise<DirectoryUser[]> {
  const normalizedQuery = query?.trim().toLowerCase() ?? "";

  let users: DirectoryUser[];

  if (cache && cache.expiresAt > Date.now()) {
    users = cache.users;
  } else {
    users = await fetchDirectoryUsers();
    cache = { users, expiresAt: Date.now() + DIRECTORY_CACHE_TTL_MS };
  }

  // If a query is provided and source was D365, we can re-query the DB for
  // more precise server-side filtering; for now the cache is small enough
  // that client-side filter is fast and avoids an extra round-trip.
  return users.filter((user) => matchesQuery(user, normalizedQuery));
}

export function resetDirectoryCache(): void {
  cache = null;
}

export function logDirectoryError(err: unknown): void {
  logger.warn({ err }, "Directory lookup failed");
}
