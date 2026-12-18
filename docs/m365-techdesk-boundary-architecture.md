# Microsoft 365–TechDesk Boundary Architecture

**Status:** Proposed decision  
**Audience:** Product and engineering managers, application engineers, security, compliance, and operations  
**Decision horizon:** Target architecture; implementation is phased and separately approved

## 1. Executive recommendation

Adopt a **single-workspace, authority-preserving** architecture:

- Agents work in TechDesk for support triage, cases, communication composition, collaboration entry points, and knowledge use.
- Microsoft 365 remains authoritative for Outlook and Teams content, transport, mailbox/chat membership, SharePoint knowledge content, retention, legal hold, eDiscovery, and communication audit.
- TechDesk remains authoritative for TechDesk case fields, support workflow, triage decisions, case-to-Microsoft-365 associations, command execution state, and deliberately bounded evidence snapshots. Those records are physically persisted in `crm.*` tables in the configured D365 PostgreSQL database; that database location does not make D365 the write authority for them.
- D365 imported CRM master data—accounts, contacts, assets, and locations—remains D365-owned, read-only input to TechDesk case work.
- Case and shared-mailbox sends use one server-resolved, approved shared support mailbox and its app-only Graph authority. Personal sends use the verified delegated Microsoft identity at `/me`, and only when the UI explicitly labels the action **Personal**. A session email never selects an app-only mailbox.
- Integrations use five explicit patterns: **live read, command, durable link, bounded snapshot, and TechDesk workflow**.
- Do **not** build a generic two-way synchronization or merge engine. Webhooks are invalidation hints; delta or bounded scans recover missed events; reconciliation applies resource-specific rules.

This decision retains persistence that is necessary for reliable support work. In particular, durable case links, case evidence snapshots, personal-folder intake configuration and message ledger, encrypted delegated tokens, and Teams case-thread mappings are appropriate. It narrows or removes persistence that attempts to behave like a mailbox or chat replica.

### Approval decisions

Managers should approve:

1. Microsoft 365 as system of record for communication content and compliance.
2. TechDesk snapshots only when a communication is intentionally admitted into a case or a workflow requires stable evidence.
3. Durable command and ingestion ledgers for idempotency and recovery.
4. Resource-specific reconciliation rather than generic merging.
5. Product and compliance owners defining retention periods before production rollout; this document defines ownership and deletion triggers, not legal durations.
6. The approved shared support mailbox, the RBAC roles allowed to use it, and a fail-closed migration from the current outbound identity mismatch.

## 2. Scope and non-goals

### In scope

- Shared and personal Outlook browsing, reading, sending, reply/reply-all/forward, move, delete, and triage.
- Case creation from email, manual email attachment, email file attachments, and uploaded case files.
- Automatic case intake from a selected personal Outlook folder.
- Case-linked Teams discussions.
- SharePoint-backed knowledge-base reads and writes.
- Replit/cockpit identity, Microsoft delegated identity, app-only identity, and token handling.
- Refresh, webhook, delta/recovery, reconciliation, failure UX, audit, and retention boundaries.

### Non-goals

- Replacing Outlook, Teams, SharePoint, Purview, Dynamics 365, or Microsoft identity.
- An offline mailbox or Teams replica.
- A universal event bus or generic bidirectional synchronization framework.
- Editing arbitrary Outlook rules, calendars, contacts, tenant chats, SharePoint libraries, or retention policies.
- Guaranteeing Microsoft-side delivery after Microsoft accepts a send; delivery status remains Microsoft-owned.
- Defining statutory retention durations. Legal/compliance must provide those values.

## 3. Architectural principles

1. **One datum, one authority.** TechDesk writes TechDesk case/workflow fields even though they reside in the configured D365 PostgreSQL `crm.*` schema; imported D365 CRM master records are read-only inputs. A view may combine authorities, but write ownership is explicit per field and resource.
2. **TechDesk is the work surface, not the communication archive.** UI integration does not imply content replication.
3. **Commands cross the boundary; state does not silently merge.** A mailbox action is requested, executed against Graph, and then read back.
4. **Persist intent and linkage, not arbitrary remote state.** Durable IDs, scoped mappings, workflow state, and command outcomes are valid persistence.
5. **Snapshot by admission.** Full content enters the case store only through an explicit attach/create/evidence action with provenance.
6. **Webhooks accelerate; recovery guarantees.** Notifications can be delayed, duplicated, or lost. Durable checkpoints and bounded recovery establish eventual completeness.
7. **Least privilege and resolved identity.** App-only access is limited to the approved, server-owned shared support mailbox and approved service reads. Personal mailbox and Teams writes use the authenticated agent's verified delegated Microsoft identity at `/me`. Session/profile email is never a selector for an app-only `/users/{email}` operation.
8. **Opaque remote identifiers stay server-side where practical.** Browser-visible IDs are scoped references, not authority to access another mailbox or chat.
9. **No silent fallback across trust boundaries.** Expired delegated consent does not fall back to app-only personal access. Durable-store failures do not fall back to process memory in production.
10. **Freshness and uncertainty are visible.** Cached, stale, unavailable, permission-denied, and unknown command outcomes are distinct UX states.
11. **Retention follows the owner and storage boundary.** Microsoft/Purview governs Microsoft content. TechDesk owns retention, disposal, and hold execution for its case/workflow records and admitted evidence in `crm.*`/approved evidence storage; D365 CRM master-data retention remains D365's responsibility.
12. **Reconciliation is domain-specific.** Missing-from-Inbox, moved mail, deleted chat, changed SharePoint item, and failed case intake have different meanings.

## 4. Five-pattern taxonomy

| Pattern | Definition | TechDesk persistence | Examples | Rule |
|---|---|---|---|---|
| **Live read** | Read current remote state on demand through the API. | Short response/cache metadata only; no durable content copy. | Mail folders and pages, message body before case admission, Teams history, SharePoint search. | Display Microsoft state and freshness; do not claim offline availability. |
| **Command** | Ask Microsoft 365 to perform a side effect. | Durable command key, actor, target link, status, timestamps, and sanitized error; not a second authoritative copy. | Send/reply, move/delete/mark-read, create Teams chat, post Teams message, create SharePoint KB item. | Validate authorization server-side, execute once where possible, then read back or report uncertainty. |
| **Durable link** | Stable TechDesk association to a remote resource. | Case ID, source kind, mailbox/tenant scope, immutable or opaque remote ID, provenance, timestamps. | Case-to-email association, case-to-Teams thread mapping, SharePoint article reference. | Link proves association, not content ownership or current existence. |
| **Bounded snapshot** | A committed immutable evidence record captured at a defined business event. Graph content remains mutable while it is being read/captured. | Minimum content needed for the case, source tenant/mailbox, immutable message ID where available, `internetMessageId`/change metadata where available, capture time, hash, snapshot version, and retention class. | Source email attached during case creation; manually attached full email; selected attachment metadata/content when required as case evidence. | Only the committed snapshot is immutable. Never refresh it by generic merge; append a new version only through an explicit business action. |
| **TechDesk workflow** | State that exists to run support work. | Durable, mutable workflow records. | Triage status, case, assignment, quick steps, personal-folder intake config and ledger, retry/terminal failure, command journal. | TechDesk is authoritative; references to Microsoft resources remain scoped and auditable. |

### Classification test

For every new integration feature, ask in order:

1. Can it be a live read?
2. If it changes Microsoft state, can it be a command followed by read-back?
3. Does the case need only a durable link?
4. Is a bounded snapshot justified by stable case evidence, authorization continuity, or audit?
5. Is the state genuinely TechDesk support workflow?

If none applies cleanly, the feature stays in Microsoft 365 until an architecture review approves a new pattern.

## 5. Current-flow inventory

“Current” below describes the repository at this decision, including useful safeguards and observed limitations. It is not a claim that every configured provider is enabled in every environment.

### 5.1 Shared and personal email

#### Current outbound identity mismatch and target correction

The current implementation has an identity-boundary mismatch that must not be normalized away in architecture language:

