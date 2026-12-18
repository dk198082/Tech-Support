/**
 * D365DbCrmProvider — CrmProvider backed by the Azure PostgreSQL CRM shadow DB.
 *
 * Schema: crm (database: D365crm)
 *   crm.account        PK: accountid
 *   crm.contact        FK: parentcustomerid → crm.account.accountid
 *   crm.customerasset  FK: accountid        → crm.account.accountid
 *
 * Data is loaded into memory at startup. Stale access checks complete source
 * ID/content manifests and hydrates only changed rows (full reload on demand).
 * list* methods return synchronously from the in-memory cache so they satisfy
 * the CrmProvider interface without any async complications.
 *
 * Auto-activated by activateD365DbProviderIfConfigured() in app.ts when
 * D365CRM_DATABASE_URL is present.
 */

import type { CrmAccount, CrmContact, CrmAsset, CrmServiceLocation } from "@workspace/api-zod";
import type { CrmProvider } from "./crm-store.js";
import { activateLiveProvider } from "./crm-store.js";
import { isAzurePostgresConfigured } from "@workspace/db/azure-config";
import { getD365CrmPool, type PoolClient } from "./d365crm-db.js";
import { logger } from "./logger.js";
import { loadAccountOverrides, applyAccountOverrides, persistReassignment, CrmReassignmentError } from "./crm-reassignment.js";
import { refreshTable, type TableSnapshot, type SnapshotTable } from "./crm-snapshot-refresh.js";
export { fetchAllRows } from "./crm-snapshot-refresh.js";

