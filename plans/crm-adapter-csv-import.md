# CRM Adapter & Real-Data CSV Import

## What & Why
Introduce real CRM data (Accounts, Contacts, Customer Assets) into the prototype without coupling the cockpit to any CRM's field names, types, or picklist values. Add a formal adapter (anti-corruption) layer behind the existing read-only CRM endpoints, and a CSV import path so real exported CRM data can be loaded and validated first — a live CRM API connector plugs into the same adapter interface later. Case, SLA, and Knowledge tracking remain 100% cockpit-owned; CRM records are referenced only by opaque IDs.

## Done looks like
- The API server exposes a CRM adapter interface (list accounts/contacts/assets) with two implementations: the existing in-memory seed store and a CSV-backed store
- An import endpoint or startup loader accepts CSV files for accounts, contacts, and assets, normalizes them into the cockpit's canonical CRM types (opaque `externalRef` preserved, phone/serial normalization, explicit value mapping), and reports rows that failed validation instead of silently dropping them
- Sample CSV templates are provided in a visible folder so the user can drop in a real CRM export
- The cockpit UI works unchanged against imported data (existing `/crm/*` route contracts untouched)
- Import summary is visible (counts loaded, rows rejected with reasons)

## Out of scope
- Live CRM API connectors (Salesforce/Dynamics) — future adapter implementation
- Writing anything back to the CRM
- Changes to Case, SLA, resolution, or KB models
- Background sync/mirroring; this is load-on-demand

## Steps
1. **Adapter interface** — Define a CRM provider interface on the API server that the routes consume, with the current in-memory store as the default implementation
2. **CSV-backed provider** — Implement a provider that loads accounts, contacts, and assets from CSV files, normalizing into canonical types with an explicit column-mapping config and preserving source record IDs as opaque external references
3. **Import flow & validation report** — Add an upload or file-drop import that validates rows, reports rejects with reasons, and switches the active provider to the imported data
4. **Sample templates & docs** — Provide sample CSV templates and document the mapping rules in the data-model document

## Relevant files
- `artifacts/api-server/src/lib/crm-store.ts`
- `artifacts/api-server/src/routes/crm.ts`
- `artifacts/support-cockpit/src/lib/crm.ts`
- `documents/data-model.md`
