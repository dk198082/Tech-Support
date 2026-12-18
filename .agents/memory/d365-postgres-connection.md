---
name: D365 PostgreSQL connection quirks
description: Hard-won lessons connecting to Azure PostgreSQL (D365CRM) from the API server
---

## Rules

1. **Never pass `connectionString` to `pg.Pool` directly** — the `pg-connection-string` parser calls `new URL(...)` internally and throws `ERR_INVALID_URL` if the password contains special characters (`@`, `#`, `%`, `$`). Always use `parsePoolConfig()` in `d365crm-db.ts` which splits the URL manually, finding the LAST `@` to separate user:password from host.

2. **Always force SSL unconditionally** — Azure PostgreSQL rejects unencrypted connections with `no pg_hba.conf entry ... no encryption`. Do not check `sslmode=require` in the URL — just always set `ssl: { rejectUnauthorized: false }` in the pool config.

3. **Never call `Promise.all` with multiple queries on the same `pg.Client`** — pg serialises per client; doing so triggers a DeprecationWarning and caused silent failures. Acquire a separate pool connection per concurrent query: `const [c1, c2, c3] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])`.

4. **Use `SELECT *` with a flexible `col()` helper** — the actual column names in `crm.customerasset` differ from the D365 documentation (`customerassetid` does not exist). The `col(row, ...candidates)` helper tries multiple candidate names so the mapper is resilient to schema drift.

5. **Page CRM snapshots in a unique order and one consistent read snapshot** — an unordered OFFSET query may return the right number of rows but repeat some IDs and omit others, even when the source has unique IDs. Verify loaded count against distinct IDs, not just source count.

6. **Native identifiers may be PostgreSQL UUIDs while TechDesk references are opaque text** — compare native IDs in their text representation when matching a TechDesk reference; never cast a mixed TechDesk identifier to UUID. Contact workflows must also recognize TechDesk-owned contacts.

**Why for mixed identifiers:** A live background customer-reply handoff exposed a UUID/text operator error that mocked query tests could not catch. TechDesk-created contact IDs are deliberately not UUIDs, so casting the case reference the other way is unsafe.

**Why:** The password contains unencoded special characters; Azure always requires SSL; pg clients are serial; and the Azure PostgreSQL schema column names don't match the D365 entity documentation exactly. A real contact snapshot had many repeated IDs and missing contacts despite matching the source row count.

**How to apply:** Any future changes to the D365 connection or CRM snapshot loader must respect these rules. If a new table is added, use `SELECT *` + `col()` rather than named columns, and use its verified unique identifier for pagination order.