- Legacy case-email reads can use a verified delegated Graph `/me` mailbox, while the legacy send path obtains an app-only token and sends through Graph `/users/{req.user.email}`. The session email therefore selects an app-only target in that path.
- Shared triage is server-owned and uses the app-only intake mailbox (`cases@tiniusolsen.com` in the present implementation).
- Personal triage uses the connected agent's verified delegated identity and Graph `/me`.

This is a security and attribution defect, not an alternate target pattern. The target has exactly two explicit send modes: **Case/Shared**, resolved by the server to one administratively approved shared support mailbox and executed app-only; and **Personal**, visibly selected in the UI and executed only as delegated `/me`. The API ignores session email as an app-only mailbox selector. The server resolves the approved shared mailbox from protected configuration, validates caller role and case authorization, and rejects rather than falls back when configuration, RBAC, application access policy, journal/audit store, or identity proof is unavailable.

| Flow | Current behavior and direction | Current storage | Classification | Concern / target treatment |
|---|---|---|---|---|
| Browse folders | API resolves shared mailbox with app-only token or personal mailbox with delegated `/me`; standard folders plus personal custom folders. | Custom folder IDs are represented by process-memory opaque references with five-minute expiry. | Live read | **Keep** server ownership. Short-lived folder references are appropriate capability tokens, but restart/expiry must produce “refresh folders,” not lost-data semantics. |
| Browse messages | Graph pages 50 messages, optionally constrained to 30/90 days; continuation links remain server-side. | Continuation cursor is a process-memory UUID with five-minute TTL; browser query cache holds pages. | Live read | **Keep/Narrow.** In-memory cursors are acceptable for disposable browsing, but not recovery checkpoints. Restart or expiry restarts the query. |
| Read body | Body fetched lazily from Graph for shared or delegated personal mailbox. | Personal triage may persist body after first open; ordinary mailbox browse does not. | Live read; personal triage body is temporary workflow material | **Narrow** durable personal body to pending triage and purge after disposition according to policy. |
| Send/reply/reply-all/forward from mailbox | Current legacy case send may read with delegated `/me` but sends app-only through `/users/{req.user.email}`; shared triage uses the server-owned app-only mailbox; personal triage uses delegated `/me`. | No durable command journal; UI local compose state. | Command | **Replace/fail closed.** Case/shared sends resolve only the approved support mailbox server-side and require RBAC, case authorization, application access policy, durable command, and audit records. A UI-labeled Personal send uses delegated `/me` only. Never derive an app-only mailbox from session email. Ambiguous sends must not be automatically retried. |
| Move/delete/mark-read | Graph is changed first in several flows; UI invalidates queries afterward. Delete is implemented as move to Deleted Items. | Triage status is updated when relevant. | Command + TechDesk workflow | Keep Microsoft authoritative; record command outcome and reconcile targeted message/folder state. |
| Case email timeline by subject | Personal Inbox and Sent Items are queried for subjects containing `[caseId]`, at most 50 per folder, then combined with attached snapshots. | Attached snapshots and links are durable; subject-matched messages are live. | Live read + bounded snapshot | **Narrow/replace.** Subject tags are a convenience, not proof of association. Use durable outbound/inbound correlation links. Do not “merge” subject-derived and stored histories as co-authoritative records. |
| Mailbox association badge | Server looks up accepted triage and manual attachment associations by Graph message ID. | Durable triage/attachment relationship. | Durable link | **Keep.** Never infer from subject or browser state. |

Observed mailbox bounds are intentional but must be represented honestly: mailbox browsing is paged at 50; manual attach browsing is currently 30; case-tag reads are bounded at 50 per Inbox and Sent Items; unread triage discovery is bounded to the latest 50. A bounded UI page is good. A bounded discovery query is **not** sufficient as the only ingestion recovery guarantee.

### 5.2 Triage

| Flow | Current behavior | Current storage | Classification | Concern / target treatment |
|---|---|---|---|---|
| Shared intake discovery | Two-minute poll reads the 50 most recent unread messages, filters automated senders and an allowlist, inserts pending rows, then marks read. | Full body, preview, metadata, status, Graph ID, and eventual case ID in `crm.email_triage_queue`. An in-memory processed-ID set is seeded from case provenance. | TechDesk workflow + bounded working copy | **Narrow.** Add durable high-water/delta recovery and leases. Mark-read is a Microsoft command, not the dedupe mechanism. Review body retention after disposition. |
| Personal Inbox triage | On load, delegated Graph reads 50 unread metadata rows; known items are owner-scoped; body is fetched lazily; pending items missing from Inbox are marked rejected. | Owner/mailbox-scoped queue; metadata and optionally body; accepted/rejected status and case ID. | TechDesk workflow | **Keep/Narrow.** Owner scoping is correct. “Missing from Inbox” means no longer eligible, not necessarily deleted; use an explicit `withdrawn/moved` disposition rather than overloading `rejected`. |
| Accept/create case | Claims personal row, loads body, creates case, marks read best-effort, and completes triage. Shared flow checks pending then creates and accepts. | Case, logs, source key, case email snapshot, triage association. | TechDesk workflow + bounded snapshot + command | Add a uniform lease and database-enforced source key at the case insertion boundary for both paths. |
| Reject | Graph move to Deleted Items occurs before status completion. | Triage disposition. | Command + TechDesk workflow | Keep ordering; retries use the same command key and inspect current location before another move. |
| Notifications | Personal Inbox webhook updates an in-memory owner activity timestamp; UI polls that marker and re-runs normal reconciliation. | Subscription and marker are process memory. | Refresh hint | Appropriate as optimization, not recovery. Persist subscription/checkpoint health or recreate deterministically after restart. |

### 5.3 Case creation, email attach, and attachments

| Flow | Current behavior | Current storage | Classification | Concern / target treatment |
|---|---|---|---|---|
| Email-to-case pipeline | Parses sender/body, reads D365 master data to match CRM entities, inserts TechDesk-owned case/workflow records using `sourceEmailKey` in configured D365 PostgreSQL `crm.*` tables, writes provenance and summary logs, and attempts to attach an email snapshot. | TechDesk case/workflow record, logs, source key, triage link, snapshot; D365 master records are referenced/read only. | TechDesk workflow + bounded snapshot | **Keep**, but snapshot creation currently becomes non-fatal after case insert in the common pipeline. Make case admission transactional or visibly “evidence pending”; do not claim complete attachment if snapshot failed. There is no generic bidirectional case sync. |
| Manual attach | Server resolves personal delegated `/me` or server-controlled shared mailbox, fetches current mutable Graph content, and upserts `(case, Graph message)` with a committed evidence snapshot. Attach fails if the snapshot cannot be loaded and committed. | Full normalized message JSON, source tenant/mailbox, Graph IDs/change metadata where available, actor, capture time, hash, and snapshot version. | Durable link + bounded snapshot | **Keep.** Only the committed snapshot is immutable; Graph source content is mutable at capture time. Require immutable message ID where available, `internetMessageId`/change metadata where available, retention class, and capture result. |
| Email attachment view | Request is checked against a case-owned message; mailbox comes from server records. Content is fetched from Graph; moved-message recovery searches subject/sender/time and attachment metadata. | Message snapshot contains attachment metadata, not necessarily bytes. | Live read from a durable link | **Keep/Narrow.** Exact immutable identifiers are preferred. The bounded heuristic search is recovery only and must surface ambiguity, never choose multiple matches silently. |
| Uploaded case file | Presigned upload, pending metadata row, size verification, completion, then case-scoped retrieval. | Object storage content plus case attachment metadata. | TechDesk workflow/evidence | **Keep.** This is TechDesk-owned case evidence, not Microsoft content. Apply case retention and malware/content controls. |
| Rendering | Narrow MIME set may render inline; other content downloads; `nosniff` is set. | None beyond evidence store. | Security boundary | **Keep.** Active HTML/SVG/XML must not execute at the cockpit origin. |

Case snapshots are not “bad duplication.” They are justified because a case must remain readable after a message moves, is deleted, permissions change, or the original agent disconnects. The concern is uncontrolled replication, mutable pseudo-sync, and undefined retention—not the bounded snapshot itself.

