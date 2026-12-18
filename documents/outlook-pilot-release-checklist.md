# Outlook-first pilot: implementation and release checklist

## Implemented in this build

- Shared Home/Case Detail, selected-email routing, creation/link refresh, responsive typography, disclosures, scrolling, My Cases and Open Larger View are preserved.
- Both independently launched apps retain the same backend and data. The recent paginated CRM lookup and background refresh improvements are preserved.
- The shared case workspace no longer exposes personal/support inbox navigation, ordinary email composition/reply/forward, embedded Teams, or Quick Steps settings/recorders/shortcuts. Quick Steps execution is guarded even if a saved definition remains in query cache. Stored definitions are not deleted.
- Email Chain and full email-history navigation from activity remain readable, including rich bodies and attachments, but do not offer an ordinary composer.
- KB, Resolve, AI assistance, native Outlook draft handoff, manual New Case, selected-email Create/Link, Customer Lookup and normal case fields remain.
- Tools → Related includes an independent Internal handoff. It uses the existing canonical assignment and case-log APIs, without sending email/chat. Partial failure is explicit and retains request text. The department dependency banner remains a local presentation; the durable evidence is assignment plus case activity. No new persistence schema is claimed.
- User menu → Outlook handover & saved drafts provides retained Microsoft connection controls, access to Outlook, owner-scoped saved draft recovery and an explicit unresolved-intake carry-forward notice.
- No mail records, drafts, signatures, preferences, Graph access or background reconciliation jobs were deleted or disabled. No database migration, publishing, Entra change or customer send was performed.

## Unfinished work and ownership at transition

Unresolved intake is carried forward unchanged, not automatically accepted, rejected or deleted. The support-mailbox team retains shared intake responsibility; each agent retains their personal intake. Review those messages in Outlook and use the add-in's reviewed Create/Link actions. Manual New Case supports phone and other non-email intake. The recovery panel's intake count is the current API response, not a claim that all mailbox pages have been counted.

Microsoft-backed saved drafts remain in Outlook Drafts. The recovery panel can download an authorized JSON recovery copy; attachment references are not attachment bytes. Check Sent Items before resending anything marked uncertain. Do not discard a browser's unsaved composition during rollout: complete/save it before reloading into the simplified UI. Stored content is retained; an unsaved in-memory editor cannot be recovered by a new build.

Native Outlook/Teams own communication and archive operation. **The earlier requirement to search/read Online Archive within TechDesk is not fulfilled or withdrawn by this cleanup.** Confirm supported archive coverage and an acceptable operational fallback with the owner before broad rollout. PST import, Online Archive API support and archive migration are not implemented here.

## Reversible release switch

`lib/case-companion-ui/src/pilot-policy.ts` exports `LEGACY_COMMUNICATION_UI`, currently `false`.

To restore the old communication entry points, set it to `true`, rebuild both web artifacts and publish the approved build. This is an operator-controlled release change, not a user URL/local-storage bypass. It restores retained UI code without reverting current case records or deleting newly saved work. Legacy-mode regression tests explicitly enable this switch; pilot tests use the real default.

After publication, reload existing app sessions so they use the new build; a previously loaded JavaScript bundle is not remotely replaced by this switch. Do not revoke Graph permissions as part of this rollback or cleanup.

## Verification evidence

- Both frontend type checks pass.
- Both production frontend builds pass (with the required per-artifact build environment); API type checking also passes.
- The complete cockpit suite passed: **593 tests in 65 files**.
- The complete Outlook add-in suite passed: **88 tests in 17 files**, including native-assistant visibility/binding.
- 39 targeted backend tests passed for companion binding, authentication boundaries, reconciliation and resolution auto-close.
- The cockpit full-suite pass initially found legacy communication expectations plus two pre-existing stale test fixtures. Legacy rollback tests now explicitly enable the rollback policy; stale latest-update mocks and responsive tab text were corrected. Affected suites were rerun rather than treating removed UI as a regression.
- Default-pilot tests cover hidden communication navigation, retained KB/Resolve, Quick Steps recorder/settings refusal and read-only email evidence. Recovery/handoff tests cover on-demand reads, visible failures and retained edits.
- Native AI reply assistance is visible above the shared workspace, collapsed initially and explicitly labeled for the selected Outlook email/case. It uses the existing reviewed proposal and native insertion flow, never a browser send pipeline. Its visibility and email binding have a regression test.
- The signed-in production UI and Windows Outlook were **not** browser-verified here: Entra sign-in requires an authorized interactive session. Component tests are not native host certification.

## Native/IT acceptance before release approval

- Record the approved production build and host; confirm Entra assignments, iframe/access restrictions and existing consent without broadening permissions.
- Personal and shared mailboxes: no item / unlinked / linked states; create and link; switch emails during delayed saves; pinning; Drafts/Deleted navigation; relaunch; real session expiry; logout and account switching.
- Narrow/medium/wide case and Home layout, scroll-to-bottom, all tabs and fields, disclosure defaults and unsaved changes.
- Open Larger View from Home and the displayed case; KB/Resolve open/save/cancel and blocked-window behavior.
- Approved pilot records only: canonical saves, reload and a second session; reviewed resolution notice; Confirmed closes immediately; No Response uses seven-day inactivity. No unapproved customer sends.
- Closed-panel incoming/outgoing tracking, shared/personal mail, moved-message handling, duplicate/historical guards, Customer/48-hour outgoing handoff and case-contact reply hand-back.
- Visible tracking failures and deferred auto-close on uncertain mailbox coverage; archive coverage/fallback explicitly agreed.
- Confirm agents can recover drafts and understand carried-forward intake and manual non-email case creation.
- Business/IT authorize publishing and the limited pilot rollout. Native acceptance and department-wide rollout are not automatically complete when this build is finished.
