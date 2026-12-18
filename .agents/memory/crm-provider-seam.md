---
name: CRM provider seam
description: How CRM data sources plug in, the interface contract, and key conventions across all three providers (seed, csv, live).
---

# CRM provider seam

## The rule
All CRM data flows through the `CrmProvider` interface in `artifacts/api-server/src/lib/crm-store.ts`. Routes and the cockpit UI never see the underlying source. Three providers exist: seed (default), csv (import snapshot), live (Salesforce REST API).

**Why:** Anti-corruption layer — adding a new CRM source or changing a provider never touches routes or UI.

**How to apply:** When adding a new CRM connector, implement `CrmProvider` and call `activateLiveProvider(provider)` from the connect route. No route or cockpit changes needed for data-fetching changes.

## Interface
```typescript
interface CrmProvider {
  source: "seed" | "csv" | "live";
  importedAt: string | null;
  listAccounts(): CrmAccount[];
  listContacts(): CrmContact[];
  listAssets(): CrmAsset[];
  liveInfo?(): { fetchedAt: string | null; error: string | null; providerName: string };
}
```
`liveInfo()` is optional — only live providers implement it. `getSourceInfo()` calls it to populate `liveFetchedAt`, `liveError`, `liveProvider` fields on the source response.

## Live provider pattern (SalesforceCrmProvider)
- Static factory `SalesforceCrmProvider.create(secrets)` — performs initial fetch before activating; throws on auth/network failure so the connect endpoint returns 503 rather than activating a broken provider.
- TTL cache: 5 min. Background refresh fires when any list method is called and cache is stale. Does NOT block the list call — serves stale data while refreshing.
- Hard stale limit: 15 min. If `lastError` is set AND cache is older than 15 min, list methods throw → routes return 503. This is the "explicit failure, no silent stale data" guarantee.
- Credentials via env vars: `SFDC_LOGIN_URL`, `SFDC_CLIENT_ID`, `SFDC_CLIENT_SECRET`, `SFDC_USERNAME`, `SFDC_PASSWORD`, `SFDC_SECURITY_TOKEN`.

## Type chain — must keep in sync
Three layers, all updated together when the source enum or CrmSourceInfo shape changes:
1. `lib/api-spec/openapi.yaml` — source of truth
2. `lib/api-zod/src/generated/` — server-side zod schemas + TS types; rebuild with `tsc -p tsconfig.json` in `lib/api-zod/`
3. `lib/api-client-react/src/generated/` — cockpit-side TS types; rebuild with `tsc -p tsconfig.json` in `lib/api-client-react/`

Both `dist/` directories are committed and must be rebuilt after source edits or TypeScript will resolve stale `.d.ts` files.

## Normalisation helpers
`normalizePhone` in `crm-import.ts` is reused by the Salesforce provider to normalize Salesforce phone fields to the same `+1 (XXX) XXX-XXXX` format as CSV imports.

## Connect route
`POST /api/crm/connect` — body `{ provider: "salesforce" }`. Returns 400 on missing secrets (with `missingSecrets` list), 503 on unreachable CRM, 200 + source info on success. The list routes (`/crm/accounts`, etc.) catch thrown errors from live providers and return 503.
