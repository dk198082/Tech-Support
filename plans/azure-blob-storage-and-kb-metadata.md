# Azure Blob Storage and KB Metadata Tables

## What & Why
Move TechDesk file storage onto a flat, folder-less Azure Blob Storage container backed by structured metadata and pointer tables in Azure PostgreSQL, and store Knowledge Base articles in Azure PostgreSQL so saving resolved cases no longer fails on missing SharePoint list columns while supporting file attachments on both cases and Knowledge Base articles.

## Done looks like
- Case file uploads, archived email attachments, signature logos, and Knowledge Base article attachments are stored as flat opaque objects in the configured Azure Blob Storage container with no per-case folders.
- Structured metadata tables in Azure PostgreSQL (`AZURE_PG_SCHEMA`) store Knowledge Base articles and file-attachment pointers (storage key, original filename, MIME type, size, SHA-256 hash, uploader, timestamps, and status).
- Resolving a case and choosing "Save to Knowledge Base" succeeds reliably in Azure PostgreSQL, and existing SharePoint Documents library search continues working for reference manuals and SOPs.
- Previously stored files remain retrievable without breaking historical case links, and all downloads are served through authenticated routes with safe download headers.

## Out of scope
- Creating or managing SharePoint custom lists or migrating SharePoint Documents library manuals out of SharePoint.
- Bulk-copying historical Dynamics 365 CRM files that were never uploaded into TechDesk.
- Automatic hard-deletion of blobs (all file records follow soft-archive retention rules).

## Steps
1. **Build the Azure Blob Storage client** -- Implement Entra client-credentials authentication (`AZURE_STORAGE_TENANT_ID`, `AZURE_STORAGE_CLIENT_ID`, `AZURE_STORAGE_CLIENT_SECRET`) against `AZURE_STORAGE_BLOB_ENDPOINT` and `AZURE_STORAGE_CONTAINER_NAME` with flat opaque blob keys, verified uploads, streaming writes, metadata HEAD checks, and authenticated downloads.
2. **Create KB metadata and unified file-pointer tables in Azure PostgreSQL** -- Add idempotent migrations in `AZURE_PG_SCHEMA` for the Knowledge Base articles table (id, case ID, title, root cause, category, summary, steps, creator, timestamps) and a flat file-attachment pointer table supporting cases, Knowledge Base articles, email attachments, and signature images with SHA-256 integrity hashes and two-phase pending/ready status.
3. **Wire case, email, and signature storage to Azure Blob Storage** -- Update the file-storage service so new uploads and archived email attachments write to Azure Blob Storage using flat keys while keeping read compatibility for any legacy `/objects/...` pointers during transition.
4. **Switch Knowledge Base article persistence to Azure PostgreSQL** -- Implement an Azure PostgreSQL Knowledge Base provider for listing, searching, reading, and saving case-resolution articles (plus attaching files and zero-copy promoting case attachments via shared storage keys), while preserving SharePoint Documents library search for reference files and removing the unsafe SharePoint system-list fallback.
5. **Verify uploads, downloads, and KB saves end-to-end** -- Run typechecking, unit/route tests covering Azure Blob Storage and PostgreSQL KB persistence, and live verification that uploading a file, downloading it back, and saving a KB article all succeed cleanly.

## Relevant files
- `artifacts/api-server/src/lib/case-file-storage.ts`
- `artifacts/api-server/src/lib/case-file-attachment-store.ts`
- `artifacts/api-server/src/lib/case-email-attachment-store.ts`
- `artifacts/api-server/src/lib/signature-images.ts`
- `artifacts/api-server/src/lib/kb-store.ts`
- `artifacts/api-server/src/routes/kb.ts`
- `artifacts/api-server/src/routes/kb.test.ts`
- `artifacts/api-server/src/lib/crm-techdesk-migrate.ts`
- `artifacts/api-server/src/app.ts`
