import type { CrmAccount, CrmContact, CrmAsset, CrmServiceLocation, CrmSourceInfo } from "@workspace/api-zod";

/**
 * CRM provider layer (anti-corruption seam).
 *
 * The D365 PostgreSQL shadow DB is the single source of truth.
 * The active provider is set at startup by activateD365DbProviderIfConfigured()
 * in crm-d365db.ts; routes wait up to 45 s for it before returning 503.
 */
export interface CrmProvider {
  source: "live";
  importedAt: string | null;
  listAccounts(): CrmAccount[];
  listContacts(): CrmContact[];
  listAssets(): CrmAsset[];
  listServiceLocations(): CrmServiceLocation[];
  createContact?(input: {
    accountId: string;
    name: string;
    phone?: string;
    email?: string;
  }): Promise<CrmContact>;
  createAsset?(input: {
    accountId: string;
    name: string;
    serialNumber: string;
  }): Promise<CrmAsset>;
  reassignContact?(id: string, accountId: string, expectedAccountId: string, actor: string): Promise<CrmContact>;
  reassignAsset?(id: string, accountId: string, expectedAccountId: string, actor: string): Promise<CrmAsset>;
  /** Live-provider diagnostics. */
  liveInfo?(): { fetchedAt: string | null; error: string | null; providerName: string };
  /** Force an immediate re-fetch from the live source. */
  forceRefresh?(): Promise<void>;
}

let activeProvider: CrmProvider | null = null;

// ---------------------------------------------------------------------------
// Startup readiness gate
//
// The D365 PostgreSQL snapshot can take ~30 s to load on first boot (11 k
// accounts, 36 k contacts, 44 k assets).  Rather than immediately returning
// 503 to every CRM request that arrives during that window, routes await this
// promise so they queue silently and resolve normally once the snapshot is ready.
// ---------------------------------------------------------------------------

let _startupResolve: (() => void) | null = null;
let _startupPromise: Promise<void> = new Promise<void>((resolve) => {
  _startupResolve = resolve;
});

function makeStartupPromise() {
  _startupPromise = new Promise<void>((resolve) => {
    _startupResolve = resolve;
  });
}

/**
 * Wait up to `timeoutMs` for the CRM provider to become ready.
 * Returns true if the provider is (or becomes) available within the timeout,
 * false if the timeout expires first.
 */
export async function waitForCrmReady(timeoutMs: number): Promise<boolean> {
  if (activeProvider !== null) return true;
  const timeout = new Promise<false>((resolve) => setTimeout(() => resolve(false), timeoutMs));
  const ready = _startupPromise.then(() => true as const);
  return Promise.race([ready, timeout]);
}

/** Returns the active provider, or null while the DB is still connecting at startup. */
export function getCrmProvider(): CrmProvider | null {
  return activeProvider;
}

export function activateLiveProvider(provider: CrmProvider): void {
  activeProvider = provider;
  // Unblock any requests that were waiting for the startup snapshot.
  _startupResolve?.();
  _startupResolve = null;
}

/** Reset the active provider to null (useful in tests to restore a clean slate). */
export function resetCrmProvider(): void {
  activeProvider = null;
  makeStartupPromise();
}

/**
 * Reset the active provider to null (startup/unconnected state).
 * Intended for use in tests only — production code should never call this.
 */
export function deactivateProvider(): void {
  activeProvider = null;
  makeStartupPromise();
}

export function getSourceInfo(): CrmSourceInfo {
  const provider = activeProvider;
  if (!provider) {
    return {
      source: "live",
      importedAt: null,
      accountCount: 0,
      contactCount: 0,
      assetCount: 0,
      liveFetchedAt: null,
      liveError: "CRM database connecting…",
      liveProvider: "d365db",
    };
  }

  const live = provider.liveInfo?.();

  let accountCount = 0;
  let contactCount = 0;
  let assetCount = 0;
  let countError: string | null = null;

  try {
    accountCount = provider.listAccounts().length;
    contactCount = provider.listContacts().length;
    assetCount = provider.listAssets().length;
  } catch (err) {
    countError = err instanceof Error ? err.message : String(err);
  }

  const liveError = live?.error ?? countError;

  return {
    source: "live",
    importedAt: provider.importedAt,
    accountCount,
    contactCount,
    assetCount,
    liveFetchedAt: live?.fetchedAt ?? null,
    liveError: liveError ?? null,
    liveProvider: live?.providerName ?? "d365db",
  };
}
