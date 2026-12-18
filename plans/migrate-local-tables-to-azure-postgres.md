# Migrate Local Tables to Azure PostgreSQL

## What & Why
Consolidate all TechDesk application tables onto Azure PostgreSQL using the configured `AZURE_PG_*` secrets and `AZURE_PG_SCHEMA` so every TechDesk read and write runs on one authoritative Azure database instead of splitting between Replit's local PostgreSQL and Azure PostgreSQL.

## Done looks like
- All 11 tables currently stored in Replit's local PostgreSQL (users, sessions, Entra identity bindings, Microsoft delegated OAuth tokens, quick steps, and email workspace tables) exist in Azure PostgreSQL under the configured `AZURE_PG_SCHEMA` without colliding with existing non-TechDesk tables in the shared schema.
- Existing user accounts, Entra identity bindings, delegated Microsoft OAuth tokens, and agent quick steps are migrated cleanly with zero data loss.
- Every TechDesk API route, login flow, Microsoft OAuth connection, quick-step action, and case operation reads and writes exclusively through Azure PostgreSQL.
- The local Replit PostgreSQL database is no longer required for TechDesk runtime operations.

## Out of scope
- Migrating file bytes or changing object storage to Azure Blob Storage (covered by the follow-up task).
- Altering or dropping any native Dynamics 365 CRM tables or non-TechDesk tables in the shared Azure schema.
- Modifying production deployment secrets or publishing the app automatically.

## Steps
1. **Unify Azure PostgreSQL connection configuration** -- Update the shared database package and CRM pool helper so they connect using `AZURE_PG_HOST`, `AZURE_PG_PORT`, `AZURE_PG_DATABASE`, `AZURE_PG_USER`, `AZURE_PG_PASSWORD`, `AZURE_PG_SSLMODE`, and `AZURE_PG_SCHEMA` (falling back to existing connection strings only when Azure PG variables are absent, such as isolated unit tests).
2. **Namespace and provision local tables in Azure PostgreSQL** -- Define the 11 migrated tables in the configured Azure schema, using TechDesk-specific table names where a shared-schema name already exists (such as `sessions`) so existing non-TechDesk tables remain untouched, and run an idempotent schema setup.
3. **Migrate existing data safely** -- Copy existing rows for users, Entra identity bindings, encrypted Microsoft delegated tokens, quick steps, quick-step preferences, and active sessions from Replit's local PostgreSQL into Azure PostgreSQL using idempotent upserts, and verify row counts match.
4. **Switch all stores and routes to Azure PostgreSQL** -- Update Drizzle schema definitions and raw-SQL stores (auth, Entra identity, Microsoft OAuth tokens, quick steps, email workspace, and signature image metadata) to target the configured Azure schema.
5. **Verify end-to-end and run test suites** -- Run TypeScript typechecking, API server tests, and live smoke checks against Azure PostgreSQL for login session handling, Entra config, quick steps, and case queries.

## Relevant files
- `lib/db/src/index.ts`
- `lib/db/drizzle.config.ts`
- `lib/db/src/schema/index.ts`
- `lib/db/src/schema/auth.ts`
- `lib/db/src/schema/entra.ts`
- `lib/db/src/schema/microsoft.ts`
- `artifacts/api-server/src/lib/d365crm-db.ts`
- `artifacts/api-server/src/lib/crm-techdesk-migrate.ts`
- `artifacts/api-server/src/lib/entra-identity-store.ts`
- `artifacts/api-server/src/lib/microsoft-auth.ts`
- `artifacts/api-server/src/lib/quick-steps-store.ts`
- `artifacts/api-server/src/lib/email-workspace-store.ts`
- `artifacts/api-server/src/lib/signature-images.ts`
- `artifacts/api-server/src/routes/entra-auth.ts`
- `artifacts/api-server/src/routes/outlook-auth.ts`
