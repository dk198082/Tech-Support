# Outlook and TechDesk: Feature Ownership and Transition Review

**Prepared:** November 5, 2026  
**Status:** Recommendations for product-owner, agent, manager and IT review  
**Scope:** Design and transition planning only. No features have been removed, hidden or changed by this review.

For a plain-language discussion and approval worksheet, use the [Manager Decision Guide](outlook-techdesk-manager-decision-guide.md).

## 1. Recommended direction

**Outlook handles email. TechDesk owns support workflow. The Outlook add-in puts routine case work beside the email.**

Keep the full TechDesk app for case queues, detailed investigation, non-email intake, customer administration and manager oversight. Use the same backend, identities, records and business rules from both entry points. A smaller panel does not justify shrinking the database or deleting records.

“One place” should mean one authoritative workflow for each job, not forcing every job into one narrow panel. Accessing a shared case-update form from two places is useful; maintaining two competing email clients is not.

### Direct answers to the three starting questions

1. **Remove the Personal and Tech Support inboxes from TechDesk?** Recommend retiring their browsing and ordinary email actions after native Outlook acceptance and an approved, reversible cutover. Preserve background tracking, case correspondence, triage outcomes and mailbox connection/recovery controls.
2. **Remove Teams from TechDesk?** Recommend retiring the embedded chat/composer, not the case's internal handoff/dependency workflow or previously admitted collaboration history. Use native Teams for chat/calls. A native Teams companion is a separate optional initiative, not required for this transition.
3. **Add Customer Lookup to the add-in?** Yes. Recommend a visible button that opens a compact, case-aware lookup dialog, with full-record navigation for advanced work. Existing lookup within New Case is not the same as a standalone Customer Lookup button.

These recommendations do not approve a removal or change an earlier archive/Teams requirement. The workshop must explicitly settle those requirements before scheduling their retirement or replacement.

## 2. What exists versus what is recommended

This inventory is based on the current source and pilot documents, not a new runtime or Microsoft tenant certification. Older sections of the business-process brief describe the original cockpit and should not override newer pilot scope or current code.

| Area | Current implementation or documented boundary | Proposed treatment |
|---|---|---|
| TechDesk inboxes | Web Personal and Tech Support mailbox surfaces, email triage and case intake exist. | Transition email work to Outlook; decide where pending triage is reviewed before hiding either inbox. |
| Case email actions | The web case workspace has email viewing/composition actions. Admitted correspondence is also available in the browser companion. | Retain case evidence; retire ordinary web reply/forward/composition after acceptance. |
| Embedded Teams | Web case-context chat and internal collaboration controls exist. | Replace chat with native Teams access; retain structured case handoffs and reviewed case history. |
| Native Outlook pane | Selected-message case context, create/link actions, quick updates, AI reply assistance and full-case navigation are implemented. | Evaluate these on actual pilot clients before making them the sole email-based intake path. |
| Browser companion | Real-data case selection, panel-preview layout, quick updates, AI review/copy, email evidence and browser tools windows exist. | Keep a clearly identified evaluation/support entry point as agreed; it is not the actual Outlook host. |
| Case summaries | AI Summary editing, Recommended Next Step editing/approval, Latest Updates and Resolution Summary sections exist in the add-in components. | Use shared saved values; AI Summary initially expanded, other longer sections collapsed. |
| KB and Resolve | Companion host reuses the existing real KB and resolution components, through browser windows or Office dialogs. | Retain shared forms and canonical rules; do not build separate add-in versions. |
| Customer Lookup | The web app has detailed account/contact/asset views and TechDesk-only reassignment. New Case already uses real CRM pickers. | Add a standalone add-in lookup entry point; do not describe this proposed button as already delivered. |
| Background case email tracking | Reconciliation, durable email associations/evidence and resolution-inactivity processing exist independently of the panel. Shared unread-email triage intake is a separate process. | Preserve tracking and explicitly decide triage policy; neither is just an inbox widget. |
| Native-client acceptance | Handoff documents define personal/shared-mailbox and Outlook-client gates. Browser previews and XML validation do not certify them. | Record actual results and versions before cutover. |

## 3. Target ownership matrix

The four categories describe the intended user-facing location after an approved cutover, not today's state.

