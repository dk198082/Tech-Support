---
name: Azure PostgreSQL primary schema
description: TechDesk runs all application tables in Azure PostgreSQL under AZURE_PG_SCHEMA and avoids colliding with shared tables.
---

TechDesk's primary database pool (`@workspace/db`) and CRM pool both connect to Azure PostgreSQL using `AZURE_PG_*` secrets with `search_path` set to `AZURE_PG_SCHEMA,public` (default `crm`). TechDesk stores its own sessions in `techdesk_sessions` rather than `sessions`.

**Why:** The `crm` schema in Azure PostgreSQL (`d365crm`) is shared with Dynamics 365 shadow tables and other internal apps, including a pre-existing `crm.sessions` table. Writing TechDesk sessions to `crm.sessions` would collide with another application's session store.

**How to apply:** Keep all new TechDesk tables in `AZURE_PG_SCHEMA` and prefix shared/generic names with `techdesk_` before adding them to `crm`. Do not drop or alter `crm.sessions` or native Dynamics tables.
