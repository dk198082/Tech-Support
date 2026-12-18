# Plan #338 — Outlook shared workspace and controlled transition

**Reconciled: November 9, 2026.** This is the current discussion/IT review copy. The remaining implementation scope is in `.local/tasks/outlook-shared-workspace-transition.md`. The earlier browser activation specification below is historical context, not instructions to rebuild or replace the current UI.

## Business summary

Much of the shared Outlook workspace is already implemented. Continue from the current application rather than starting over. Outlook and standalone TechDesk remain independently accessible entry points to the same backend and real records. Neither a new database nor an app merger is required. Keeping them separate forever is not a settled decision.

**Preserve today's work.** Duplicate communication UI has now been retired for the pilot. Remaining work is native acceptance and controlled rollout—not redesigning the interfaces or repeating the initial pilot build.

**Pilot scope clarification — November 9, 2026:** The owner explicitly wants Inboxes, embedded Teams, ordinary email controls and all TechDesk Quick Steps removed as part of this pilot to avoid confusing agents. This supersedes the earlier requirement to wait until after pilot acceptance for that product decision. The removal is implemented in the current source. Safe rollout checks remain; a second business decision to approve these same removals is not required.

## Reconciled status

**Implementation update — November 9, 2026:** The approved communication cleanup is now implemented in source. See `documents/outlook-pilot-release-checklist.md` for the shipped controls, recovery/rollback procedure and remaining native/IT acceptance gates. This is not a claim of publication or native Windows Outlook certification. The two subsequent CRM improvements are also retained: paginated explicit customer searches and bounded/version-aware background refresh.

“Implemented” means present in the current source, not a claim that today's version is already published or certified in Windows Outlook. “Verify” identifies a remaining acceptance check; a business rule being preserved is not evidence that its native journey has passed.

| Area | Current assessment | Plan treatment |
| --- | --- | --- |
| Shared backend and real pilot data | Implemented; both entry points use TechDesk records and rules | Preserve. No demo database, data copying or database reduction |
| Lightweight CRM startup | Implemented scoped shadow-database reads and no bulk-cache readiness gate; subsequent merged improvements add paginated advanced lookups and version-aware background refresh | Preserve these merged improvements and the existing UI; do not restore full-collection startup or creation loading |
| Existing Home and full Case Detail in the add-in | Implemented through the shared production workspace | Preserve original fields, styling, edits and canonical saves; verify field/action parity rather than rebuilding |
| Email-dependent display | Implemented routing: no selected email → Home; unlinked email → Create/Link plus Home; linked email → its case | Retain all three states; confirm actual-client no-item support and mailbox coverage |
| Responsive layout and case scrolling | Implemented narrow/medium/wide reflow and full case-content scrolling | Preserve manual resize, all reachable fields and unsaved edits |
| Compact navigation and field legibility | Implemented “My Cases” label, single-line button/header spacing, darker bold Customer/Contact/Phone/Email/Asset/Serial labels | Preserve; latest header/label changes have targeted checks, not a full native acceptance pass |
| Overview, Case Activity and Attachments tabs | Implemented compact, non-wrapping navigation, with concise Case Activity label at narrow widths | Preserve all three visible selections without horizontal tab scrolling |
| Overview disclosures and text scaling | Implemented: main Case Summary remains visible; Latest Updates, Recommended Next Step, Resolution Summary and Email Chain start collapsed; text scales by available width | Preserve these defaults; resizing or folding must not discard edits |
| Create/link completion | Implemented soft refresh of host and embedded case caches; successful native creation closes its dialog | Preserve immediate display of the saved case, original-email binding and protection against late reads/selection changes; no authentication reload |
| Open Larger View | Implemented top button on embedded Home and Case Detail; opens Home or the currently displayed case | Preserve pinned panel and manual sizing. Native Outlook opens externally via its supported browser mechanism; window versus tab is host/browser-controlled |
| KB and Resolve | Existing components and case-bound tools/dialog support retained | Verify actual host open/save/cancel, permission failures and lifecycle outcomes; do not replace with a new form |
| Pinned use and authentication | Pin/no-item support and session recovery are implemented | Native relaunch/folder/account-switch testing remains. Session recovery is not full Office single sign-on or a guarantee against genuine session expiry |
| Inboxes, ordinary email controls, Teams and all TechDesk Quick Steps | Implemented release-level retirement in standalone and shared embedded UI; retained source/data for rollback | Verify native pilot and release checklist; no communication records, preferences, connections or background jobs were deleted |
| Background email tracking and case automation | Existing backend capabilities remain required | Verify personal/shared incoming and outgoing mail, moved mail, closed-pane operation and Next Action rules; do not infer completion from UI checks |