### A. Outlook / add-in only

| Capability | Recommended owner and reason | Exceptions / conditions |
|---|---|---|
| Personal/shared inbox browsing, folders, search and read/unread | Native Outlook; preserve agents' established mail experience. | TechDesk still displays authorized case evidence, not a second live mailbox. |
| Reply, Reply All, Forward, new email and ordinary sending | Native Outlook; recipients, formatting, signatures and attachments stay together. | Reviewed resolution notices remain the deliberate backend-send exception below. |
| Mail rules, flags, signatures, mailbox preferences and archive operations | Native Outlook and Microsoft administration. | Do not promise access to Online Archive or local PST through the add-in/API. Record the separate archive decision. |
| Create a case from a selected email | Add-in → reviewed shared New Case form. | No case is created until submitted. Do not restore drag-to-folder case creation as a competing default. |
| Attach/link a selected email to an existing case | Add-in → explicit case selection and confirmation. | Handle an existing conflicting association visibly; do not silently relink. |
| Insert an AI-assisted ordinary reply | Add-in proposes; agent reviews/edits and inserts into native Outlook, then sends there. | No automatic send. Recheck message/case context before insertion. Browser Copy is not native insertion. |

### B. TechDesk app only

| Capability | Why it belongs in the app | Exceptions / conditions |
|---|---|---|
| Full queues, filters, workload review and cross-case search | Work across many cases requires space and is not tied to one email. | Compact existing-case selection is still needed for linking in the add-in. |
| Manager metrics, weekly case flow, SLA and workload reporting | Primarily cross-case oversight. | A single case's urgency/deadline should remain visible in the panel. |
| Complete activity/audit history, related cases and detailed investigation | The full app provides a durable investigation view. | Panel summaries and authorized evidence may provide shortcuts, not a duplicate full workspace. |
| Advanced account/contact/asset maintenance and reassignment | Needs full context and explicit, reviewed changes. | Retain TechDesk-only reassignment; do not change Dynamics relationships or historical case accounts. |
| Configuration, access administration and integration diagnostics | Administrative workflows do not need to occupy the email pane. | An agent must still have a clear panel warning and route to reconnect their own Microsoft connection. |
| Non-email intake: phone, service visit, manually reported issue | Cases must not depend on a selected Outlook message. | Existing browser companion manual creation can remain during evaluation; choose whether it remains a permanent additional entry point. Never invent source email evidence. |
| Bulk/advanced case operations, where authorized | Best handled with queue-level context and explicit review. | This placement is not a claim that new bulk operations already exist or are authorized. |

### C. Both: shared case tools, not separate implementations

| Capability | Add-in presentation | App presentation / safeguards |
|---|---|---|
| Case identity, title, stage, urgency, owner and due date | Compact context, always easy to find. | Complete detail and queue visibility; same records and authorization. |
| AI Summary, Recommended Next Step, Latest Updates and Resolution Summary | Vertically stacked, collapsible sections. | Same saved values; preserve agent edits and explicit next-step approval. Do not treat a proposal as saved approval. |
| Routine responsibility/due-date/note updates | Fast explicit save; target 10–15 seconds after the panel is loaded. | Shared backend rules and conflict handling; timing is a target, not a measured result. |
| Stage, priority and ownership changes | Consider compact controls for necessary routine edits. | Full authorized edits remain; some panel controls may be gaps to implement, not current capabilities. |
| Customer Lookup | Button → search/select/inspect account, contact or asset. | Full customer workspace and advanced maintenance. |
| KB research and solution use | Case-bound dialog; reviewed solution text returns to the correct case/message. | Detailed research workspace using the same services. Direct attachment insertion is not included in the current pilot. |
| Resolve Case | Case-bound dialog retains the parent panel's case context. | Same resolution form, validation, draft handling and canonical confirmation. |
| Case-linked email evidence | Optional compact read-only access when needed; Outlook supplies the selected live email. | Full authorized, safely formatted correspondence and attachments for investigation. Not dependent on each viewer being an email recipient. |
| Case files and technical evidence | Navigate to full case when detail/upload work is too large for the pane. | Retain durable case files, authorized downloads and existing upload paths. Native email attachments remain Outlook's responsibility. |
| Internal handoff/dependency updates | Candidate compact structured action, independent of composing a chat. | Preserve case responsibility, dependency state, notes and audit; use native Teams for conversation. |

