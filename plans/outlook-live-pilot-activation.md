# Live TechDesk Pilot Activation

> Historical activation-phase specification. The current continuation is `.local/tasks/outlook-shared-workspace-transition.md`; see `documents/plan-338-outlook-addin-pilot.md` for the November 9, 2026 reconciliation. Do not repeat these activation steps or replace the current shared Home/Case Detail UI.

## What & Why
Make the existing add-in-style interface a live, authenticated alternative entry point into the same TechDesk backend and records used by the current UI. The user considers TechDesk an early pilot and explicitly prefers real shared data over a separate demonstration mode or dataset to evaluate this as the primary agent interface.

Reuse the implemented Outlook frontend, shared controls, backend endpoints and forms. The immediate deliverable is usable in a browser without Outlook installation. Native Outlook remains the target communication host; browser evaluation must distinguish real case workflows from features requiring a selected Outlook message.

This activation phase is superseded by the reconciled shared-workspace continuation. Preserve the original native specification and its authority, retention, email-tracking, host security and cutover requirements; do not rebuild the foundation or claim browser checks certify native Outlook.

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