### 5.4 Personal folder intake

| Flow | Current behavior | Current storage | Classification | Concern / target treatment |
|---|---|---|---|---|
| Configure | Disabled by default; authenticated agent chooses a custom personal folder; durable Graph folder ID remains server-side and mailbox must match delegated identity. | Agent, mailbox, folder ID/name, enabled time, subscription, client state, watermark, next link, health. | TechDesk workflow + durable link | **Keep.** Re-consent/mailbox change must pause rather than rebind implicitly. |
| Detect | Validated Graph subscription triggers a run; a two-minute recovery cycle also scans messages modified since watermark. | Durable config/checkpoint. | Refresh hint + recovery scan | **Keep**, and prefer Graph delta when supported for this resource; otherwise retain paginated bounded scan. |
| Claim/process | Unique `(agent, Graph message)` ledger, processing lease reclamation after ten minutes, at most three attempts with five-minute delay, then visible failed state. | Durable message ledger with source IDs, attempt state, error, case ID. | TechDesk workflow | **Keep.** This ledger is required because webhook delivery is at-least-once and crashes can split claim from case completion. |
| Recovery bounds | Up to 20 pages of 50 per run; durable next link resumes later; watermark advances only after completing the scan. | Durable next link/watermark. | Resource-specific reconciliation | **Keep/Narrow.** Validate expiry of next links and restart safely from an overlap window if invalid. Add explicit dead-letter remediation. |

### 5.5 Teams

| Flow | Current behavior | Current storage | Classification | Concern / target treatment |
|---|---|---|---|---|
| List case discussions | Stored case-thread mappings identify Graph chats; history and members are read live. Delegated read is preferred; app-only may read only known mapped chats. | Opaque TechDesk thread ID to Graph chat ID, label, legacy flag, timestamps. | Durable link + live read | **Keep.** Teams mappings are necessary capability boundaries, not a chat replica. |
| Discover legacy chat | Only delegated member identity searches by case topic; discovered chats get opaque TechDesk IDs. | Mapping is then durable. | Live discovery → durable link | **Narrow** to migration/explicit import; subject/topic convention is not ongoing association authority. |
| Create discussion | Delegated token creates a group chat with at least one colleague, then saves mapping. | Thread mapping. | Command + durable link | Add command journal and compensation/recovery for “chat created, mapping write failed.” |
| Send message/add member | Membership is checked; delegated member posts; optional recipients are added. | Mapping timestamp; content stays in Teams. | Command | Keep. No app-only send fallback. An add-member failure must not be hidden before send. |
| Webhook refresh | In-memory chat subscription map and activity marker; durable thread `updated_at` is touched. Dev/UI polling reads history. | Subscription registry/marker in memory; thread activity durable. | Refresh hint | **Narrow.** Persist or reconstruct subscription registry from mappings; polling/read-back remains recovery. |

### 5.6 SharePoint knowledge base

| Flow | Current behavior | Current storage | Classification | Concern / target treatment |
|---|---|---|---|---|
| Resolve site/list | App-only Graph resolves configured site and discovers a likely list, caching IDs in process. | Process cache only. | Live configuration discovery | **Narrow.** Pin an approved site/list after administrative validation; do not silently select the first custom list in production. |
| List/search/read | List pages are fetched live, bounded at 50 pages/approximately 10,000 items; document search returns links. | Browser/API response cache only. | Live read | **Keep.** Surface truncation if the page limit is reached. |
| Save KB article | API creates a SharePoint list item from a resolved case summary. | Article content remains in SharePoint; case may retain a reference/pin in UI state. | Command + durable link | **Keep.** Add idempotent publication key and durable case-to-article link. |

### 5.7 Identity and tokens

| Identity/credential | Current use | Authority and storage | Target rule |
|---|---|---|---|
| Cockpit/Replit session identity | Authenticates TechDesk and identifies agent ID. | Identity provider/session; TechDesk references user ID. | Authorizes TechDesk workflow only; never assume it is the Microsoft mailbox identity. |
| Microsoft delegated identity | Personal mailbox access and Teams writes; `/me` provides email/display name. | Microsoft Entra; encrypted access and refresh tokens keyed by agent in `microsoft_tokens`. | Required for personal and user-attributed actions. Verify token owner/mailbox and scopes server-side. |
| Graph application identity | Shared triage mailbox, SharePoint, subscriptions, limited reads of already mapped Teams chats, and the current legacy case-send path. | Entra app registration; credentials in server environment. | Configure one approved shared support mailbox for Case/Shared send and server-resolve it from protected configuration. RBAC and case authorization are mandatory. No `/users/{req.user.email}` or other session-derived app-only target; no arbitrary personal mailbox access, tenant chat discovery, or Teams posting. |
| Tokens | Refreshed within five minutes of expiry; refresh failure becomes reconnect-required. AES-256-GCM key is derived from `SESSION_SECRET`. | TechDesk encrypted credential store; Microsoft remains token issuer. | Keep encrypted at rest, never expose to browser/logs; use a dedicated versioned key-management secret and rotation plan rather than coupling long-term encryption solely to session-secret rotation. |

## 6. System-of-record and retention matrix

Retention periods shown as **policy-defined** are deliberate gates: legal/compliance and records owners must set them before rollout. No application default may silently become the corporate retention policy.

| Data class | System of record | TechDesk copy | Retention/deletion rule | Recovery authority |
|---|---|---|---|---|
| Mailbox folders, messages, read state, moves, drafts, sent items | Exchange Online | Live cache only unless admitted to a case/workflow | Microsoft/Purview policy; cache expires in minutes | Graph live read/delta |
| Teams chats, members, messages | Teams | Mapping and activity metadata only | Microsoft/Purview policy; remove orphan mappings after verified remote deletion and policy window | Graph live read |
| SharePoint KB article/document content | SharePoint | Reference, optional search cache | SharePoint/Purview policy; cache expires | Graph live read |
| Microsoft identities, consent, scopes | Entra ID | Agent-to-Microsoft identity reference and connection status | Delete on disconnect/account deletion subject to security audit policy | Entra/OAuth |
| Delegated tokens | Microsoft issuer; TechDesk is custodian of encrypted token material | Encrypted access/refresh token | Revoke/delete on disconnect, user removal, consent revocation, or key/security event; never case-retained | OAuth refresh/re-consent |
| TechDesk case fields, assignment, status, priority, SLA, support notes, and logs | TechDesk, physically persisted in `crm.*` tables of the configured D365 PostgreSQL database | Authoritative TechDesk records; no generic synchronization to D365 CRM | TechDesk support-record retention, disposal, and hold responsibility, administered for the `crm.*` storage boundary | TechDesk backup/restore |
| D365 imported CRM master data: accounts, contacts, assets, locations | D365 CRM | Read-model input/reference only; TechDesk does not write it through case workflow | D365 owner retains retention, disposal, and hold responsibility | D365 CRM |
| Triage queue and dispositions | TechDesk | Authoritative workflow record; minimum message metadata/body while needed | Pending until disposition; purge content after policy-defined short window; retain minimal disposition/provenance per support audit policy | Graph can confirm source state but does not recreate TechDesk decision |
| Case-to-email link | TechDesk | Authoritative association | Case lifetime plus approved audit period | TechDesk store |
| Case email snapshot | TechDesk case evidence after commit | Committed immutable bounded copy; Graph source is mutable at capture time | TechDesk case-evidence retention, disposal, and hold responsibility; record source tenant/mailbox, capture time, hash, version, immutable message ID where available, and `internetMessageId`/change metadata where available | TechDesk store; no automatic Graph overwrite |
| Email attachment bytes not admitted to case | Microsoft | None | Microsoft policy | Graph |
| Email attachment bytes admitted as case evidence | TechDesk case evidence or approved object store | Immutable content plus metadata/hash | Case evidence policy and legal hold | TechDesk object backup |
| Uploaded case files | TechDesk object store | Authoritative | Case evidence policy and legal hold | Object store |
| Personal-folder intake config/checkpoint | TechDesk | Authoritative workflow config | While enabled plus short operational/audit period | TechDesk store |
| Personal-folder message ledger | TechDesk | Authoritative processing history | Through retry/terminal remediation, then minimal source key/outcome for case dedupe per support audit policy | TechDesk store |
| Teams case-thread mapping | TechDesk | Authoritative association; Graph chat ID server-only | Case lifetime; tombstone after verified remote deletion; preserve audit reference as policy requires | TechDesk mapping plus Graph verification |
| Command journal/idempotency key | TechDesk | Authoritative execution record | Policy-defined operational period; longer when attached to a regulated case | TechDesk store |
| Webhook subscription and delta/checkpoint | TechDesk | Operational state | Until replaced/expired plus short diagnostics window; never case evidence | Recreate subscription; resume/reseed checkpoint |
| Quick steps and agent UI preferences | TechDesk | Authoritative | Until user deletes/account closes; no Microsoft retention implication | TechDesk store |
| Audit records | Split: Microsoft Unified Audit for M365; TechDesk audit for app/workflow | Correlated metadata, not copied Microsoft audit corpus | Respective approved audit retention and legal hold | Each authority independently |