Both entry points must call the same canonical services. Preserve expected-version/conflict protection, explicit saves, case-bound dialogs and identity-scoped state. A save must be visible from the other entry point after refresh; it must not create a second copy of the case.

### D. Neither custom surface

| Do not recreate or retain as a separate custom workflow | Intended replacement / boundary |
|---|---|
| A replacement Outlook mailbox/composer/archive client | Native Outlook. Retire duplicate custom screens only after the gates below. |
| A replacement Teams chat/call client | Native Teams; optional future companion uses the same case backend. |
| Separate custom mailbox rules, signatures and email preferences | Microsoft-owned settings. Review existing drafts/assets before retiring their TechDesk controls. |
| Independent AI drafting, sending or case-update pipelines that disagree | Shared case/AI services, reviewed Outlook insertion and canonical backend commands. |
| Silent email-based case creation or ambiguous automatic case linking | Explicit reviewed intake/linking; confidently matched subsequent evidence can continue through background reconciliation. |
| A new replicated mailbox store or smaller replacement case database for the pane | Existing case database and deliberately admitted evidence; no pruning, migration or deletion is authorized here. |

## 4. Customer Lookup design to review

**Entry points**

- Linked email: **Customer Lookup** opens with the current case and account context.
- Unlinked email: **Create Case** and **Link to Existing Case** remain primary. Lookup can help investigate without creating a case or changing an association.
- Manual/non-email work: the app retains full Customer Lookup and New Case.

**Dialog behavior**

1. Search accounts, contacts, machine serials and assets using authorized server-backed lookup; distinguish searching this account from all accounts.
2. Prioritize a confirmed asset match. Serial patterns can propose candidates but must not substitute a guessed machine for a verified record.
3. Show the record's owning account and enough contact/asset detail to disambiguate matches.
4. Separate **View record**, **Use for this case** and **Open full customer record**. Merely opening or selecting a search result must not silently save.
5. Preserve asset-account priority. For a conflicting cross-account asset, ask whether to change the case customer to match; No leaves the case unchanged.
6. After a confirmed change, refresh the bound case in both interfaces and preserve audit history. Advanced contact/asset reassignment stays in the full app and remains TechDesk-only.
7. Keep reviewed new-contact/new-asset creation in the shared New Case form. Decide separately whether the standalone lookup should expose these actions; do not silently expand pilot scope.

**Performance boundary:** routine case reads stay case-scoped; a standalone lookup must not require downloading every CRM collection into the panel. Reuse the existing controlled lookup services and authorization.

## 5. Panel, dialogs and navigation

- **Panel:** case number/title, stage/urgency, Account/Contact/Asset context, owner, Next Action By and due date; stacked summary sections; tools; quick update; reviewed reply assistance. Avoid repeating customer context in multiple cards.
- **Default expansion:** AI Summary open; Recommended Next Step, Latest Updates and Resolution Summary closed. Keep field labels explicit rather than showing unexplained text.
- **Unlinked selection:** show Create Case and Link to Existing Case, plus useful message context. Access denied, connection required, loading, no match and service failure must be distinct states—not an empty pane.
- **Dialogs:** New Case, Customer Lookup, KB and Resolve need room for detailed work. Keep them bound to the case/message opened, even if Outlook selection changes.
- **One Office dialog at a time:** finish or cancel before opening another. KB research during resolution stays in the same dialog; do not assume nested dialogs work.
- **Visibility:** retaining the parent task pane does not guarantee Outlook and the pane remain unobstructed. Validate actual window behavior on each supported client.
- **Full-case navigation:** open the exact case in TechDesk, subject to normal authorization. Do not redirect the agent to an unrelated queue or assume a second window shares an authenticated session.
- **Interrupted work:** protect unsaved summaries, next-step edits, notes, resolution drafts and AI proposals when changing email/case, closing a dialog, signing out or losing connectivity. Never retarget an old draft to a new case.
- **Conflicting edits:** show the conflict, preserve the agent's input and refresh server values. A toast without a durable save is not success.
- **Multiple-case interpretation:** current linking can reject conflicting associations. Whether a single email may legitimately relate to several cases is an unresolved product decision, not an implemented capability.

