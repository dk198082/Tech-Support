# TechDesk — conceptual and logical data model

*Current application model, September 2026. Companion diagrams: [conceptual SVG](conceptual-data-model.svg) / [PNG](conceptual-data-model.png) and [logical SVG](logical-data-model.svg) / [PNG](logical-data-model.png).*

## 1. Scope and authority

TechDesk is the **work surface**, not a replica of CRM, Outlook, Teams, or SharePoint. Ownership and physical storage are different: the `crm.techdesk_*` tables reside in a PostgreSQL database alongside D365 tables, but **TechDesk owns their contents**. The CRM provider supplies customer master data; Microsoft 365 supplies live communication and knowledge content.

| Boundary | Authority | What TechDesk keeps |
|---|---|---|
| D365 / CRM provider | Customer Accounts, Contacts, Assets and service Locations; D365 `systemuser` operational directory | Opaque master-data references on Cases; optionally TechDesk-created Contacts and Assets in separate `crm.techdesk_*` tables |
| TechDesk case workflow | Cases, event log, triage decisions, per-case evidence associations, thread mappings, resolution drafts/confirmations, quick steps | Application records described below |
| Outlook / Exchange via Graph | Live shared and delegated personal messages, folders, send state and mailbox audit | Triage rows, case-to-message links and bounded admitted snapshots, not a complete mail replica |
| Teams via Graph | Chats, messages, membership | Case-to-chat mapping and case-log events, not a Teams message table |
| SharePoint via Graph | Knowledge Base articles and documents | Case provenance and publish workflow; no local KB article table |
| Private object storage | Bytes of uploaded and archived attachments | Case-bound metadata and private object paths in PostgreSQL |
| Application identity | App Users and Sessions; Entra tenant/object identity is the stable binding | Per-agent encrypted Microsoft delegated tokens and preferences |

The CRM adapter can serve seed data, a replacing CSV snapshot, or a live Dynamics/Salesforce source. Those alternatives supply the same reference model; they do not transfer ownership of TechDesk case data to a CRM. Locations are CRM master data, **not** a current `Case` column.

## 2. Conceptual model

- **Account** has many **Contacts** and **Customer Assets**. A **Case** refers to one Account, optionally one Contact and optionally one Asset. Inbound intake may not find a Contact. Opaque references can point to CRM-supplied records or TechDesk-created contact/asset records; account identity remains an external reference.
- **Case** is the central work item. It has many **Case Log Entries**, **Attached Email Evidence** records, **Uploaded Case Files**, and **Teams Thread Links**. Attached email evidence can have multiple archived attachment-file records. These are case associations and admitted evidence, not ownership of an entire remote conversation.
- **Shared Mail Triage** and **Personal Mail Triage** records represent an agent's review decision for a Graph message. A triage item may link to a Case after acceptance. Reading a message is not equivalent to accepting triage.
- A Case holds a **Resolution Draft** and optionally a confirmed **Resolution** as structured JSON on the Case, along with delivery-claim/status fields for a reviewed customer notice. It is not a separate resolution table. A published knowledge article may cite the Case; SharePoint owns the article.
- An **Agent** has an app User/Session, a stable Entra identity binding, optional encrypted delegated Microsoft authorization, and many personalized Quick Steps. D365 `systemuser` provides operational staff suggestions; it is not the login identity store.
- **Internal hand-off** is case workflow and audit information, not a standalone persisted `Internal Dependency` table. Assignment can start active work without creating an extra lifecycle stage.

The persisted case stages are **New/Unassigned → In Progress → Solution Identified → Pending Resolution → Closed**. “Assigned” is an assignment condition, and “Waiting on Customer/Internal” are not current stages. Priority, SLA, owner, assignee and next-action timing are independent case properties.

## 3. Logical model

`PK` = primary key; `UQ` = unique; `ref` = application-level reference, **not necessarily a SQL foreign key**. The TechDesk migration intentionally does not create FK constraints between its `crm.*` records or to native D365 records. Fields below are representative of the persisted shape, not a replacement for the migration SQL.

### Case and CRM references (`crm` schema in D365 PostgreSQL)

| Relation | Key, references and representative fields | Cardinality / notes |
|---|---|---|
| CRM Account / Contact / Customer Asset | Opaque provider IDs; Contact and Asset each carry `accountId`; names, phone/serial | Read through provider seam; not TechDesk-owned tables |
| `techdesk_contact` | `id` PK, `account_id` ref, `name`, `phone`, nullable `email`, `created_at` | TechDesk-created Contact; many per Account |
| `techdesk_asset` | `id` PK, `account_id` ref, `name`, `serial_number`, `created_at` | TechDesk-created Asset; many per Account |
| `techdesk_case` | `id` PK (`CASE-` identifier); `account_id` required ref, `contact_id` nullable ref, `asset_id` nullable ref; `title`, `description`, `category`, `priority`, `status`, `sla_seconds_remaining`, `owner`, `assigned_to`, `next_action_by`, `created_at`, `modified_at` | One Account per Case; zero or one Contact/Asset; no SQL FK |
| Case summary / resolution columns | `ai_summary`, `ai_summary_is_manual`, `latest_update`, `latest_update_is_manual`, `latest_update_email_id`, `latest_update_email_at`; `resolution_draft` JSONB, `resolution_data` JSONB, `resolved_at`, `resolved_in_minutes`; `resolution_email_status`, `resolution_email_hash`, `resolution_email_error`; nullable `source_email_key` UQ | Columns on `techdesk_case`, not separate entities. Source key deduplicates email intake; email status is `claimed / sent / failed / unknown` or null |
| `techdesk_case_log` | `id` PK, `case_id` ref, `type`, `actor`, `timestamp`, `description` | Case 1:many; append-only by application convention. Types include creation, status change, note, call, email, Teams and system events |