### Case and D365 authority boundary

TechDesk case/workflow records are **TechDesk-owned write authority** even where the implementation physically stores them in `crm.*` tables of the configured D365 PostgreSQL database. This includes TechDesk case fields, workflow status, assignments, logs, triage decisions, source keys, case links, command state, and TechDesk evidence references. TechDesk governs their support-record retention, disposal, access, audit, and hold implementation for that storage boundary.

Imported D365 CRM accounts, contacts, assets, and locations are **D365-owned read-model input**. TechDesk may read and reference them for matching and case context but must not update their authority or lifecycle through the TechDesk case workflow. There is no generic bidirectional case sync: TechDesk does not export its case/log state as D365 CRM-master updates, and D365 master-data changes do not overwrite TechDesk case fields or logs. Any separately approved, named integration must define its field-level direction, authority, idempotency, and retention/hold handling.

## 7. What TechDesk may and may not store

### May store

- TechDesk case and workflow fields.
- Agent-scoped encrypted delegated tokens and minimal Microsoft identity needed for the connection.
- Server-only remote resource IDs, tenant/mailbox scope, opaque public link IDs, and provenance.
- Command ID, request hash, actor, authorization context, attempt/outcome timestamps, returned remote ID, and sanitized error.
- Pending triage metadata and content required to make the decision, with short explicit retention.
- Committed immutable case-admission snapshots and selected evidence attachments, including source tenant/mailbox, immutable message ID where available, `internetMessageId`/change metadata where available, capture time, hash, snapshot version, and policy class. Content fetched from Graph before commit is mutable capture input, not immutable evidence.
- Personal-folder intake config, durable checkpoint, claim lease, dedupe key, attempts, terminal error, and resulting case ID.
- Teams case-thread mappings and last-activity metadata.
- Short-lived response/search caches with TTL and no independent business lifecycle.

### May not store

- A general replica of an agent's mailbox, all folders, all message bodies, or all attachments.
- A general replica of Teams chat history or tenant chat discovery index.
- A competing SharePoint KB corpus when SharePoint is configured as authority.
- Microsoft credentials or tokens in browser storage, plaintext database fields, telemetry, URLs, or error messages.
- Browser-supplied mailbox addresses or Graph chat IDs as authorization.
- Session/profile email as an app-only Graph mailbox target, including `/users/{req.user.email}`.
- Mutable “shadow” copies that are periodically merged back to Microsoft content.
- Content captured merely because it was viewed, searched, or appeared in a webhook.
- Indefinite pending-triage bodies, webhook payloads, or command request payloads without a retention purpose.
- Subject-derived case associations presented as proven links.
- Silent production fallback to mock data or process-memory durable stores.

## 8. Target component architecture

```mermaid
flowchart LR
    Agent[Support agent]
    UI[TechDesk cockpit<br/>single workspace]
    API[TechDesk API / BFF<br/>authorization and orchestration]
    Read[Live-read adapters]
    Cmd[Command handler<br/>idempotency journal]
    Recon[Refresh and reconciliation workers]
    Case[(Case and workflow store)]
    D365[(Configured D365 PostgreSQL<br/>crm.* physical storage)]
    Evidence[(Case evidence / object store)]
    Link[(Links, mappings, checkpoints)]
    Audit[(TechDesk audit)]
    Graph[Microsoft Graph]
    EXO[(Exchange Online)]
    Teams[(Microsoft Teams)]
    SP[(SharePoint KB)]
    Entra[Microsoft Entra ID / OAuth]
    M365Audit[(Microsoft retention,<br/>audit, hold, eDiscovery)]

    Agent --> UI
    UI --> API
    API --> Read
    API --> Cmd
    API --> Case
    Case --- D365
    API --> Evidence
    API --> Link
    API --> Audit
    Read --> Graph
    Cmd --> Graph
    Recon <--> Graph
    Recon --> Link
    Recon --> Case
    Graph --> EXO
    Graph --> Teams
    Graph --> SP
    API <--> Entra
    EXO --> M365Audit
    Teams --> M365Audit
    SP --> M365Audit
```

### Component responsibilities

| Component | Responsibility |
|---|---|
| Cockpit | Compose a unified view, retain only transient UI state, show source/freshness/permissions, submit client command IDs. |
| API/BFF | Authenticate TechDesk user, resolve Microsoft identity and resource scope, shape minimal DTOs, enforce case membership. |
| Live-read adapters | Resource-specific Graph queries, pagination, throttling, cache headers, and source freshness. |
| Command handler | Validate RBAC/case authorization and explicit send mode, resolve the approved shared mailbox or delegated `/me`, durably journal/audit before execution, read back, and expose `pending/succeeded/failed/unknown`; never generic merge or session-email mailbox selection. |
| Reconciliation workers | Renew subscriptions, consume invalidations, run delta or bounded recovery, and apply resource-specific transitions. |
| Case/workflow store | TechDesk-owned cases, triage, assignments, intake ledgers, command state, and audit correlation, physically persisted in configured D365 PostgreSQL `crm.*` tables. D365 imported accounts/contacts/assets/locations are read-only inputs, not case-sync targets. |
| Evidence store | Committed immutable snapshots and case files with hashes, versioned provenance, retention class, and legal-hold integration. |
| Link/checkpoint store | Case-resource mappings, server-only Graph IDs, subscription state, delta links/watermarks. |

## 9. Target interaction sequences

### 9.1 Browse and read email

```mermaid
sequenceDiagram
    actor Agent
    participant UI as Cockpit
    participant API as TechDesk API
    participant Auth as Auth/Scope Resolver
    participant Graph as Microsoft Graph
    participant Link as Link Store

    Agent->>UI: Open mailbox folder
    UI->>API: GET folder messages (mode, folder ref, window)
    API->>Auth: Resolve shared app scope or delegated /me
    Auth-->>API: Token and server-owned mailbox scope
    API->>Graph: List page with selected fields
    Graph-->>API: Messages and nextLink
    API->>Link: Resolve case associations for returned IDs
    Link-->>API: Case links
    API-->>UI: Page, opaque cursor, source, fetchedAt
    Agent->>UI: Open message
    UI->>API: GET body by scoped message reference
    API->>Graph: Read body in resolved mailbox
    Graph-->>API: Current body or explicit error
    API-->>UI: Sanitized body and freshness
```

The cursor is disposable navigation state. If it expires, the UI restarts the query and says the list was refreshed; no durable work is lost.

### 9.2 Send or reply

