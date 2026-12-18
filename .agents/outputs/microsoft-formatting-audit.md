# Microsoft integrations and presentation audit

## Evidence status
- **Explicit implementation facts** are from source files below.
- **Inferred/architectural facts** are marked **[Inferred]**; `docs/m365-techdesk-boundary-architecture.md` is explicitly labeled “Proposed decision” (lines 1–5), so its target-state statements must not be treated as universally deployed.

## Microsoft identity / Entra ID
- Entra ID is the application sign-in provider: OIDC authorization-code flow with PKCE, `openid profile email offline_access`, tenant check, nonce/state validation, secure HTTP-only cookies, and server session creation (`artifacts/api-server/src/routes/entra-auth.ts:225-328`).
- Stable identity is tenant + object ID (or subject), not mutable email. Existing email matches require explicit administrator-approved migration; otherwise account linking is rejected (`entra-auth.ts:101-221`). This protects case access and delegated-token ownership.
- **Scopes:** sign-in explicitly requests `openid profile email offline_access` (`entra-auth.ts:250-259`). Microsoft Graph delegated scopes are not declared in this sign-in route; they are obtained through the separate Microsoft consent/token connection flow (**[Inferred]**, corroborated by architecture’s delegated-token description at `docs/m365-techdesk-boundary-architecture.md:167-174`).
- Missing Entra configuration returns a friendly 503; invalid tenant/callback/PKCE/state returns an auth error redirect (`entra-auth.ts:232-331`).