## Decisions now incorporated

1. **No visual reset.** Reuse the established desktop/add-in appearance. Keep responsive adjustments scoped to the embedded workspace; the shared compact My Cases button fix must not alter the full desktop layout.
2. **Manual resize and larger view are separate features.** An earlier request rejected a popup as an in-place resize substitute. The later explicit request approves a separate **Open Larger View** button. Do not remove that button because of the older wording, and do not describe it as resizing Outlook's native pane.
3. **Do not promise a two-thirds native pane.** Layout responds to space Outlook actually provides. Programmatic pane resizing remains unsupported by the documented Outlook host API used in this assessment.
4. **Keep the selection safe.** Creating/linking from one email must not switch an agent away from a different email selected while that action was completing. Manually browsing a case must never silently associate it with the selected email.
5. **One communication work surface for the pilot.** Remove duplicate inboxes, embedded Teams, ordinary email controls and all TechDesk Quick Steps from both TechDesk surfaces. Keep Outlook as the place for ordinary mail and native Teams for chat. This authorizes UI retirement, not deletion of preferences, drafts, records, integrations or background jobs.
6. **Keep Outlook case tools.** Create Case from selected email, Link to Case, Home, My Cases, Open Larger View, Customer Lookup, KB, Resolve and AI assistance remain. Retain readable case email history; remove its ordinary reply/reply-all/forward/browser-compose controls, not the evidence itself. Approved AI drafts can still be reviewed and handed to native Outlook; do not add a second mail composer or sending pipeline.

## Remaining work, in order

### 1. Establish the release and preservation checklist
- Confirm which current changes are published before native pilot verification. The earlier reconciliation was documents-only; the implementation described here changes UI code but does not publish or alter IT settings.
- Record the current UI as the baseline. Verify narrow, medium and wide Home/Case Detail, scroll-to-bottom, My Cases header fit, label/value distinction, tab visibility, disclosure defaults and preservation of unsaved edits.
- Retain direct links to the correct case and both standalone entry points. Open Larger View must use the displayed Home/case rather than a stale original email selection.

### 2. Complete targeted native Outlook acceptance
- Test supported Windows Outlook versions with personal and shared mailboxes: no selected email, unlinked/linked messages, creation/linking, quick refresh, manual case browsing and selection changes during edits/dialogs.
- Test initial pinning, folder navigation (including Drafts/Deleted), relaunch, real expiry, logout and account switching. Confirm whether additional Microsoft-supported SSO work or IT configuration is needed; do not mark full Office SSO complete based on cookie recovery.
- Verify larger-view launch, blocked-window guidance and browser authentication behavior. Do not promise exact external window size or transferable browser sign-in state.
- Exercise existing KB and Resolve forms, cancellation, case binding, reviewed notice/send-once safeguards and both resolution outcomes using approved pilot records.
- Verify saved changes after reload and in another authorized session. No unapproved customer sends or destructive test data.

### 3. Prove background operation and handoffs
- Verify linked incoming/outgoing mail written in native Outlook, including personal/shared mailbox paths, moved messages and supported archive behavior. Do not assume PST/Online Archive availability.
- Verify outgoing customer mail sets Next Action to Customer with a 48-hour target; a qualifying case-contact reply returns responsibility to the owner. Check historical/duplicate guards.
- Confirm operation with panels closed, visible tracking failures and safe deferral of No Response closure when mailbox coverage is uncertain.

### 4. Preserve the implemented communication cleanup and verify transition safety
- Cover Tech Support Inbox, Personal Inbox, ordinary email/reply/forward/composer controls, embedded Teams, related case buttons and direct retired UI routes.
- Retire **all TechDesk Quick Steps**, including settings, add/edit dialogs, action and shortcut recorders, execution handlers and Quick Steps-specific keyboard registrations, in both standalone and embedded surfaces. Do not alter Microsoft's native Quick Steps.
- Preserve independent case operations, core shortcuts, notes, assignments, due dates, dependencies, retained email evidence and canonical resolution-notice workflow.
- Keep stored preferences, drafts, signatures, records and required APIs/jobs/Graph connections. Define recovery of unfinished drafts and a supported path for pending triage/non-email intake.
- Resolve archive access/ownership and chat-independent handoff requirements before hiding dependent UI.