```mermaid
sequenceDiagram
    actor Agent
    participant UI as Cockpit
    participant API as Command Handler
    participant Resolver as Identity/RBAC Resolver
    participant J as Command Journal
    participant Graph as Microsoft Graph
    participant Audit as TechDesk Audit

    Agent->>UI: Send reply in explicit Case/Shared or Personal mode
    UI->>API: POST commandId, explicit mode, case/context, recipients, body
    API->>Resolver: Authorize actor/case and resolve sender
    alt Case/Shared mode
        Resolver-->>API: RBAC-approved configured shared support mailbox (app-only)
    else Personal mode
        Resolver-->>API: Verified connected delegated identity (/me)
    else Missing authorization/configuration/identity
        Resolver-->>API: Reject; no fallback
        API-->>UI: Sending unavailable with corrective action
    end
    API->>J: Persist command and audit intent before Graph call
    alt Existing same command and hash
        J-->>API: Existing outcome
        API-->>UI: Existing outcome
    else New command
        API->>Graph: Create/send using resolved approved identity
        alt Graph confirms success
            Graph-->>API: Accepted or remote resource ID
            API->>J: Mark succeeded
            API->>Audit: Record actor, scope, target, outcome
            API-->>UI: Sent; refresh live view
        else Definitive rejection
            Graph-->>API: 4xx or validated failure
            API->>J: Mark failed
            API-->>UI: Failed with corrective action
        else Timeout or lost response
            API->>J: Mark unknown
            API-->>UI: Delivery unknown; do not auto-resend
        end
    end
```

### 9.3 Create a case and attach source email

```mermaid
sequenceDiagram
    actor Agent
    participant UI as Cockpit
    participant API as Intake Orchestrator
    participant Graph as Microsoft Graph
    participant Case as Case Store
    participant Evidence as Evidence Store
    participant Ledger as Triage/Intake Ledger

    Agent->>UI: Create case from eligible email
    UI->>API: Create using triage ID and commandId
    API->>Ledger: Claim source key with lease
    API->>Graph: Read full source and attachment metadata
    Graph-->>API: Current mutable source content and available metadata
    API->>Case: Insert case with unique source key
    Case-->>API: Case ID
    API->>Evidence: Commit immutable snapshot, provenance, hash, version
    alt Snapshot committed
        Evidence-->>API: Evidence ID
        API->>Ledger: Mark succeeded with case/evidence IDs
        API-->>UI: Case created and evidence attached
    else Snapshot cannot commit
        Evidence-->>API: Failure
        API->>Ledger: Mark evidence-pending or compensate
        API-->>UI: Case state is explicit; no false attachment claim
    end
```

Implementation may use one database transaction when stores share a transaction boundary, or a saga/outbox when they do not. It must never silently report complete case evidence after snapshot failure.

### 9.4 Webhook, delta, and bounded recovery

```mermaid
sequenceDiagram
    participant Graph as Microsoft Graph
    participant Hook as Webhook Receiver
    participant Q as Durable Work Queue
    participant R as Resource Reconciler
    participant CP as Checkpoint/Link Store
    participant M365 as Exchange/Teams/SharePoint
    participant WF as TechDesk Workflow

    Graph->>Hook: At-least-once change notification
    Hook->>Hook: Validate subscription, clientState, tenant, resource
    Hook->>Q: Enqueue scoped invalidation key
    Hook-->>Graph: 202 Accepted
    Q->>R: Coalesced reconciliation work
    R->>CP: Load resource-specific checkpoint
    alt Delta supported and checkpoint valid
        R->>M365: Read delta pages
        M365-->>R: Changes and new deltaLink
    else Delta unavailable or checkpoint invalid
        R->>M365: Bounded paginated scan from overlap watermark
        M365-->>R: Current scoped resources and nextLink
    end
    R->>WF: Apply explicit domain transitions
    R->>CP: Commit checkpoint after durable effects
```

Examples of explicit transitions are: insert a new intake ledger item, withdraw an Inbox eligibility item, touch a known Teams mapping, or invalidate a SharePoint cache. There is no generic record-level merge.

## 10. Command idempotency, failure, and retry rules

### 10.1 Common command contract

Every mutating API accepts a caller-generated `commandId`. The server stores a unique key scoped to `(actor, operation, target, commandId)` and a canonical request hash.

- Same key and same hash returns the existing status/result.
- Same key and different hash returns `409 Idempotency conflict`.
- States are `pending`, `succeeded`, `failed`, and `unknown`.
- `pending` has a lease; only a worker holding the lease may execute.
- A stale lease can be reclaimed only according to the operation rule below.
- Store sanitized error category and Microsoft request/correlation IDs; do not store tokens or unnecessary content.
- For Case/Shared mail commands, persist the explicit send mode, server-resolved approved mailbox identifier, actor RBAC decision, case-authorization decision, and audit correlation before Graph execution. For Personal mail commands, persist that the verified delegated `/me` identity was used. A missing durable journal or audit path fails the command closed.

### 10.2 Operation-specific rules

| Command | Safe automatic retry? | Reconciliation and UX |
|---|---|---|
| Mark read/unread | Yes | Read current `isRead`; repeat PATCH if needed. |
| Move/delete | Conditional | Resolve immutable message in the scoped mailbox. If already at destination, succeed. If not found, report `unknown/not found`; do not infer deletion. |
| Create case from source email | Yes at TechDesk boundary | Unique mailbox-scoped source key returns the existing case. Case/evidence saga resumes incomplete steps. |
| Attach email to case | Yes | Unique `(case, source identity)` upsert; require full snapshot before success. |
| Upload/complete case file | Yes by upload/attachment ID | Verify object hash/size; completion is one-way and duplicate completion returns existing outcome. |
| Create Teams thread | Conditional | Persist command before Graph call. After timeout, search only within the initiating agent's authorized result/context or operator-reconcile; never create a second chat blindly. Persist mapping immediately on confirmation. |
| Send email/reply | **No after ambiguous outcome** | Prefer create-draft → persist draft ID/correlation → send. On timeout, reconcile bounded Sent Items/draft state using stable correlation where available. Otherwise show “delivery unknown—check Sent Items”; agent explicitly chooses resend with a new command ID. |
| Send Teams message | **No after ambiguous outcome** | Read the known chat around attempt time and match returned/correlated message where safely possible. Otherwise show unknown and require explicit resend. |
| Add Teams member | Conditional | Read membership first; `already member` is success. Do not proceed as though addition succeeded if Graph rejected it. |
| Publish SharePoint KB article | Yes with publication key | Store a unique case/publication key in the list item and link store; query before retry. |

### 10.3 Failure classes

- **Validation (400/422):** no retry; preserve draft and explain correction.
- **Authentication/consent (401/403):** no blind retry; require reconnect or permission request.
- **Conflict/not found (404/409):** resource-specific read-back; do not coerce to empty success.
- **Throttle/transient (429/5xx):** retry only safe/idempotent operations using `Retry-After`, exponential backoff, jitter, and a cap.
- **Network timeout after submission:** mark `unknown` for non-idempotent sends.
- **Durable store unavailable:** reject or pause commands that require journaling/mapping. Never claim success using process memory.
- **Terminal workflow failure:** retain visible remediation state and operator action; do not loop forever.

## 11. Refresh, webhook, delta, and reconciliation model

### Refresh hierarchy

1. **Immediate read-back** after a confirmed command.
2. **Webhook invalidation** for low-latency refresh.
3. **Delta query** with durable delta link where Graph supports the scoped resource and permissions.
4. **Bounded paginated recovery scan** with an overlap watermark when delta is unavailable or invalid.
5. **Periodic full scoped reconciliation** at a low frequency for operational assurance, never a tenant-wide crawl.

### Checkpoint rules

- Checkpoints are per resource scope: mailbox/folder, personal-folder intake config, known Teams chat, or approved SharePoint list.
- Commit the new checkpoint only after all derived durable effects commit.
- Treat Graph next links and delta links as opaque secrets; keep server-side.
- If a link expires or returns invalid-sync-state, discard it and scan from the last committed watermark minus a documented overlap.
- Deduplicate at the write boundary using immutable/source keys, not an in-memory set.
- Webhook receivers validate subscription, client state, tenant, and resource, acknowledge quickly, and enqueue work.
- Duplicate notifications coalesce by resource key.

### Resource-specific reconciliation—no generic merge