## 6. Services and records that must survive interface retirement

Removing a navigation item is not permission to delete its backing data, tokens, jobs or rules.

| Preserve / explicitly review | Reason and cutover constraint |
|---|---|
| Entra identity, sessions, per-agent Microsoft connections and server-approved shared mailbox | Panel access and personal/shared mail reads still depend on them. Hiding Teams connection UI must not accidentally remove the Microsoft connection needed for email. |
| Background case email reconciliation, durable cursors, associations and deduplication | Incoming and outgoing correspondence must be admitted while the panel and full app are closed; do not replace it with an open-pane-only watcher. |
| Message identity/correlation rules | Conversation IDs are mailbox-bound; SMTP reply references support cross-mailbox matching. Preserve immutable-ID use and reject ambiguous associations; do not make subject text the sole authority. |
| Next Action By automation | A qualifying accepted Outlook customer send sets Customer and actual-send +48 hours. A qualifying contact reply while awaiting Customer returns responsibility to the case owner. Preserve protection against duplicate/historical events overwriting newer work. |
| Resolution-inactivity reconciliation and seven-day closure | Confirmed closes immediately. No Response stays Pending Resolution until seven inactive days; new activity resets the clock. Uncertain mailbox coverage must not silently permit premature closure. |
| Reviewed resolution notices | Existing server-built preview/approval, support-mailbox dispatch and durable send-once claim remain the ordinary-email exception. Never automatically retry ambiguous delivery. |
| Knowledge publication and draft recovery | Preserve resolution drafts, publication outcomes and recovery paths. Resolution success plus KB failure must not invite duplicate resolution or email sends. |
| Admitted email bodies, safe formatting, attachment metadata/files and authorization | Authorized colleagues need the same case evidence regardless of mailbox recipients; personal live-mailbox browsing remains owner-scoped. Preserve full earlier conversation without including later correspondence. |
| Case activity/audit and collaboration evidence | Do not remove historical Teams entries or dependencies when retiring chat. Access to a private chat does not authorize copying its entire history into a shared case. |
| Shared-mailbox triage process and existing pending items | This is separate from tracking already-linked cases. Decide whether to retain a narrow review queue, review through Outlook, or explicitly retire new triage generation. Reconcile pending/accepted/rejected items first; do not strand them. |
| Agent-owned unsent drafts, AI edits, signature assets and Quick Steps | Inventory before cutover, give agents an explicit recover/migrate/discard choice, and preserve referenced files. Do not auto-send recovered drafts or silently map shortcuts to different actions. |
| Retention and Microsoft-owned mail | The business requires no permanent deletion of records. Removing custom archive/inbox screens does not authorize mail deletion or moving PST/Online Archive content. |

## 7. Workshop checklist and decision log

Suggested participants: product owner, pilot agents, team lead/manager and Microsoft/IT lead. Fill the decision column with **Approve recommendation / Change / Defer**, owner and date. Blank means unresolved.