Agent-edited summary/latest-update values are guarded from being overwritten by later AI writes. `next_action_by` is persisted on the Case. SLA and stage history are not inferred from a fabricated resolution table; case events and case fields supply them.

### Communications and admitted case evidence (`crm` schema)

| Relation | Key, references and representative fields | Cardinality / notes |
|---|---|---|
| `email_triage_queue` | `id` PK; `graph_message_id` UQ; sender, subject, body preview/HTML, received time, attachment/read flags; `status`, nullable `case_id` ref | Shared mailbox review; `pending / accepted / rejected`. This is a triage record, not the canonical message |
| `personal_email_triage_queue` | `id` PK; `owner_agent_id`, `mailbox_email`, `graph_message_id`; UQ `(owner_agent_id, graph_message_id)`; sender/subject/preview, read/attachment flags, status, nullable `case_id` ref | Per-agent review; `pending / processing / accepted / rejected` |
| `techdesk_case_email_attachments` | `id` PK; `case_id`, `graph_message_id`, `mailbox_email`, `attached_by`, `attached_at`, `message_snapshot` JSONB; UQ `(case_id, graph_message_id)` | Case 1:many attached messages; mailbox-scoped association and server-fetched snapshot |
| `techdesk_case_email_attachment_files` | `id` PK; `case_id`, `graph_message_id`, `attachment_id`, nullable UQ `object_path`, `name`, `size_bytes`, `content_type`, `status`, recovery metadata; UQ `(case_id, graph_message_id, attachment_id)` | Attached message 1:many files by composite logical reference; status `available / recoverable / unavailable`; archived bytes in private object storage |
| `techdesk_case_file_attachments` | `id` PK; `case_id` ref, `object_path` UQ, name/size/type, `uploaded_by`, `uploaded_at`, `status` | Case 1:many direct uploads; private bytes live outside SQL |
| `techdesk_case_teams_thread` | composite PK `(case_id, id)`, `chat_id` UQ, `label`, `is_legacy`, timestamps | Case 1:many threads; opaque Graph chat identifier; messages remain in Teams |

Graph's email and Teams responses are **runtime projections**, not local `email_message` or `teams_message` relations. Case email evidence is a deliberate bounded snapshot plus a live mailbox reference. An object path is metadata, never a public file URL.

### Identity and agent preferences (application PostgreSQL)

| Relation | Key and representative fields | Relationship |
|---|---|---|
| `users` | `id` PK, `email` UQ, display/profile fields, timestamps | App identity; email is not the stable Entra key |
| `sessions` | `sid` PK, `sess` JSONB, `expire` | Server session store |
| `entra_identities` | composite PK `(tenant_id, object_id)`, `user_id` UQ, timestamps | Stable Entra principal ↔ one app User |
| `microsoft_tokens` | `agent_id` PK, encrypted access/refresh tokens, expiry, optional email/display name | Zero or one delegated authorization per app agent; never store plaintext tokens in model exports |
| `quick_steps` | `id` PK, `owner_user_id`, `name`, nullable `shortcut`, `enabled`, `position`, `action` JSONB, timestamps; partial UQ `(owner_user_id, shortcut)` when shortcut present | User 1:many shortcuts |
| `quick_step_preferences` | `owner_user_id` PK, `initialized_at` | One preference-initialization marker per agent |

Operational agent suggestions come primarily from read-only D365 `crm.systemuser`; a Graph users lookup is a fallback. This directory is separate from the `users` login store.

### SharePoint knowledge (external)

There is **no local `kb_entry` table**. The KB provider reads/writes a SharePoint list (or an in-memory mock when not configured). An article carries its own ID, source `caseId` provenance, case title, root cause, category, summary, steps and creation time. The optional browser `sessionStorage` retry queue is not durable server storage. SharePoint documents are resolved server-side before opening or attaching; the browser does not supply authoritative file URLs or bytes.

## 4. Source of truth

- Case, email evidence, files and Teams thread schema: `artifacts/api-server/src/lib/crm-techdesk-migrate.ts`.
- Shared/personal triage: `artifacts/api-server/src/lib/email-triage-store.ts` and `personal-email-triage-store.ts`.
- Identity and delegated tokens: `lib/db/src/schema/{auth,entra,microsoft}.ts`; quick steps: `artifacts/api-server/src/lib/quick-steps-store.ts`.
- CRM adapter: `artifacts/api-server/src/lib/crm-store.ts`; Microsoft boundary: `docs/m365-techdesk-boundary-architecture.md`.

The diagrams summarize the *logical* model; check the current migrations/stores before making schema changes.