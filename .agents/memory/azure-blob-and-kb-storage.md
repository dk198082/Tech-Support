---
name: Azure Blob Storage and PostgreSQL KB
description: Flat Azure Blob Storage keys, server-signed upload proxy, legacy /objects/ compatibility, and PostgreSQL KB persistence with SharePoint Documents search
---

All new TechDesk files (case uploads, archived email attachments, signature logos, and KB attachments) use flat opaque blob keys (`blob-<uuid>`, no directory slashes) stored in a single Azure Blob Storage container via Entra client-credentials authentication, backed by `crm.techdesk_file_attachments` in Azure PostgreSQL.

Browser uploads use a short-lived HMAC-signed server route (`/api/storage/upload/:token`) instead of direct browser-to-Azure PUTs.
**Why:** Direct browser PUTs to Azure Blob Storage require `x-ms-blob-type: BlockBlob` headers and storage-account CORS rules that existing frontends do not send; proxying through a signed server route avoids CORS/SAS key exposure and computes SHA-256 on the fly.
**How to apply:** Route any new file upload flow through `createCaseFileUploadUrl` + `verifyCaseFileUpload` + `fetchCaseFile` in `case-file-storage.ts`. Keep `/objects/...` read routing intact so historical Replit Object Storage pointers remain downloadable.

Knowledge Base articles persist in `crm.techdesk_kb_articles` (`PostgresKbProvider`) while SharePoint Documents library search (`drive/root/search`) remains active for reference manuals/SOPs.
**Why:** SharePoint custom list discovery previously fell back to system lists like "Content and Structure Reports", causing "Save to Knowledge Base" to fail on missing columns. Never fall back to arbitrary SharePoint lists; keep SharePoint search scoped to the Documents library via site ID only.
**How to apply:** Store all TechDesk-authored KB articles and KB file pointers (including zero-copy promoted case attachments sharing the same `storage_key`) in Azure PostgreSQL; treat SharePoint strictly as a read-only reference document source.