### 5. Verify and release the simplified pilot
- Present verified results, known host limitations, remaining gaps, access controls and rollback procedure. The 10–15-second routine-update target remains a target, not a measured guarantee.
- Include the approved UI removals in the pilot release once safety checks pass; do not postpone them until the pilot is over or require another product approval for the same scope. Keep a reversible switch and validate both entry points afterward. Production publishing, tenant/access changes and department-wide rollout still require their usual separate authorization.

## Verification evidence and limits

- Recent create/link refresh checks covered late-response and email-selection safety, iframe refresh without a reload, and native dialog-save event handling.
- Larger-view work passed 15 targeted tests and both frontend type checks; routing and origin/source guards were checked.
- Latest compact-header/label changes passed 10 targeted responsive/queue tests and an isolated compact CSS visual check.
- These checks do **not** certify Windows Outlook or prove every earlier acceptance criterion. Earlier broader cockpit test output also reported two failures (a stale tab-text expectation and a missing latest-update hook mock); triage them before claiming a clean full suite. They were not fixed as part of this document revision.
- Native pilot outcomes, production publication and IT approvals must be recorded separately; this review does not mark the whole task complete.

## Scope safeguards

No database shrinking, permanent deletion, new demo datastore, broad styling changes, app merger, automatic publishing, new Microsoft permissions, archive migration or department-wide rollout is authorized by this revision. Preserve prior security, retention, approval, email-tracking and resolution requirements unless explicitly superseded above.

## References

- Remaining implementation scope: `.local/tasks/outlook-shared-workspace-transition.md`
- Original native requirements: `.local/tasks/outlook-first-case-assistant-pilot.md`
- IT handoff: `documents/outlook-addin-pilot-build-and-it-handoff.md`
- Feature ownership/cutover detail: `documents/outlook-techdesk-feature-ownership.md`
- Business decision guide: `documents/outlook-techdesk-manager-decision-guide.md`

---

## Historical appendix — earlier browser activation scope

The specification below records the earlier activation phase. Its “Steps” and post-pilot communication-retirement gating are historical, not a new work order, and do not supersede the reconciled baseline and approved pilot cleanup above.

# Live TechDesk Pilot Activation

## What & Why
Make the existing add-in-style interface a live, authenticated alternative entry point into the same TechDesk backend and records used by the current UI. The user considers TechDesk an early pilot and explicitly prefers real shared data over a separate demonstration mode or dataset to evaluate this as the primary agent interface.

Reuse the implemented Outlook frontend, shared controls, backend endpoints and forms. The immediate deliverable is usable in a browser without Outlook installation. Native Outlook remains the target communication host; browser evaluation must distinguish real case workflows from features requiring a selected Outlook message.

This was the earlier activation phase of Plan #338. The reconciled shared-workspace plan above is now current. Preserve the original native specification and its authority, retention, email-tracking, host security and cutover requirements; do not rebuild the foundation or claim browser checks certify native Outlook.

## Done looks like
- The add-in artifact opens a clearly identified live pilot workspace with normal TechDesk sign-in, real case selection and actual account/contact/asset context, case summary, next step, responsibility, due date and admitted email history. Remove fictional cases and the synthetic Outlook backdrop from the normal entry point; never fall back to sample data on an error.
- Both interfaces use the same configured API/environment, records, identity and canonical business rules. No copied dataset, second database, separate pilot persistence or direct browser database connection is introduced. This does not authorize switching environments, changing deployment visibility or deleting records.
- Responsibility, due date and notes save to the real case, survive reload and appear in the current TechDesk UI and another authorized session. Preserve Customer's 48-hour default and backend reply hand-back rules; display failures/conflicts honestly and retain unsaved work.
- Reviewed manual case creation reuses the existing form, real CRM lookups, asset-account precedence and canonical persistence. Without a selected Outlook message, do not fabricate email content, message identifiers, email linking or evidence.
- AI proposals use actual authorized case/knowledge context and the configured provider. Agents review/edit and can copy text in the browser; native draft insertion remains Outlook-only. No canned success, automatic case-content approval or second ordinary-email sending pipeline.
- KB and Resolve open usable browser-safe dialogs/pop-outs while retaining case context, reusing existing real components and services. Preserve defaults ON for KB save and resolution notice, actual server-built email preview/approval, send-once safeguards and uncertain-delivery handling. Confirmed closes immediately; No Response enters Pending Resolution and uses the existing seven-day inactivity process.
- Dialogs remain bound to the authorized case they opened for, even after selection changes. Closing/cancelling does not resolve, publish knowledge or send; dirty-state, popup blocking, delayed saves and stale conflicts have safe visible behavior. Refresh the correct case after success.
- Browser-only startup and browser dialogs do not load Office.js or depend on Office dialog messaging. They must remain usable in a genuine nested Preview iframe without redirecting to about:blank; native runtime selectors are not authentication.
- Selected-Outlook-email linking/creation, native reply insertion and Microsoft host/window behavior are clearly identified as native-only until verified in Outlook. Show real admitted correspondence read-only rather than building another inbox or browser composer.
- The current TechDesk UI remains available during evaluation. Retain the original native pilot installation and personal/shared-mailbox acceptance gates, closed-pane reconciliation and reversible web-email cutover specification. A live browser pilot is not proof those native gates have passed.
- A coordinated verification pass confirms authenticated read/save/reload across both entry points, denied access, case/identity switching, stale conflicts, AI review, KB, both resolution outcomes and embedded-frame behavior. Use authorized pilot records; no bulk edits, deletion or unapproved customer notices for testing. Measure loaded-panel update time separately from load time; 10–15 seconds remains a target.