| Resource | Reconciliation rule |
|---|---|
| Mailbox browser | Replace the displayed page from Graph; retain only TechDesk association badges. Never write cached message edits back. |
| Pending Inbox triage | Add unseen eligible source IDs. Refresh selected metadata. If no longer in Inbox, mark `withdrawn/moved` after a direct check; preserve the agent decision history. |
| Personal-folder intake | Claim unseen source key, create at most one case, resume stale leases, cap retries, and expose terminal failures. |
| Case snapshot | Immutable. Remote changes do not alter it. A user may explicitly capture a new snapshot/version. |
| Teams | Fetch messages/members for known mapped chat. Touch mapping activity. A missing chat becomes unavailable/tombstoned; content is not synthesized. |
| SharePoint KB | Invalidate cache and read the current item. Case pins remain links; deleted/unavailable items show that state. |
| Command journal | Reconcile only the specific target and attempt; never infer success from unrelated nearby content. |

## 12. Offline, stale, authentication, permission, and failure UX

| State | Required UX |
|---|---|
| Online/fresh | Show source (“Microsoft Outlook,” “Teams,” “SharePoint,” or “TechDesk snapshot”) and normal actions. |
| Cached/stale | Show last refreshed time and stale badge; allow reading safe cached metadata, but disable commands that depend on current membership/location. |
| Offline | Cases and admitted evidence may remain readable if locally/API available; mailbox, live Teams, and SharePoint reads show unavailable. Compose may save a TechDesk draft, but **must not queue an automatic send** unless product explicitly introduces an outbox with command semantics. |
| Cursor expired/server restarted | Keep selection if possible, restart the list from page one, and say “Mailbox list refreshed.” No error implying message deletion. |
| Not connected | Explain which capability requires Microsoft connection; case work remains usable. |
| Reconnect required | Preserve drafts, disable personal/Teams writes, and provide reconnect action. Never switch to another identity or app-only personal access. |
| Case/Shared sending unavailable | Show the approved shared support mailbox label and the failing prerequisite (RBAC, case access, application access policy, configuration, or durable journal/audit store). Disable send; never substitute session email or a personal mailbox. |
| Personal sending unavailable | State that Personal mode requires the connected agent's delegated Microsoft identity at `/me`; offer reconnect where applicable. Do not substitute the shared mailbox. |
| Permission missing | Name the capability (`Mail.ReadWrite`, Teams send/membership, SharePoint site) and provide admin/user remediation; do not render an empty collection. |
| Resource moved/deleted | Show snapshot if case-admitted; otherwise show “no longer available in Microsoft 365.” Do not fabricate filename, body, or link. |
| Command pending | Prevent duplicate submission and show progress. |
| Command failed | Keep draft/input, show corrective error and safe retry action when allowed. |
| Command outcome unknown | Prominent “may have been sent/created” state, link to verify in Microsoft 365, and explicit resend/reconcile choices. |
| Recovery backlog/terminal intake failure | Health badge with count, last success/check time, actionable error, and operator retry after correction. |
| Partial case creation | Open the created case with an “evidence pending/failed” banner and remediation; never hide the split outcome. |

## 13. Audit and compliance boundary

### TechDesk audit records

Record:

- Authenticated TechDesk actor and linked Microsoft identity reference.
- Command ID, operation, case/workflow ID, server-resolved resource scope, timestamps, outcome, and Microsoft request ID.
- Explicit email send mode; for Case/Shared, the configured approved shared mailbox ID and RBAC/case-authorization decision; for Personal, the verified delegated `/me` identity reference. Never record session email as an app-only authority.
- Triage decision, claim/retry transitions, source key, resulting case/evidence link, and reason for terminal failure.
- Snapshot provenance: source system, source tenant and mailbox scope, immutable message ID where available, `internetMessageId` and Graph change metadata where available, capture actor/time, content hash, version, commit result, and retention class. The audit trail distinguishes mutable Graph capture input from the immutable committed snapshot.
- Teams mapping creation/discovery/tombstone and SharePoint publication/linking.
- Administrative configuration and consent connection/disconnection events.

Do not record tokens, authorization headers, full webhook payloads by default, attachment bytes, or message bodies in general logs.

### Microsoft boundary

Microsoft 365 remains responsible for transport records, mailbox/chat/SharePoint content history, Unified Audit Log, retention labels/policies, legal hold, eDiscovery, DLP, and tenant access controls. TechDesk remains responsible for retention, disposal, case-level access, and legal-hold execution for its own case/workflow and evidence records in the `crm.*`/approved evidence-storage boundary. D365 remains responsible for imported CRM master-data retention/hold. TechDesk must not claim that its command log proves end-recipient delivery or replaces Microsoft audit.

### Correlation and subject rights

- Preserve Microsoft request IDs and TechDesk command IDs for cross-system investigations.
- Apply legal hold independently to the Microsoft source and TechDesk case evidence where both exist.
- Deletion/subject requests require coordinated workflows; deleting a TechDesk snapshot does not delete Microsoft content, and vice versa.
- Access to case snapshots follows case authorization, not original mailbox browsing rights. That broadened access is the purpose and risk of admission and must be audited.

## 14. Single-workspace UX architecture

TechDesk presents one shell, but each pane retains source semantics:

1. **Inbox workspace:** shared/personal mode, folder list, paged message list, reading pane, freshness, and Outlook commands. Create Case is available only for eligible pending triage; ordinary reply/forward/delete remain mailbox capabilities.
2. **Triage workspace:** eligibility and support decisions layered onto live mailbox context. Case badges come only from server-backed associations.
3. **Case workspace:** authoritative case header, workflow, logs, admitted email snapshots, uploaded files, and communication tabs. Live Microsoft content is labeled separately from snapshots.
4. **Compose workspace:** one reusable composer invoked from Inbox or case context. It requires a visible send mode: **Case/Shared** displays the one approved shared support mailbox and is available only after RBAC/case authorization; **Personal** displays the verified delegated `/me` identity and is available only when explicitly selected. It displays recipient scope, case association, and command outcome. Draft state is keyed by authenticated agent, explicit mode, and case/message context and is cleared on account switch. No UI-provided or session email selects an app-only mailbox.
5. **Teams workspace:** list only mapped case discussions; live history and membership; create/send only with delegated identity. Read-only and unavailable are distinct.
6. **Knowledge workspace:** live SharePoint search/read, explicit open-in-SharePoint, pin/link to case, and idempotent publish from a resolved case.
7. **Connection/health affordance:** separate shared-service health from the agent's delegated connection and from permission-specific status.

The UI may aggregate these panes, but it must not flatten them into one undifferentiated “timeline” whose records appear equally authoritative. Each item carries `source`, `mode`, `freshness`, `association kind`, and—when a snapshot—`capturedAt`.

## 15. Simplification opportunities

| Decision | Area | Action and rationale |
|---|---|---|
| **Keep** | Full case snapshots | Preserve stable case evidence with provenance and retention. |
| **Keep** | Personal-folder message ledger/recovery | Required for at-least-once webhooks, crash recovery, capped retry, and one-case-per-source. |
| **Keep** | Teams mappings | Required to constrain app-only reads and hide Graph chat IDs; not a content replica. |
| **Keep** | Owner-scoped delegated `/me` access | Prevents cross-mailbox access and correctly attributes Teams writes. |
| **Keep** | Server-resolved approved shared support mailbox and safe attachment rendering | Case/Shared sends and shared triage use protected configuration and app-only authority; Personal sends remain delegated `/me`. |
| **Narrow** | In-memory mailbox cursors/folder refs | Use only for disposable browse navigation; never workflow or recovery. Make expiry UX explicit. |
| **Narrow** | In-memory webhook subscription maps/activity markers | Persist or reconstruct from durable mappings/config; treat markers only as invalidation hints. |
| **Narrow** | Shared and personal triage copies | Store the minimum needed while pending; purge content after disposition per policy. |
| **Narrow** | Bounded mailbox reads | Retain UI page bounds, but add durable delta/checkpoint or paginated overlap recovery for ingestion. |
| **Narrow** | SharePoint list auto-discovery | Replace production “first custom list” fallback with administrator-approved pinned configuration. |
| **Narrow** | Moved-attachment heuristic | Keep as explicit bounded recovery with ambiguity errors; prefer immutable IDs and admitted bytes. |
| **Narrow** | Mock/process-memory provider fallback | Limit to local/test/demo environments and label clearly; fail closed in configured production. |
| **Remove** | Subject tag as durable case association | Continue only as display/search aid during migration; durable links become authority. |
| **Remove** | Generic union of subject-matched mail and snapshots as if synchronized | Render distinct live and captured sources, deduplicated by explicit link/correlation. |
| **Remove** | In-memory processed IDs as correctness mechanism | Database unique source key and ledger own dedupe; memory may optimize only. |
| **Remove** | Silent empty results for permission/service failures | Return typed unavailable/permission states. |
| **Remove** | Non-fatal invisible snapshot failure | Use transaction/saga and visible evidence status. |
| **Remove** | Legacy session-email app-only case sends | Remove `/users/{req.user.email}` targeting. Do not migrate by aliasing session email; fail closed until the approved shared mailbox, RBAC, durable command journal, and audit path are active. |

