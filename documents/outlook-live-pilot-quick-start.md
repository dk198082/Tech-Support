# Live TechDesk Companion Pilot

> Earlier browser-pilot guide. For the current shared Home/Case Detail workspace, preserved UI decisions and remaining acceptance/cutover work, use `documents/plan-338-outlook-addin-pilot.md` (reconciled November 9, 2026). The compact Workspace / Outlook panel preview instructions below describe the earlier companion surface, not a requirement to restore it.

## Start
Open **TechDesk Outlook Add-in** in the project Preview. Its ordinary browser entry point is `/outlook-addin/`. Sign in using your existing TechDesk Microsoft identity if needed.

This interface uses the **same configured backend and real records** as the current TechDesk UI. Saves are real, not simulations. No separate database or copied pilot dataset is involved.

Use **Workspace / Outlook panel preview** above the case list to switch views. Both retain the selected case and unsaved note/AI edits; switching views does not save anything. Preview uses an illustrative narrow width and the native panel's single-column order: case summary, tools, quick update, reply proposal. The browser case selector remains outside the preview frame and is not part of the actual Outlook panel.

The preview hides the extra browser customer-context card and correspondence list without discarding their state. Outlook itself supplies the email/conversation view; browser Copy remains distinct from native draft insertion. Actual Outlook sizing, selected-message behavior and insertion still require the installed add-in.

## Work with a case
1. Search/select an existing case; use the Open only filter as needed.
2. Review case, account/contact/asset context and read-only admitted correspondence. Expand an email to load its full safe body.
3. Use Quick update for responsibility, due date and a note, then Save. Open the same case in the current TechDesk UI and refresh to see the shared result.
4. Generate an AI proposal, review/edit it and copy it into Outlook. Browser mode does not insert or send ordinary email.
5. Use Knowledge or Resolve to open the existing real forms in a separate case-bound window. Allow pop-ups if the browser blocks them; finish/close the current tools window before opening another.
6. New case opens reviewed manual creation with the existing customer/contact/asset lookups. It does not pretend a selected Outlook email was captured or linked.

Resolution uses the existing real preview, approval and send-once workflow. Both KB save and customer notice start ON; review before confirming. Confirmed closes immediately. No Response enters Pending Resolution with the existing seven-day inactivity closure.

## What remains Outlook-only
Selected-message capture/linking and native draft insertion require the installed Outlook add-in. Browser use evaluates real case workflows, not Microsoft host compatibility.

The original native IT/hosting/consent and personal/shared-mailbox acceptance gates remain in `outlook-addin-pilot-build-and-it-handoff.md`. No publication, deployment-visibility or tenant-permission changes are made by this browser activation.

## Plan references
- Feature placement and cutover review: `documents/outlook-techdesk-feature-ownership.md` (recommendations only; no feature retirement authorized).
- Historical activation scope: `plans/outlook-live-pilot-activation.md`.
- Current discussion and reconciliation: `documents/plan-338-outlook-addin-pilot.md`.
- Remaining shared-workspace implementation scope: `.local/tasks/outlook-shared-workspace-transition.md`.
- Original native continuation: `.local/tasks/outlook-first-case-assistant-pilot.md`.

## Verification boundary
The activation passed 39 add-in tests, eight companion-host tests, TypeScript checks for both frontends and the add-in production build. These automated checks exercise API contracts, case-bound browser messaging, unsaved-work handling and content safety; they are not a substitute for a signed-in live-record pilot.

Microsoft Entra sign-in requires an actual account session. No test-account bypass was added, and live case writes or customer notices were not performed during automated verification. Native Outlook tenant/client acceptance remains a separate gate.