| ID | Decision to walk through | Starting recommendation | Decision / owner / date |
|---|---|---|---|
| D01 | Retire both replicated inboxes and ordinary web composers? | Yes, after native acceptance and reversible cutover. | — |
| D02 | What happens to pending shared-mailbox triage? | Preserve a deliberate review/claim path; do not treat case linking as triage completion. Choose Outlook versus a narrow work queue. | — |
| D03 | Retire embedded Teams chat? | Yes; preserve structured internal handoffs and prior case evidence. | — |
| D04 | Is a native Teams companion still needed? | Optional separate decision; not an Outlook cutover dependency. | — |
| D05 | Customer Lookup: view only or case association edits? | Support search/view and explicit case association; advanced maintenance opens the full app. | — |
| D06 | Which controls must fit in the narrow panel? | Prioritize identity/context and quick responsibility/due/note changes; avoid duplicating full-case tabs. | — |
| D07 | Which work needs detailed dialogs? | New Case, Customer Lookup, KB and Resolve; actual client window behavior must be checked. | — |
| D08 | What stays in the full app for agents versus managers? | Agents: queues/deep case/non-email intake; managers: workload/reporting/reassignment as authorized. Placement alone grants no new permissions. | — |
| D09 | How are phone/service-visit cases created? | Retain manual app intake; decide the long-term browser-companion New Case entry point. | — |
| D10 | What happens on email selection changes or interrupted edits? | Keep editing or explicitly discard; dialogs retain original bindings, no stale insertion. | — |
| D11 | Who may view admitted correspondence versus live personal mail? | Existing case authorization for evidence; owner-bound delegated access for personal live mail. | — |
| D12 | Where do notifications and follow-up reminders appear? | One rule set; agree primary delivery channel and deduplication before adding another notification stream. | — |
| D13 | How are stale connections and tracking delays surfaced? | Agent-visible status/reconnect route plus operational diagnostics; never imply completeness when delayed. Agree alert owner and response. | — |
| D14 | Does one email ever need more than one case? | Decide explicitly; do not loosen the existing conflicting-link guard as a side effect. | — |
| D15 | What is the accepted archive experience? | Use Outlook for archives; explicitly revisit the earlier request for archive search/read inside TechDesk. Preserve retention. | — |
| D16 | What happens to existing drafts, Quick Steps and signature settings? | Agent-reviewed inventory and recovery; no deletion or automatic send. | — |
| D17 | Which Outlook clients/shared-mailbox access patterns are supported? | IT names the actual builds and arrangements to validate; no blanket compatibility claim. | — |
| D18 | Who approves and can reverse cutover? | Product owner approves; name operational rollback owner, support contact and observable rollback triggers. | — |

## 8. Pilot exit criteria

All results below are **not assessed by this document**. Record date, client/build, mailbox/access pattern, authorized test case, expected/actual result and reviewer. Use designated pilot/test records and recipients; no unapproved customer notices or destructive tests.

| Gate | Evidence required before sole-entry-point cutover |
|---|---|
| Hosting and identity | IT confirms the approved reachable host, installed manifest, supported dialogs, correct identities and personal/shared permissions. Successful XML validation alone is insufficient. |
| Intake and customer matching | Reviewed create/link works for personal and support mail; cancellation creates nothing; retries do not duplicate cases. Serial/asset precedence, conflicting account Yes/No, and standalone lookup work if included in the approved scope. |
| Shared case updates | A saved panel change survives reload and is visible in the app and another authorized session. Concurrent edits and account/case switches cannot overwrite or expose unrelated work. |
| AI and summaries | Summary edits and next-step approval persist. AI text is reviewed; native insertion targets the intended message, preserves existing content/signature, and does not send. |
| KB and Resolve | Search/open/use solution and both resolution outcomes work in actual dialogs. Verify ON defaults, reviewed notice, cancellation, publication failure and ambiguous delivery behavior. |
| Closed-pane communication tracking | With both custom interfaces closed, a qualifying Outlook send is admitted and changes responsibility/deadline correctly; a qualifying customer reply returns it to the owner. Record observed latency and an agreed acceptable delay. |
| Folder and cross-mailbox cases | Primary-mailbox folder moves, duplicate mailbox copies and replies across personal/support mail preserve correct associations without duplicate automation. Archive/PST behavior is a separate requirement—not assumed supported. |
| Tracking outage and closure safety | An expired/denied connection gives a recovery path and does not silently lose history or prematurely close No Response cases. Restore access and verify catch-up without duplicate handoffs. |
| Case evidence and permissions | Another authorized agent sees the same admitted case correspondence and safe attachments; unauthorized users cannot. Historical evidence remains accessible after legacy UI is hidden. |
| Triage, Teams and drafts | Agreed pending-triage path works, internal handoffs remain usable without chat, and agents can recover existing unsent work. |
| Non-email and management work | Agents can create phone/service-visit cases; managers can review workload, reports, reassignment and case history using their actual authorized roles. |
| Usability | Record at least five routine loaded-panel updates per pilot agent/client, including failures and conflicts. Report median/slowest separately from sign-in/load time; assess the 10–15-second target and agree any exceptions. |
| Cutover and rollback readiness | Product owner signs the matrix, unresolved blockers are settled, support ownership is named and the reversible hide/restore procedure is tested before code retirement. |