const CACHE_TTL_MS = 5 * 60 * 1000;       // refresh every 5 min
const STALE_LIMIT_MS = 15 * 60 * 1000;    // hard-fail if cache > 15 min old with an error

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "N/A";
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+1 (${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  return trimmed;
}

interface CrmSnapshot {
  accounts: CrmAccount[];
  contacts: CrmContact[];
  assets: CrmAsset[];
  serviceLocations: CrmServiceLocation[];
  fetchedAt: string;
}

/** Pick the first non-empty value from a row using a list of candidate column names. */
function col(row: Record<string, unknown>, ...names: string[]): string {
  for (const name of names) {
    const val = row[name];
    if (val != null && String(val).trim() !== "") return String(val).trim();
  }
  return "";
}

export function mapD365AssetRow(row: Record<string, unknown>): CrmAsset {
  const id = col(row, "customerassetid", "assetid", "msdyn_customerassetid", "id");
  const accountId = col(row, "accountid", "parentaccountid", "_msdyn_account_value");
  const name = col(row, "name", "assetname", "msdyn_name", "productname") || "Unnamed asset";
  const serialNumber = col(row, "cf_serialnumber", "serialnumber", "msdyn_serialnumber", "serial", "sn") || "N/A";
  const modelNumber = col(row, "cf_modelnumber", "modelnumber", "model") || undefined;
  const serviceLocationId = col(row, "servicelocationid", "_servicelocationid_value") || undefined;
  return { id, accountId, name, serialNumber, modelNumber, serviceLocationId };
}

export interface TechDeskContactInput {
  accountId: string;
  name: string;
  phone?: string;
  email?: string;
}

export interface TechDeskAssetInput {
  accountId: string;
  name: string;
  serialNumber: string;
}

/**
 * Insert a TechDesk-owned contact using the caller's database client.
 *
 * Keeping the client at the boundary lets standalone CRM creation use the
 * same normalization and row mapping as atomic case creation without
 * breaking the case transaction.
 */
export async function insertTechDeskContact(
  client: PoolClient,
  input: TechDeskContactInput,
): Promise<CrmContact> {
  const result = await client.query<{
    id: string;
    account_id: string;
    name: string;
    phone: string;
    email: string | null;
  }>(
    `INSERT INTO crm.techdesk_contact (account_id, name, phone, email)
     VALUES ($1, $2, $3, $4)
     RETURNING id, account_id, name, phone, email`,
    [
      input.accountId,
      input.name.trim(),
      input.phone?.trim() || "N/A",
      input.email?.trim().toLowerCase() || null,
    ],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Contact was not returned after creation.");

  return {
    id: row.id,
    accountId: row.account_id,
    name: row.name,
    phone: row.phone,
    email: row.email || undefined,
  };
}

/** Insert a TechDesk-owned asset using the caller's database client. */
export async function insertTechDeskAsset(
  client: PoolClient,
  input: TechDeskAssetInput,
): Promise<CrmAsset> {
  const result = await client.query<{
    id: string;
    account_id: string;
    name: string;
    serial_number: string;
  }>(
    `INSERT INTO crm.techdesk_asset (account_id, name, serial_number)
     VALUES ($1, $2, $3)
     RETURNING id, account_id, name, serial_number`,
    [input.accountId, input.name.trim(), input.serialNumber.trim()],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Asset was not returned after creation.");

  return {
    id: row.id,
    accountId: row.account_id,
    name: row.name,
    serialNumber: row.serial_number,
  };
}

const TABLES: SnapshotTable[] = [
  { query: "SELECT * FROM crm.account WHERE name IS NOT NULL", orderBy: "name, accountid", idColumn: "accountid" },
  { query: "SELECT * FROM crm.contact", orderBy: "contactid", idColumn: "contactid" },
  { query: "SELECT * FROM crm.techdesk_contact", orderBy: "id", idColumn: "id", optional: true },
  { query: "SELECT * FROM crm.customerasset", orderBy: "msdyn_customerassetid", idColumn: "msdyn_customerassetid" },
  { query: "SELECT * FROM crm.techdesk_asset", orderBy: "id", idColumn: "id", optional: true },
  { query: "SELECT * FROM crm.cf_servicelocation WHERE is_deleted IS NOT TRUE", orderBy: "cf_servicelocationid", idColumn: "cf_servicelocationid", optional: true },
];

interface RefreshState { snapshot: CrmSnapshot; tables: TableSnapshot[]; assignmentsKey: string }

interface RefreshState { snapshot: CrmSnapshot; tables: TableSnapshot[]; assignmentsKey: string }

interface RefreshState { snapshot: CrmSnapshot; tables: TableSnapshot[]; assignmentsKey: string }

interface RefreshState { snapshot: CrmSnapshot; tables: TableSnapshot[]; assignmentsKey: string }

async function fetchSnapshot(previous?: RefreshState, force = false): Promise<RefreshState> {
  const pool = getD365CrmPool();
  if (!pool) throw new Error("D365CRM_DATABASE_URL not configured");

  // Reserve capacity in the five-connection pool for bounded case reads and
  // saves during cold-start/refresh. Bulk hydration must not occupy every slot.
  const startedAt = new Date().toISOString();
  const jobs = TABLES.map((table, index) => () => refreshTable(table, previous?.tables[index], force));
  const results: TableSnapshot[] = [];
  let next = 0;
  const outcomes = await Promise.allSettled([0, 1].map(async () => {
    while (next < jobs.length) {
      const index = next++;
      results[index] = await jobs[index]();
    }
  }));
  const failed = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
  if (failed) throw failed.reason;
  // Overrides have their own lifecycle (including moves made by other API
  // instances). Never use a native-row manifest as their invalidation marker.
  const assignments = await loadAccountOverrides();
  const assignmentsKey = JSON.stringify(assignments.map(row => JSON.stringify(row)).sort());
  if (!force && previous && results.every((table, i) => table === previous.tables[i]) &&
      assignmentsKey === previous.assignmentsKey) {
    return { ...previous, snapshot: { ...previous.snapshot, fetchedAt: startedAt } };
  }
  const [accRows, conRows, techDeskConRows, assetRows, techDeskAssetRows, svcLocRows] = results.map(table => table.rows);
  const snapshot = await mapCrmRows(accRows, conRows, techDeskConRows, assetRows, techDeskAssetRows, svcLocRows, assignments);
  // The oldest read bounds freshness, not the time the last mapping finished.
  return { snapshot: { ...snapshot, fetchedAt: startedAt }, tables: results, assignmentsKey };
}

/** Shared normalization for bulk administrative lookups and bounded workspace reads. */
export async function mapCrmRows(
  accRows: Record<string, unknown>[], conRows: Record<string, unknown>[],
  techDeskConRows: Record<string, unknown>[], assetRows: Record<string, unknown>[],
  techDeskAssetRows: Record<string, unknown>[], svcLocRows: Record<string, unknown>[],
  assignments?: Awaited<ReturnType<typeof loadAccountOverrides>>,
): Promise<CrmSnapshot> {
  // Map accounts — PK is accountid
  const accounts: CrmAccount[] = accRows
    .map((r) => ({
      id: col(r, "accountid", "id"),
      name: col(r, "name", "accountname", "companyname"),
      accountNumberUs: col(r, "cf_accountnumberus") || undefined,
      accountNumberUk: col(r, "cf_accountnumberuk") || undefined,
    }))
    .filter((a) => a.id && a.name);

  const accountIds = new Set(accounts.map((a) => a.id));

  // Map contacts — FK is parentcustomerid → crm.account.accountid
  const contacts: CrmContact[] = conRows
    .map((r) => {
      const id = col(r, "contactid", "id");
      const accountId = col(r, "parentcustomerid", "accountid", "parentaccountid");
      const name =
        col(r, "fullname") ||
        [col(r, "firstname", "givenname"), col(r, "lastname", "surname")].filter(Boolean).join(" ");
      const phone = normalizePhone(col(r, "telephone1", "mobilephone", "phone"));
      const email = col(r, "emailaddress1", "emailaddress2") || undefined;
      return { id, accountId, name, phone, email };
    })
    .filter((c) => c.id && c.name);

  const techDeskContacts: CrmContact[] = techDeskConRows
    .map((r) => ({
      id: col(r, "id"),
      accountId: col(r, "account_id"),
      name: col(r, "name"),
      phone: col(r, "phone") || "N/A",
      email: col(r, "email") || undefined,
    }))
    .filter((c) => c.id && c.name);

  contacts.push(...techDeskContacts);

  // Map assets — FK is accountid → crm.account.accountid
  // PK candidates: customerassetid, assetid, msdyn_customerassetid, id
  const assets: CrmAsset[] = assetRows
    .map(mapD365AssetRow)
    .filter((a) => a.id);

  const techDeskAssets: CrmAsset[] = techDeskAssetRows
    .map((r) => ({
      id: col(r, "id"),
      accountId: col(r, "account_id"),
      name: col(r, "name"),
      serialNumber: col(r, "serial_number") || "N/A",
    }))
    .filter((a) => a.id && a.name);

  assets.push(...techDeskAssets);

  // Map service locations — PK is cf_servicelocationid, FK is cf_account → crm.account.accountid
  const serviceLocations: CrmServiceLocation[] = svcLocRows
    .map((r) => ({
      id: col(r, "cf_servicelocationid", "id"),
      accountId: col(r, "cf_account", "accountid"),
      name: col(r, "cf_name", "name") || "Unnamed location",
      serviceLocId: col(r, "cf_servicelocid") || undefined,
      addressName: col(r, "cf_addressname") || undefined,
      street1: col(r, "cf_street1") || undefined,
      street2: col(r, "cf_street2") || undefined,
      city: col(r, "cf_city") || undefined,
      state: col(r, "cf_state") || undefined,
      zipCode: col(r, "cf_zippostalcode") || undefined,
      country: col(r, "cf_countryregion") || undefined,
      specialInstructions: col(r, "cf_specialinstructions") || undefined,
      serviceContactId: col(r, "cf_servicecontact") || undefined,
      statecode: typeof r["statecode"] === "number" ? r["statecode"] : undefined,
    }))
    .filter((s) => s.id && s.accountId && accountIds.has(s.accountId));

  // TechDesk records share the served contact/asset collections with Dynamics.
  // A collision across the two sources must not be published to Customer Lookup.
  for (const [label, records] of [
    ["accounts", accounts], ["contacts", contacts], ["assets", assets], ["service locations", serviceLocations],
  ] as const) {
    const ids = records.map((record) => record.id);
    if (new Set(ids).size !== ids.length) {
      throw new Error(`D365 DB snapshot integrity failed for ${label}: loaded total=${ids.length}, loaded distinct IDs=${new Set(ids).size}`);
    }
  }

  logger.debug(
    { accounts: accounts.length, contacts: contacts.length, assets: assets.length, serviceLocations: serviceLocations.length },
    "D365 DB snapshot fetched",
  );

  // Read overrides last so a slow native snapshot does not unnecessarily serve an older move.
  assignments ??= await loadAccountOverrides();
  return {
    accounts,
    contacts: applyAccountOverrides(contacts, "contact", assignments, accountIds).filter(c => accountIds.has(c.accountId)),
    assets: applyAccountOverrides(assets, "asset", assignments, accountIds).filter(a => accountIds.has(a.accountId)),
    serviceLocations, fetchedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Provider class
// ---------------------------------------------------------------------------

export class D365DbCrmProvider implements CrmProvider {
  readonly source = "live" as const;
  readonly importedAt: string | null;

  private cache: CrmSnapshot;
  private lastError: string | null = null;
  private refreshPromise: Promise<void> | null = null;
  private retryAfter = 0;
  private mutationVersion = 0;
  private refreshState: RefreshState;

  private constructor(initial: RefreshState) {
    this.refreshState = initial;
    this.cache = initial.snapshot;
    this.importedAt = initial.snapshot.fetchedAt;
  }

  /** Factory: performs the initial data load. Throws if the DB is unreachable. */
  static async create(): Promise<D365DbCrmProvider> {
    const initial = await fetchSnapshot();
    const snapshot = initial.snapshot;
    logger.info(
      {
        accounts: snapshot.accounts.length,
        contacts: snapshot.contacts.length,
        assets: snapshot.assets.length,
        serviceLocations: snapshot.serviceLocations.length,
      },
      "D365 DB CRM provider loaded",
    );
    return new D365DbCrmProvider(initial);
  }

  // ---- CrmProvider interface -----------------------------------------------

  listAccounts(): CrmAccount[] {
    this.triggerRefreshIfStale();
    this.throwIfTooStale();
    return this.cache.accounts;
  }

  listContacts(): CrmContact[] {
    this.triggerRefreshIfStale();
    this.throwIfTooStale();
    return this.cache.contacts;
  }

  async createContact(input: {
    accountId: string;
    name: string;
    phone?: string;
    email?: string;
  }): Promise<CrmContact> {
    if (!this.cache.accounts.some((account) => account.id === input.accountId)) {
      throw new Error("The selected customer account no longer exists.");
    }
    const pool = getD365CrmPool();
    if (!pool) throw new Error("CRM database unavailable");

    const client = await pool.connect();
    let contact: CrmContact;
    try {
      contact = await insertTechDeskContact(client, input);
    } finally {
      client.release();
    }
    this.cache = {
      ...this.cache,
      contacts: [...this.cache.contacts, contact],
    };
    this.mutationVersion++;
    return contact;
  }

  listAssets(): CrmAsset[] {
    this.triggerRefreshIfStale();
    this.throwIfTooStale();
    return this.cache.assets;
  }

  async createAsset(input: {
    accountId: string;
    name: string;
    serialNumber: string;
  }): Promise<CrmAsset> {
    if (!this.cache.accounts.some((account) => account.id === input.accountId)) {
      throw new Error("The selected customer account no longer exists.");
    }
    const pool = getD365CrmPool();
    if (!pool) throw new Error("CRM database unavailable");

    const client = await pool.connect();
    let asset: CrmAsset;
    try {
      asset = await insertTechDeskAsset(client, input);
    } finally {
      client.release();
    }
    this.cache = {
      ...this.cache,
      assets: [...this.cache.assets, asset],
    };
    this.mutationVersion++;
    return asset;
  }

  listServiceLocations(): CrmServiceLocation[] {
    this.triggerRefreshIfStale();
    this.throwIfTooStale();
    return this.cache.serviceLocations;
  }

  liveInfo(): { fetchedAt: string | null; error: string | null; providerName: string } {
    return {
      fetchedAt: this.cache.fetchedAt,
      error: this.lastError,
      providerName: "d365db",
    };
  }

  async forceRefresh(): Promise<void> {
    // Never mistake an in-flight incremental check (or its failure) for a
    // successful recovery. All callers observe the actual full-refresh result.
    while (this.refreshPromise) await this.refreshPromise.catch(() => {});
    return this.startRefresh(true);
  }

  private startRefresh(force: boolean): Promise<void> {
    const promise = this.refresh(force);
    this.refreshPromise = promise;
    return promise;
  }

  private async refresh(force: boolean): Promise<void> {
    try {
      const version = this.mutationVersion;
      const state = await fetchSnapshot(this.refreshState, force);
      if (version !== this.mutationVersion) {
        throw new Error("CRM changed during refresh; retry to obtain a complete current snapshot.");
      }
      this.cache = state.snapshot;
      this.refreshState = state;
      this.lastError = null;
      this.retryAfter = 0;
    } catch (err: unknown) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.retryAfter = Date.now() + 30_000;
      throw err;
    } finally {
      this.refreshPromise = null;
    }
  }

  async reassignContact(id: string, accountId: string, expectedAccountId: string, actor: string): Promise<CrmContact> {
    const record = this.listContacts().find(c => c.id === id);
    if (!record) throw new CrmReassignmentError(404, "Contact not found.");
    this.validateDestination(accountId);
    await this.persistMove("contact", id, accountId, expectedAccountId, actor);
    const updated = { ...record, accountId };
    this.cache = { ...this.cache, contacts: this.cache.contacts.map(c => c.id === id ? updated : c) };
    this.mutationVersion++;
    return updated;
  }

  async reassignAsset(id: string, accountId: string, expectedAccountId: string, actor: string): Promise<CrmAsset> {
    const record = this.listAssets().find(a => a.id === id);
    if (!record) throw new CrmReassignmentError(404, "Asset not found.");
    this.validateDestination(accountId);
    const source = await this.persistMove("asset", id, accountId, expectedAccountId, actor);
    const serviceLocationId = accountId === source.sourceAccountId ? col(source.record, "servicelocationid", "_servicelocationid_value") || undefined : undefined;
    const updated = { ...record, accountId, serviceLocationId };
    this.cache = { ...this.cache, assets: this.cache.assets.map(a => a.id === id ? updated : a) };
    this.mutationVersion++;
    return updated;
  }

  private validateDestination(id: string) {
    if (!this.listAccounts().some(a => a.id === id)) throw new CrmReassignmentError(404, "Destination account not found.");
  }

  private async persistMove(kind: "contact" | "asset", id: string, accountId: string, expectedAccountId: string, actor: string) {
    try { return await persistReassignment(kind, id, accountId, expectedAccountId, actor); }
    catch (error) {
      if (error instanceof CrmReassignmentError && error.currentAccountId) {
        const key = kind === "contact" ? "contacts" : "assets";
        this.cache = { ...this.cache, [key]: this.cache[key].map(r => r.id === id ? { ...r, accountId: error.currentAccountId, ...(kind === "asset" ? { serviceLocationId: undefined } : {}) } : r) };
        this.mutationVersion++;
      }
      throw error;
    }
  }

  // ---- Internal helpers ----------------------------------------------------

  private cacheAgeMs(): number {
    return Date.now() - new Date(this.cache.fetchedAt).getTime();
  }

  private triggerRefreshIfStale(): void {
    if (this.refreshPromise || Date.now() < this.retryAfter || this.cacheAgeMs() < CACHE_TTL_MS) return;
    void this.startRefresh(false).catch((err: unknown) => {
      logger.warn({ err }, "D365 DB CRM background refresh failed");
    });
  }

  private throwIfTooStale(): void {
    if (this.lastError !== null && this.cacheAgeMs() > STALE_LIMIT_MS) {
      throw new Error(
        `D365 CRM data is unavailable (cache is ${Math.round(this.cacheAgeMs() / 60000)} min old, last error: ${this.lastError})`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Startup activation
// ---------------------------------------------------------------------------

/**
 * Called from app.ts at startup. If D365CRM_DATABASE_URL is set, loads the
 * CRM data from the shadow DB and activates the provider. Retries up to 5 times
 * with exponential backoff so transient Azure connection issues don't permanently
 * disable the CRM. Falls back silently if the secret is absent.
 */
export async function activateD365DbProviderIfConfigured(): Promise<void> {
  if (!isAzurePostgresConfigured() && !process.env.D365CRM_DATABASE_URL) {
    logger.error("AZURE_PG_* and D365CRM_DATABASE_URL are not set — CRM will be unavailable. Add the secrets and restart.");
    return;
  }

  const MAX_ATTEMPTS = 5;
  const BASE_DELAY_MS = 5_000;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      logger.info({ attempt, maxAttempts: MAX_ATTEMPTS }, "D365 DB CRM provider: loading initial snapshot…");
      const provider = await D365DbCrmProvider.create();
      activateLiveProvider(provider);
      logger.info({ attempt }, "D365 DB CRM provider activated");
      return;
    } catch (err) {
      const delay = BASE_DELAY_MS * Math.pow(2, attempt - 1); // 5s, 10s, 20s, 40s, 80s
      if (attempt < MAX_ATTEMPTS) {
        logger.warn({ err, attempt, delayMs: delay }, "D365 DB CRM provider failed to initialise — will retry");
        await new Promise((resolve) => setTimeout(resolve, delay));
      } else {
        logger.error({ err, attempt }, "D365 DB CRM provider failed to initialise after all retries — CRM will be unavailable");
      }
    }
  }
}