## 16. Phased adoption plan and acceptance gates

### Phase 0 — Approve boundary and policy

- Approve this decision, data classification, owners, and non-goals.
- Compliance assigns retention classes/durations for triage, evidence, commands, tokens, and audits.
- Inventory application and delegated Graph permissions.
- Name the TechDesk owner for `crm.*` case/workflow retention and holds, the D365 owner for imported CRM master data, and the approved shared support mailbox owner.

**Gate:** Signed system-of-record matrix explicitly distinguishes TechDesk-owned `crm.*` case/workflow records from D365-owned imported master data; named data/hold and mailbox owners; approved retention schedule; security approval of app-only/delegated scopes.

### Phase 1 — Observe and make uncertainty explicit

- Add source/freshness/unavailable/unknown semantics to API contracts and UI.
- Establish command IDs and audit correlation without changing user flows.
- Audit the legacy mismatch (delegated `/me` reads versus app-only `/users/{req.user.email}` sends), identify every caller, and prohibit new use of session-derived app-only mailbox targets.
- Measure Graph throttles, webhook lag, cursor expiry, bounded-query truncation, snapshot failure, and recovery backlog.
- Ensure configured production never silently serves mock/process-memory state.

**Gate:** Dashboards and alerts cover command outcomes and recovery health; forced 401/403/429/5xx/timeout scenarios have approved UX; no token/content leakage in logs; every outbound path is classified as current legacy, Case/Shared target, or Personal target.

### Phase 2 — Durable command and association boundary

- Introduce command journal and operation-specific retry rules.
- Implement explicit send mode and server-side identity resolver: Case/Shared resolves only the configured approved mailbox after RBAC and case authorization; Personal resolves only verified delegated `/me`.
- Make journal/audit persistence a precondition for sends and fail closed when it is unavailable.
- Make source-email case insertion and manual attach idempotent at database boundaries.
- Add durable outbound correlation and stop treating subject tags as proof.
- Make case/evidence creation transactional or saga-based with visible partial state.
- Pin approved SharePoint site/list and persist publication links.

**Gate:** Duplicate requests create at most one case/link/publication; ambiguous sends do not auto-duplicate; no app-only endpoint can be selected by session email; unauthorized/misconfigured/unavailable-journal Case/Shared send fails closed; every case badge is server-backed; snapshot failure is recoverable and visible.

### Phase 3 — Durable refresh and recovery

- Persist/reconstruct subscriptions from resource mappings.
- Add mailbox/folder delta where supported; otherwise checkpointed paginated overlap scans.
- Separate `withdrawn/moved` from agent `rejected`.
- Add dead-letter/operator remediation for personal-folder intake.
- Recover invalid next/delta links without losing source items.

**Gate:** Tests demonstrate duplicate, delayed, out-of-order, and lost notifications; restart mid-claim and mid-page resumes safely; ingestion beyond 50 messages is complete; one source creates at most one case.

### Phase 4 — Remove legacy pseudo-sync

- Stop subject-based association authority and legacy topic discovery except explicit migration tools.
- Remove the legacy `/users/{req.user.email}` app-only send path only after target Case/Shared and Personal paths meet their gate; do not retain an automatic fallback.
- Render live content and snapshots as separate source types.
- Purge triage content and stale checkpoints under approved retention jobs.
- Remove production in-memory durability fallbacks.

**Gate:** No supported feature depends on subject/topic inference, process memory, session-derived app-only mailboxes, or a generic merge; retention deletion is auditable; rollback uses compatibility reads without restoring dual authority.

### Phase 5 — Optimize least privilege and operations

- Reduce Graph scopes/resource access where telemetry proves unnecessary.
- Rotate token-encryption keys with versioned key management.
- Tune polling, delta, and webhook renewal from measured SLOs.
- Conduct recovery, legal-hold, account-disconnect, and access-review exercises.

**Gate:** Security review passes; recovery SLOs are met; operational runbooks are exercised; compliance verifies both Microsoft and TechDesk evidence paths.

## 17. Architecture decision checklist for future features

Every Microsoft 365 feature proposal must answer:

1. What user outcome belongs in the TechDesk single workspace?
2. Which of the five patterns applies?
3. What is the system of record for every field and content item?
4. Why is any durable TechDesk copy necessary? What event admits it?
5. What is the source key, tenant/mailbox scope, and public opaque identifier?
6. Which identity executes the operation: TechDesk user, delegated Microsoft user, app, or service?
7. For email send, is the mode explicit? Case/Shared must identify the one server-resolved approved mailbox and RBAC/case authorization; Personal must be delegated `/me`. Confirm session email cannot select an app-only mailbox.
8. Are the permissions least-privileged and resource-scoped?
9. What is the idempotency key and database uniqueness boundary?
10. Is a retry safe after a timeout? How is an ambiguous outcome shown?
11. What does immediate read-back verify?
12. What does the webhook invalidate, and how are tenant/clientState/resource validated?
13. What durable delta/checkpoint or bounded recovery covers missed notifications and restarts?
14. What exact domain transitions occur? Confirm there is no generic merge.
15. What are paging limits, throttling behavior, overlap window, retry cap, and terminal state?
16. What happens offline, stale, disconnected, forbidden, moved, deleted, or partially completed?
17. What is logged in TechDesk, what remains in Microsoft Audit, and how are they correlated?
18. What retention class, purge trigger, legal hold, and data-subject workflow apply?
19. Can the same outcome be achieved by a link or live read instead of a snapshot?
20. Does production fail explicitly rather than silently use mock or memory storage?
21. If case/workflow data is physically stored in D365 PostgreSQL, which TechDesk-owned `crm.*` fields are written and which D365 master-data fields remain read-only? Confirm no generic bidirectional sync.
22. For admitted Graph evidence, which immutable message ID, `internetMessageId`/change metadata, source tenant/mailbox, capture time, hash, and snapshot version are committed?
23. What acceptance tests prove duplicate safety, authorization isolation, restart recovery, no data loss beyond the first page, and fail-closed identity selection?

An unanswered item blocks implementation approval.

## 18. Risks and tradeoffs