## Out of scope
- A separate demo database, copied pilot records, a mock primary workflow, authentication bypass, schema pruning or destructive migration.
- Rebuilding Outlook, adding a competing browser mailbox/composer, auto-sending ordinary replies or removing existing web email controls before verified cutover.
- Broad rollout, new permission grants or publishing/access changes without approval, archive/PST work, native client certification without actual tenant tests, and Teams implementation.
- Treating user acceptance of pilot risk as permission to skip existing authorization, explicit saves or reviewed resolution emails.

## Steps
1. Confirm and reuse the existing authenticated API/environment and completed add-in foundation. Make real-data consequences clear without introducing another data store or mandatory demo stage.
2. Replace the default synthetic browser experience with sign-in and real case selection/context. Reuse the case-scoped customer-context endpoint rather than downloading all CRM collections for routine reads.
3. Connect compact responsibility, due-date and note controls to existing canonical writes, with durable confirmation, refresh, conflict recovery and identity-scoped cache clearing. Protect unsaved work when switching cases.
4. Reuse reviewed manual case creation and existing account/contact/asset lookups. Keep selected-email intake and association behind genuine authorized message inputs instead of simulating an Outlook selection.
5. Connect actual AI proposals to browser review/edit/copy. Preserve native insertion behind the Outlook adapter and keep provider credentials and retrieval authorization server-side.
6. Adapt KB and Resolve to a browser host with case-bound open/close/save handling, dirty-state protection and popup-blocking recovery. Preserve real preview/approval, lifecycle and send-once rules rather than reusing the demo reducer.
7. Display existing admitted case correspondence safely and retain Open full case access. Do not create another mailbox or ordinary-email sending surface.
8. Keep browser startup free of Office.js and verify the live interface inside a genuine nested iframe. Verify changed read/write/dialog journeys in one pass without unapproved sends or destructive data changes.
9. Record browser-pilot findings separately from native Outlook findings, keeping IT hosting/consent/client tests explicit. Preserve the original native acceptance and cutover specification; do not retire features or shrink the database during activation.

## Relevant files
- `.local/tasks/outlook-first-case-assistant-pilot.md`
- `documents/outlook-addin-pilot-build-and-it-handoff.md`
- `artifacts/outlook-addin/src/App.tsx`
- `artifacts/outlook-addin/src/components/BrowserHome.tsx`
- `artifacts/outlook-addin/src/components/TaskPane.tsx`
- `artifacts/outlook-addin/src/components/ReplyAssistant.tsx`
- `artifacts/outlook-addin/src/hooks/use-companion.ts`
- `artifacts/outlook-addin/src/lib/companion-api.ts`
- `artifacts/outlook-addin/src/lib/office-runtime.ts`
- `artifacts/support-cockpit/src/components/CompanionHost.tsx`
- `artifacts/support-cockpit/src/components/NewCaseModal.tsx`
- `artifacts/support-cockpit/src/components/KbSearchPanel.tsx`
- `artifacts/support-cockpit/src/components/ResolutionPanel.tsx`
- `lib/case-companion-ui/src/QuickCaseUpdate.tsx`
- `artifacts/api-server/src/routes/outlook.ts`
- `artifacts/api-server/src/routes/cases.ts`
- `lib/api-spec/openapi.yaml`