## Microsoft Graph / Outlook / Exchange Online
### App-only shared mailbox
- MSAL confidential-client client-credentials flow uses `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, Graph `.default`; token is cached until 60 seconds before expiry (`artifacts/api-server/src/lib/graph-client.ts:1-10,46-105`). Missing credentials/token acquisition failure returns `null`, allowing provider callers to use mock/demo behavior (`graph-client.ts:8-10,84-109`).
- Source comments enumerate intended application permissions: `Mail.Read`, `Mail.ReadWrite`, `Mail.Send`, `MailboxFolder.Read.All`, `User.Read.All`, SharePoint `Sites.Read.All/Sites.ReadWrite.All/Sites.Selected`, and Teams `Chat.Create/Chat.ReadWrite.All/Chat.Read.All` (`graph-client.ts:12-18`). These are explicit code documentation, but actual tenant consent cannot be proven from repository alone.
- Shared triage/intake and shared mailbox operations use app-only Graph against a server-configured mailbox; architecture identifies this as the shared support mailbox and says mailbox target must be server-resolved, not derived from session email (`docs/m365-techdesk-boundary-architecture.md:94-116`).
- Typical data flow: Graph mailbox folders/messages/body/attachments -> API -> cockpit; commands include send, reply/reply-all/forward, move/delete (delete represented as move to Deleted Items), mark-read, and triage accept/reject. Microsoft remains authoritative; TechDesk stores workflow state and admitted evidence snapshots (`m365-techdesk-boundary-architecture.md:70-76,106-116,180-197`).
- No credentials means mock providers; Graph failures are surfaced as unavailable/degraded rather than silently treated as current data (**[Inferred]** from provider architecture and Graph null-token contract).

### Delegated personal mailbox / personal triage
- Personal mailbox access uses the authenticated agent’s delegated Microsoft token and Graph `/me`; owner/mailbox scoping prevents one agent seeing another’s queue. Personal actions include unread triage, lazy body read, send/reply/forward, move/delete/mark-read, and folder intake (`m365-techdesk-boundary-architecture.md:108-126,140-147`).
- Delegated identity is server-verified (Microsoft `/me` email/display name), not assumed from Replit session email; encrypted delegated access/refresh tokens are agent-keyed (`m365-techdesk-boundary-architecture.md:167-174`).
- Explicit no-fallback rule: expired/missing delegated consent must produce reconnect/permission-required behavior; it must not fall back to app-only personal access (`m365-techdesk-boundary-architecture.md:61-64`). Tests also document “never falls back to app-only Graph for an unarchived personal attachment” (search evidence in `artifacts/api-server/src/routes/email-mailbox.test.ts`).
- Personal folder intake is disabled by default, agent-selected, mailbox-bound, and uses durable message ledger/checkpoint/retry processing; Graph webhooks are optimization, not recovery (`m365-techdesk-boundary-architecture.md:140-147`).

### Email snapshots and attachments
- Case admission/manual attach creates a bounded immutable snapshot with source tenant/mailbox, Graph IDs/change metadata where available, capture time, hash/version and provenance; ordinary browsing is live and not a mailbox replica (`m365-techdesk-boundary-architecture.md:70-76,128-138`).
- Email attachment metadata may be stored while bytes are fetched live; admitted bytes become TechDesk case evidence/object-store content. Uploaded case files are separate TechDesk-owned evidence (`m365-techdesk-boundary-architecture.md:128-138,191-194`). Inline rendering is restricted by MIME policy and `nosniff`; active HTML/SVG/XML must not execute (**[Architecture explicit]**, `m365-techdesk-boundary-architecture.md:134-136`).
- Inbox discovery is bounded (latest 50 unread; mailbox pages generally 50; manual attach 30; case-tag reads 50/folder) and therefore requires recovery/checkpoint logic for completeness (`m365-techdesk-boundary-architecture.md:116,122-147`).

## Teams
- Routes provide case thread listing, members, history and send operations (`artifacts/api-server/src/routes/teams.ts:27-38`). Active provider is mock or Graph. With Microsoft connected, delegated token is passed through; live chat writes run as agent because app-only Graph cannot post to live chats (`teams.ts:34-38`).
- The server resolves delegated Microsoft `/me` email/display name rather than Replit session identity (`teams.ts:53-70`), and rejects/asks reconnect when delegated state is absent/expired (`teams.ts:48-51`). Mock Teams remains usable without connection (**explicit**, `teams.ts:34-38`).
- Case chats are durable opaque mappings; history/members are live reads. Create chat, add members, and post message are commands. No app-only send fallback; email fallback is documented in Graph client comments for blocked Teams posts (`graph-client.ts:20-23`), but route-level Teams behavior requires delegated connection (**[Inferred: exact fallback depends on provider route]**).
- Teams loop-ins append a case log entry and update case status per product documentation (`replit.md` search result / `documents/business-process-brief.md`); remote chat content remains Microsoft-owned (**[Architecture explicit]**, `m365-techdesk-boundary-architecture.md:149-157`).

## SharePoint knowledge base
- SharePoint-backed KB uses Graph app-only access (documented application permissions include Sites read/write variants, `graph-client.ts:12-16`). API route comments identify the KB as mock or SharePoint/Graph-backed (`artifacts/api-server/src/routes/kb.ts:1-16`).
- Flow: resolve configured site/list, live list/search/read with paging, preview/link articles, and create a list item when saving a case summary. Content remains SharePoint-owned; TechDesk may retain a reference/pin (`m365-techdesk-boundary-architecture.md:159-165`).
- If SharePoint is unavailable, the product documentation explicitly specifies sessionStorage retry queue and later/manual retry; this is a workflow fallback, not a silent substitute (**[Explicit product rule]**, `replit.md` lines around 132–155 / `documents/techdesk-feature-reference.md`). Site/list resolution is process-cached and should be pinned administratively in production (**[Architecture recommendation]**, `m365-techdesk-boundary-architecture.md:161-165`).

## Dynamics 365 / Azure PostgreSQL
- `D365CRM_DATABASE_URL` connects to the configured Azure PostgreSQL/D365 CRM database; status and table discovery endpoints report missing credentials, connected/server version, or errors (`artifacts/api-server/src/routes/d365crm.ts:4-51`).
- The database physically stores `crm.*` TechDesk case/workflow tables, but TechDesk is the write authority for cases, status, assignment, SLA, logs, triage, links and evidence references. Imported D365 accounts/contacts/assets/locations are read-only CRM master data; there is no generic bidirectional case sync (`m365-techdesk-boundary-architecture.md:203-207`).
- CRM/provider fallback is mock data when live credentials/provider unavailable, and UI badges distinguish DEMO/LIVE/LIVE-warning per integration (**[Explicit product rule]**, `replit.md` lines around 126–155; implementation details should be verified in provider files).

## Other actually present integrations
- **OpenAI** integration library exists (`lib/integrations-openai-ai-server/src/*`); repository search identifies image/audio/batch/client modules. It is not a Microsoft service and no Microsoft auth/scopes apply. **[Explicit presence; purpose inferred from module names].**
- **Replit/cockpit session auth** is separate from Microsoft identity and authorizes TechDesk workflow only; it must not select Microsoft mailboxes (**[Architecture explicit]**, `m365-techdesk-boundary-architecture.md:167-174`).

# Formatting and presentation conventions

## Case IDs and entities
- Case IDs are displayed in uppercase `CASE-####` form in UI fixtures/wireframes (for example `CASE-1031`, `CASE-1065`; `attached_assets/Pasted--Before-writing-any-code-use-this-wireframe-as-the-visu_1780424323034.txt:25-31`; Teams component tests). The exact generator/persistence rule is not established by the inspected excerpts (**[Inferred convention; verify generator]**).
- Names/emails are rendered as `Display Name <email>` in quoted email history (`artifacts/support-cockpit/src/lib/email-content.ts:39-51`). Agent identity helpers exist (`artifacts/support-cockpit/src/lib/agentIdentity.ts`); Microsoft display name/email takes precedence for delegated actions (`teams.ts:53-70`).
- Email subjects use `(no subject)` when empty in quoted history (`email-content.ts:47-50`).

## Dates, times, timezone
- Stored timestamps are parsed with JavaScript `new Date()` and invalid/empty values become null (`artifacts/support-cockpit/src/lib/sla-config.ts:45-54`). SLA calculations use absolute elapsed seconds from creation; no business-hours or explicit timezone conversion is shown (`sla-config.ts:1-12,22-41`). **[Explicit code; timezone handling is therefore runtime/browser/ISO-parser dependent, not an app-defined timezone].**
- UI uses US English locale and 12-hour clock in several components: `toLocaleString("en-US", {month/day/year/hour/minute,hour12:true})` and `toLocaleDateString("en-US", {month,day})` (`artifacts/support-cockpit/src/components/ResolutionPanel.tsx:18`; `TeamsChat.tsx:140`). Email history preserves the timestamp string as supplied (`email-content.ts:47`).
- Relative labels include `Today`, `Yesterday` in the UI/wireframe; exact formatter varies by component (**[Explicit convention from wireframe; implementation may vary]**).

## Statuses, priorities, categories
- Priority enum is uppercase `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, mapped to destructive/orange/primary/green badge colors (`artifacts/support-cockpit/src/components/CaseQueueCard.tsx:24-31`).
- Status labels include `New/Unassigned` (and other mappings continue in `CaseQueueCard.tsx:33+`); status is presented as colored badges. SLA risk uses destructive bold for breached, orange under two hours, muted otherwise (`CaseQueueCard.tsx:18-21`).
- Categories are human-readable strings and used for reporting/MTTR grouping; no canonical category casing list was found (**[Inferred from Dashboard/reporting code]**).

## SLA / target formatting
- Three clocks—First Response, Solution Identified, Resolution—are measured from case creation and configured by priority (`artifacts/support-cockpit/src/lib/sla-config.ts:1-43`). Targets: Critical 4h/1w/2w; High 8h/2w/4w; Medium 1d/3w/6w; Low 2d/4w/8w.
- Durations display compactly as `Xd Yh`, `Xh Ym`, `Xm`, `< 1m`; queue target uses `Breached`, otherwise `d h`, `h m`, or `m remaining` (`sla-config.ts:56-69`; `CaseQueueCard.tsx:8-16`). At-risk threshold is 20% remaining (**[Explicit, from SLAPillGroup search/code]**).

## Email text/HTML sanitization
- Email HTML is deliberately rendered as text, never React/browser markup. Script/style blocks are removed; `<br>` and block closing tags become line breaks; DOMParser decodes entities and `textContent` strips presentation markup; whitespace/newlines are normalized and trimmed (`artifacts/support-cockpit/src/lib/email-content.ts:1-30`).
- Preview collapses newlines and truncates to 140 characters with a Unicode ellipsis (`email-content.ts:33-37`). Quoted replies prefix each line with `> ` (`email-content.ts:39-51`).
- Attachment rendering follows MIME allowlisting/download fallback and `nosniff` per architecture; untrusted active document formats must not execute (`m365-techdesk-boundary-architecture.md:134-136`).

## Responsive UI/style conventions
- Tailwind CSS v4 plus `tw-animate-css` and typography plugin are global (`artifacts/support-cockpit/src/index.css:1-5`). Theme uses CSS variables for semantic background/foreground/border/card/sidebar/primary/destructive/chart colors, with light/dark custom variant and shared radius scale (`index.css:5-67`).
- Components use compact utility classes, semantic badges, cards, tabs, drawers/panels, responsive chart containers (`ResponsiveContainer width="100%"` in `artifacts/support-cockpit/src/pages/Dashboard.tsx:252-264`), and mobile hooks/components (`artifacts/support-cockpit/src/hooks/use-mobile.tsx`, `components/ui/drawer.tsx`). **[Responsive convention explicit; exact breakpoint behavior is distributed across components].**
- Typography conventions include small dense metadata (`text-xs`/`text-sm`), semibold headings, tabular numerals for counts/durations, rounded cards/buttons, muted text for secondary data, and color + text labels for state (not color alone) (**[Explicit utility usage; generalized from inspected components]**).

## Notable trust/fallback caveats
- The architecture document explicitly calls out a legacy mismatch: some legacy case-email reads may be delegated `/me` while sends used app-only `/users/{session email}`; this is a defect, not an approved model. Target/current safeguards require server-resolved shared mailbox and fail-closed behavior (`m365-techdesk-boundary-architecture.md:94-116`).
- Mock providers are intentional when credentials are absent; this keeps the cockpit usable but means DEMO data must not be mistaken for live Microsoft data (`replit.md` lines around 126–155).