| Risk/tradeoff | Consequence | Mitigation |
|---|---|---|
| Live reads depend on Graph availability and latency | Some communication panes become unavailable while cases remain usable | Typed stale/unavailable UX, bounded cache, retry/backoff, Microsoft deep links. |
| Bounded snapshots duplicate selected content | Additional privacy, storage, discovery, and deletion obligations | Explicit admission, minimum content, hashing, access audit, case retention/hold. |
| No generic sync limits offline capability | Agents cannot browse full mailbox/Teams offline | Intentional non-goal; allow case evidence and drafts only. |
| App-only permissions can be broad | Larger blast radius | Resource-specific application access policy, approved mappings, scope reviews, no arbitrary discovery. |
| Current legacy app-only send targets `/users/{req.user.email}` | Session identity can select a mailbox with app authority, causing incorrect authorization and attribution | Migrate fail-closed to explicit Case/Shared server resolution, RBAC/case authorization, durable journal/audit, and Personal delegated `/me`; remove legacy path after gate. |
| Delegated identity differs from cockpit identity | Misattribution or confusing permissions | Display sending identity; bind by agent ID; verify `/me`; no silent fallback. |
| Graph sends have ambiguous timeout outcomes | Duplicate messages if blindly retried | Command journal, draft/correlation strategy, bounded reconciliation, explicit resend. |
| Next/delta links expire | Recovery can restart and replay | Durable checkpoint, overlap scan, write-boundary dedupe. |
| Subscription state currently uses process memory | Restart loses low-latency markers | Reconstruct/persist; polling/delta remains correctness path. |
| Subject/topic conventions are easy but weak | False associations and missed messages | Durable links/correlation; retain conventions only for migration/search. |
| Case creation and snapshot may split | Case exists without promised evidence | Transaction/saga, evidence-pending state, remediation queue. |
| Retention spans two authorities | Incomplete hold/deletion if handled in one system only | Coordinated compliance workflow and correlation IDs. |
| Physical D365 PostgreSQL storage obscures case authority | Teams may treat TechDesk case data as D365 CRM master data or create an unauthorized sync | Field-level authority matrix: TechDesk owns case/workflow `crm.*` records; D365 owns imported accounts/contacts/assets/locations; no generic bidirectional case sync. |
| Graph message changes during capture | A snapshot can be described incorrectly as immutable source content | Treat Graph read as mutable input; immutability begins only at committed snapshot version with required provenance and hash. |

## 19. Glossary

| Term | Meaning |
|---|---|
| **App-only token** | Microsoft Graph token representing the Entra application, not an agent. |
| **Bounded snapshot** | Purpose-limited evidence record whose committed version is immutable. Graph content remains mutable while it is captured. |
| **Command journal** | Durable record that makes a requested side effect traceable and idempotent at the TechDesk boundary. |
| **Delta link** | Opaque Graph continuation checkpoint representing changes since a prior complete delta traversal. |
| **Delegated token** | Graph token representing the connected Microsoft user and their consent/permissions. |
| **Durable link** | TechDesk-owned association to a Microsoft resource without copying its lifecycle. |
| **Graph** | Microsoft Graph API used to access Exchange, Teams, SharePoint, and identity resources. |
| **Immutable message ID** | Outlook message identifier requested with `Prefer: IdType="ImmutableId"` to reduce ID changes when a message moves. |
| **Invalidation hint** | Webhook signal that prompts a read; it is not the authoritative changed content. |
| **Lease** | Time-bounded exclusive claim on workflow work, reclaimable after worker failure. |
| **Reconciliation** | Resource-specific comparison/read-back that advances explicit workflow state. |
| **System of record** | System with final authority over a data class and its lifecycle. |
| **TechDesk workflow** | Support-specific state whose lifecycle is owned by TechDesk. |
| **Watermark** | Durable time/checkpoint used to bound a recovery scan, normally with overlap. |

## Appendix A — Repository evidence

All paths below were verified in this workspace when this decision was written.

| Repository file | Evidence used |
|---|---|
| `.local/tasks/define-m365-techdesk-boundary.md` | Task constraints, required patterns, authority boundary, and out-of-scope items. |
| `.agents/memory/mailbox-actions-and-case-links.md` | Mailbox actions independent of triage and server-backed case associations. |
| `.agents/memory/personal-folder-case-intake.md` | Durable source key, leases, capped retries, subscriptions, and recovery scans. |
| `.agents/memory/case-email-attachments.md` | Case membership, server-resolved mailbox, delegated `/me`, full snapshots, and safe MIME handling. |
| `.agents/memory/teams-delegated-oauth.md` | Delegated Teams writes and constrained app-only history reads. |
| `.agents/memory/teams-thread-persistence.md` | Opaque TechDesk thread IDs and durable mapping failure behavior. |
| `.agents/memory/graph-employee-directory.md` | Server-side directory lookup and minimal identity fields. |
| `docs/case-create-pipeline.md` | Existing intake stages, case fields, logs, snapshot, and deduplication description. |
| `artifacts/api-server/src/routes/email-triage.ts` | Mailbox browser, in-memory cursors/folder refs, live body/actions, triage endpoints, personal-folder configuration, and attachment proxying. |
| `artifacts/api-server/src/lib/email-poller.ts` | Shared-mailbox two-minute poll and latest-50 unread bound. |
| `artifacts/api-server/src/lib/email-triage-store.ts` | Shared persistent triage content/status and missing-from-Inbox reconciliation. |
| `artifacts/api-server/src/lib/personal-email-triage-store.ts` | Owner-scoped personal triage, latest-50 unread bound, lazy body persistence, claims, and delegated permission errors. |
| `artifacts/api-server/src/lib/graph-inbox-sync.ts` | Direct bounded-concurrency Inbox existence/metadata checks and transient-failure handling. |
| `artifacts/api-server/src/lib/personal-folder-intake.ts` | Durable config, subscriptions, watermark/next link, 20-by-50 recovery bound, ledger, leases, attempts, and terminal status. |
| `artifacts/api-server/src/lib/email-case-intake.ts` | Source-key case insertion, provenance/log records, snapshot construction, and currently non-fatal snapshot failure. |
| `artifacts/api-server/src/routes/email.ts` | Manual attach authorization/snapshot requirement, case email timeline, attachment recovery, delegated `/me` case reads, and the current send route's session-email sender input. |
| `artifacts/api-server/src/lib/email-attach-store.ts` | Durable case-email links/snapshots, idempotent upsert, process cache fallback, and bounded browse behavior. |
| `artifacts/api-server/src/lib/email-store.ts` | Subject-tag case lookup, 50-per-folder bounds, Graph send/draft/upload behavior, attachment forwarding, and current app-only Graph `/users/{senderEmail}` send endpoints. |
| `artifacts/api-server/src/routes/case-attachments.ts` | Case file upload, completion, retrieval, size limit, and safe content disposition. |
| `artifacts/api-server/src/lib/case-file-attachment-store.ts` | TechDesk-owned case file metadata persistence. |
| `artifacts/api-server/src/lib/case-file-storage.ts` | TechDesk case file object storage boundary. |
| `artifacts/api-server/src/lib/microsoft-auth.ts` | Delegated scopes, encrypted token storage, `/me` identity, refresh window, and reconnect-required state. |
| `artifacts/api-server/src/routes/microsoft-auth.ts` | OAuth route and public Graph webhook boundary. |
| `artifacts/api-server/src/routes/teams.ts` | Delegated identity selection, read-only/error behavior, and Teams commands. |
| `artifacts/api-server/src/lib/teams-store.ts` | Known-thread reads, app-only limitations, live history, legacy discovery, membership checks, and delegated sends. |
| `artifacts/api-server/src/lib/teams-thread-store.ts` | Durable opaque case-thread-to-Graph-chat mappings and process-memory test fallback. |
| `artifacts/api-server/src/lib/teams-subscriptions.ts` | In-memory subscription/activity maps, renewal, webhook validation, and polling fallback. |
| `artifacts/api-server/src/lib/kb-store.ts` | SharePoint provider, list discovery, list/search bounds, live reads, and item creation. |
| `artifacts/api-server/src/routes/kb.ts` | SharePoint-backed KB API reads/search/write failure semantics. |
| `artifacts/api-server/src/routes/graph.ts` | Combined provider health and short-lived status cache. |
| `artifacts/api-server/src/lib/entra-identity-store.ts` | TechDesk-to-Entra identity support in the current server. |
| `artifacts/support-cockpit/src/lib/mailbox-api.ts` | Browser DTOs, server-backed case association, cursor use, and intake health contract. |
| `artifacts/support-cockpit/src/components/TriageInboxPanel.tsx` | Single-pane folder/list/read/compose workflow, polling intervals, connection UX, and query invalidation. |
| `artifacts/support-cockpit/src/components/CaseWorkspace.tsx` | Unified case tabs for email, attachments, Teams, and knowledge interactions. |
| `artifacts/support-cockpit/src/components/TeamsChat.tsx` | Case-scoped Teams user experience. |
| `artifacts/support-cockpit/src/App.tsx` | Cockpit query orchestration, Graph health, triage refresh, and workspace composition. |