Do not reinterpret an incomplete gate as permission to remove a feature. A deferred feature needs an explicitly accepted alternative or a narrower cutover scope.

## 9. Reversible transition checklist

### Phase 1 — Agree scope
- [ ] Complete the decision log, including archive requirements and whether Teams companion work remains desired.
- [ ] Inventory every current entry point: navigation, case buttons/tabs, overview email-chain actions, shortcuts, deep links and saved Quick Steps.
- [ ] Separate ordinary email actions from reviewed resolution notices, case-file access, non-email intake and backend tracking.
- [ ] Name the approvers, rollout cohort, tracking-delay expectations, support contact and rollback owner.

### Phase 2 — Close approved gaps and validate
- [ ] Schedule only approved gaps, such as standalone Customer Lookup or independent internal handoff controls.
- [ ] Complete the native-client/mailbox gates above and record evidence; browser preview remains a separate result.
- [ ] Resolve stale Microsoft connections and verify recovery; do not broadly revoke shared email/Teams OAuth access.
- [ ] Reconcile pending triage and inventory drafts/settings/assets with each pilot agent.

### Phase 3 — Reversibly simplify the pilot UI
- [ ] Only after approval, hide the selected duplicate screens/commands for the pilot cohort through a reversible change. Do not delete implementation or records at this stage.
- [ ] Preserve canonical APIs, authentication/reconnect paths, reconciliation jobs, resolution notices, durable evidence and case/manager views.
- [ ] Update help, shortcuts and deep-link behavior so agents are directed to the correct native Outlook or full-case workflow.
- [ ] Check ordinary email is not still offered through overlooked case Reply/Forward buttons or Quick Steps; preserve unsent work before disabling these paths.
- [ ] Monitor intake, tracking freshness, responsibility changes, failed saves, overdue work and agent feedback.

### Phase 4 — Evaluate and approve retirement
- [ ] Compare observed pilot results with exit criteria; product owner and IT approve the next scope.
- [ ] If tracking fails, agents cannot create/link cases, or saved work is lost, pause expansion and use the agreed rollback procedure. Never resend or recreate records merely because a screen was restored.
- [ ] Restore the previous entry points for the affected cohort if required; keep the shared backend and real cases, avoiding reverse data synchronization.
- [ ] Only after a stable agreed observation period, consider removing unused UI code in a separately approved task. Review dependencies, routes, configuration and data retention before any cleanup.

## 10. Approval record

- **Product-owner decision:** Pending
- **Pilot-agent review:** Pending
- **Manager review:** Pending
- **IT/client/security review:** Pending
- **Approved feature matrix / exceptions:** Pending
- **Approved rollout scope and observation period:** Pending
- **Cutover and rollback owner:** Pending

Approval of this document's existence is not approval of the recommended removals.

## 11. Source and implementation reference

Planning and operational references:
- [Current live-pilot scope](plan-338-outlook-addin-pilot.md)
- [Build and IT handoff, native-client matrix and communication boundaries](outlook-addin-pilot-build-and-it-handoff.md)
- [Live browser-pilot quick start](outlook-live-pilot-quick-start.md)
- [Original business/process brief](business-process-brief.md) — historical context; some feature and authentication descriptions predate the current pilot.

Source anchors inspected for this review:
- `artifacts/support-cockpit/src/App.tsx` — inbox entry points, customer navigation and Quick Steps integration.
- `artifacts/support-cockpit/src/components/AccountsReport.tsx`, `ContextPanel.tsx`, `CaseWorkspace.tsx`, `TeamsChat.tsx`, `TriageInboxPanel.tsx` — existing feature surfaces.
- `artifacts/outlook-addin/src/components/TaskPane.tsx`, `CaseSummary.tsx`, `live/LiveWorkspace.tsx` — native/browser entry points and shared case context.
- `artifacts/support-cockpit/src/components/CompanionHost.tsx` — shared create/KB/Resolve tools.
- `artifacts/api-server/src/app.ts`, `lib/email-poller.ts`, `lib/case-email-reconciliation.ts`, `lib/resolution-auto-close.ts` — service startup, separate triage, reconciliation and closure dependencies.

File references identify investigation starting points; they are not permission to delete all code associated with a retired screen.
