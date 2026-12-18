# Outlook case-number subjects: IT activation

## Current scope — existing-case replies, without send enforcement

The manager approved restoring optional draft-only case-number assistance. Case creation remains independent: around half of cases are created by someone other than the responding agent.

- **Case-first:** with a case-linked email selected in Outlook, use **Reply in Outlook** above the embedded case workspace. The source subject and case number are shown explicitly. To choose another source message, select it in Outlook first; the add-in follows that selection. This opens a native reply, not a new message disguised as a reply.
- **Email-first:** start an ordinary Outlook reply, then open TechDesk in that reply's compose window. A verified, unambiguous case link allows a missing case number to be added automatically. The creating and responding agents need not be the same person.
- **Fallback:** if identity or automatic activation is unavailable, open the compose pane and use **Apply Case Number**, reviewing the case and proposed subject first. Conflicting or duplicate references always require manual review. New messages and forwards use manual selection rather than automatic numbering.
- TechDesk verifies the active draft, From address and unchanged subject before writing. It does not automatically reapply a removed number to a draft it has already handled in the current task-pane runtime. Reloading the entire add-in resets this in-memory guard.
- Opening TechDesk on a received email, creating/linking a case, and clicking Outlook Send do not change a received email's subject. The helper never sends, saves/adopts the draft as case evidence, or blocks Send.
- If the original case email is not accessible in the responding agent's mailbox, the operation stops with guidance rather than reading another agent's personal mailbox. Existing Microsoft mailbox permissions still apply.

### Client activation and verification limits

Classic Outlook, New Outlook and Outlook on the web must each be checked in their native host. Native reply opening does not accept a subject or guarantee automatic compose-pane activation; open TechDesk in the reply window if it does not appear. Pinning is optional, not a prerequisite to the manual action. A browser component test cannot establish native inline/pop-out behavior.

Automated host/component checks cover the application behavior; native-client activation and actual draft behavior remain unverified until tested in those clients. Publish the hosted changes before those acceptance checks. No XML, permission or tenant-setting change is included. If an installed task-pane manifest lacks compose support, stop and review that deployment rather than reinstalling send enforcement.

This does not change the separate TechDesk application's own outgoing-email workflows. IT must still retire any previous send-event deployment; hosted assistance cannot clear a cached or separately installed Microsoft 365 send-check registration. Keep the emergency send-handler bypass in place.

## Emergency hosted-handler pause — approved, requires publishing

IT explicitly approved an emergency bypass after manifest update/removal did not restore ordinary Outlook replies. The hosted `send-check.js` now retains the existing action name but immediately calls `event.completed({ allowEvent: true })`. It performs no authentication, case lookup, message access, subject changes or timeout.

This is a deliberate suspension of enforcement for every installation loading this hosted runtime, not successful case verification. The API is not used by the paused handler. Interactive compose assistance is separate and cannot intercept Send.

**This code change only reaches production after the application is republished.** It cannot repair Outlook failing to load the runtime, another deployment's handler or cached old JavaScript. Leave the Microsoft 365 send-check removal in place. Do not reinstall a strict manifest to test recovery.

After publishing, test an unrelated reply with the panel closed, confirm Sent Items/delivery, and verify the task pane. Test both a non-admin account and an admin account on the affected Outlook clients. If the old timeout remains, the client may still use old code or another installation; do not claim recovery is complete.

Do not restore the prior strict runtime as a routine rollback: that would reintroduce the send-blocking incident. Re-enabling enforcement requires renewed manager/IT approval and controlled native-client acceptance tests. The generated send-check manifest is not an activation recommendation while enforcement is paused.

## Current decision — pause strict enforcement (2026-11-17)

The manager approved pausing strict send enforcement for affected users after personal, apparently unlinked email was blocked by the background handler's timeout. **Do not enable or expand Block-mode deployment using the activation steps below.** They are retained as reference only; reactivation requires renewed approval and native-client acceptance checks.

**Approval is recorded, but the Microsoft 365 change has not been applied by this application or Agent.** IT must complete the following:

1. In Microsoft 365 admin center → Settings → Integrated apps, locate the existing TechDesk deployment with the send-check manifest. Check its current version and assigned users/groups before updating; an update can affect every user assigned to that deployment.
2. Update it with `generated-artifacts/outlook-send-check/techdesk-outlook-taskpane.rollback.xml` (downloadable file name: `techdesk-outlook-taskpane.rollback.xml`). This keeps the existing add-in ID and task-pane functionality and removes the native send event. Do not upload `techdesk-outlook-send.production.xml` for this recovery.
3. The supplied recovery version is **1.0.0.4**. It must be higher than the installed version. If the installed version is 1.0.0.4 or higher, obtain a higher-version task-pane-only manifest before updating. Do not assume the installed version from the repository.
4. Scope the recovery to the affected pilot deployment/users. If they share an assignment with other users, review the broader impact before applying the update. Do not create duplicate installations.
5. Allow Microsoft deployment/cache propagation, restart Outlook, and reopen an existing unsent draft. Verify Send no longer invokes the TechDesk background check, and the TechDesk panel still opens. Confirm delivery in Sent Items; absence of a prompt alone is not delivery confirmation.

**Recovery tradeoff:** automatic send-time case-number enforcement is paused. Interactive compose-panel case-number assistance remains available, but is not a send guarantee. Existing cases, email records, Entra permissions and Microsoft connections are retained. No database restore, code rollback, app republish or deletion of drafts is required for this manifest-only recovery.

The production investigation found no native send-check API requests in the available incident window. The exact stalled Office callback, silent SSO operation or network step is not yet established. A verified-unlinked conversation is not the same as a conversation whose verification timed out; do not turn verification failures into automatic permission to send while claiming strict enforcement remains active.

## Expected behavior

For replies, Reply All and forwards in an Outlook conversation linked to a TechDesk case:
- Insert the case's actual stored ID once, for example `Re: [CASE-01069] Installation`.
- Replace duplicate, unpadded or conflicting case references with that one ID.
- Preserve `Re:` / `FW:` prefixes, the remaining subject, body, signatures, recipients and attachments.
- Resolve the case from durable conversation/SMTP links, **not** from an agent typing a case number.
- Leave unlinked conversations unchanged. Do not create a case, send a message, or admit an unsent draft as case correspondence.
- Stop the send if the conversation belongs to multiple cases, rather than guessing.

This uses Outlook's native `OnMessageSend` event and works without an open TechDesk task pane on supported clients. It does not change either app's visual layout.

## Important rollout decision

The separate **send-check manifest** uses Microsoft's **Block** send mode to meet the requirement that a linked reply must not leave without a checked subject. This also means **an unavailable add-in, failed Office SSO, expired Graph connection or TechDesk outage can stop Outlook mail from being sent**, including unrelated replies whose case linkage cannot be checked. The code permits clearly new, unlinked mail without a backend lookup when it can run. Outlook itself can still block when the add-in cannot load.

**Do not install this manifest department-wide without a small IT-managed pilot and acceptance of that availability tradeoff.** The existing installed manifest is deliberately not replaced automatically. Publishing the app alone does not activate native send checks.

Outlook mobile, unsupported Outlook builds, offline behavior, other add-ins changing subjects and external mail clients are not covered by an unconditional guarantee. Microsoft documents client-specific offline policies if the business requires mandatory enforcement even while Outlook starts offline.

## 1. Entra app registration

Use the **same Entra registration already configured for TechDesk** (`GRAPH_CLIENT_ID` / `GRAPH_TENANT_ID`), not a Graph API token as an application login.

1. In Entra → App registrations → the TechDesk registration → **Expose an API**, configure:
   - Application ID URI: `api://<approved-production-host>/<application-client-id>`.
   - Delegated scope: `access_as_user`, enabled, admin consent required.
2. In the app manifest/token configuration set `api.requestedAccessTokenVersion` to **2**. The API validates the tenant-specific v2 issuer, this app's audience, signature, expiry and `access_as_user` scope. Graph-audience tokens are rejected.
3. Pre-authorize the Microsoft Office client applications for `access_as_user`, following Microsoft's current Office SSO registration guide. Include the Windows and web Office clients used by the pilot. Do not guess client IDs: use the current Microsoft guide linked below.
4. Grant the required admin consent **before** installing the send-check manifest. The background handler intentionally cannot open a consent/sign-in popup during Send.
5. Retain existing Entra user-assignment restrictions. Each agent must already have signed in to TechDesk so their immutable tenant/object identity binding exists. The send check never creates or email-matches an account.
6. Each agent must retain their delegated Microsoft connection. For the support mailbox, use the delegated shared-mailbox permission and Exchange access already required by the add-in; do not substitute app-only access.

No additional Graph write permission is needed: the check reads conversation metadata; Office.js changes only the draft subject. No message body or attachment is posted to the subject-check API.

## 2. Publish the application and obtain the manifest

Production needs the existing canonical HTTPS `PUBLIC_APP_ORIGIN` and Entra registration configuration.

The add-in production build generates:

`/outlook-addin/techdesk-outlook-send.xml`

on the approved production host. Download that file **after publishing this change**. If the canonical origin/application ID is not configured, the build explicitly skips generating the send-check manifest; do not install the old manifest expecting native send checks.

The generator keeps the existing add-in ID and uses send-check version `1.0.0.3`. It includes:
- `OnMessageSend` / `techdeskCheckSendSubject` with `SendMode="Block"`.
- The existing pinned task pane, shared-folder and no-email-selected capabilities.
- HTML and single-file JavaScript runtimes for web/new Outlook and classic Windows.
- `WebApplicationInfo` pointing to the same Entra application.

The public root URL `/.well-known/microsoft-officeaddins-allowed.json` must return JSON listing the **exact** production `/outlook-addin/send-check.js` URL. It must not redirect to a login page.

## 3. Microsoft 365 admin deployment

1. Validate the generated XML with Microsoft's Office add-in manifest validator.
   - The XML schema check must pass. Microsoft's **Marketplace acceptance** validator rejects `SendMode="Block"` because that mode is admin-deployment-only; that specific store rejection is expected for this manifest, not a reason to silently weaken the policy. Do not describe it as Marketplace-approved.
2. Microsoft 365 admin center → Settings → Integrated apps → update the existing TechDesk add-in (or upload the manifest for an isolated test deployment, avoiding duplicate assignments).
3. Assign only the IT/pilot agents first and accept the event-based activation/admin consent change.
4. Use Outlook on the web or supported Windows Outlook builds with Mailbox 1.13+; Microsoft's Smart Alerts baseline is 1.12, while TechDesk retains its existing 1.13 task-pane features.
5. Restart Outlook after the manifest update propagates. The old installed manifest does **not** acquire the new send event merely because its web assets changed.

## 4. Native Outlook acceptance checklist

Test both personal and Technical Support sending identities, with the task pane **closed** as well as pinned:

- Linked thread, no case tag → exactly the linked ID is added.
- Existing correct tag → no second copy.
- Plain, bracketed and padded duplicates → one stored ID.
- Conflicting typed tag → replaced using the verified linked conversation.
- Reply All and forward → preserve recipients, quoted content, attachments and signatures.
- Unlinked reply → subject unchanged.
- Two linked cases → send stopped with a case-link review message.
- Connection/consent failure → explicit check failure, never silently send unchecked.
- Backend unavailable → expected send-blocking behavior accepted by the manager.
- Customer response remains linked and the usual case email/Next Action By tracking still runs after the actual send is captured.
- Confirm no regression in pinned Home/case rendering and account login.

Automated tests exercise subject normalization, identity validation, mailbox authorization, ambiguous links, native-event callbacks, write failures and timeouts. They do **not** replace these Windows Outlook/tenant acceptance checks.

## Microsoft references

### If no case number appears

Publishing the web app makes the send-check files available, but does **not** update the manifest installed in Microsoft 365. IT must deploy the separate send-check XML and configure/admin-consent Office SSO. Then test a **new outgoing reply** with the task pane closed.

The rule does not rename old received or sent messages, or retroactively change their subjects in TechDesk's read-only email history. Those views preserve the subject of the actual message. A page refresh alone cannot activate the native Outlook send event.

- [Smart Alerts and send modes](https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/onmessagesend-onappointmentsend-events)
- [Event-based activation and admin deployment](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/event-based-activation)
- [SSO/runtime allowlist](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/use-sso-in-event-based-activation)
- [Register an Office add-in for SSO](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/register-sso-add-in-aad-v2)

## 5. Implementation update and database impact

The uploaded implementation document describes this existing optional send-check design. The current implementation has been hardened without changing either task-pane UI:

- Strict send verification now reads every conversation page, up to ten pages of 50 messages. It checks later pages even when the first page has a case link. A pagination loop, invalid continuation URL, exhausted bound, malformed message metadata, empty/unverifiable conversation, or failed Graph/database lookup blocks the send. A page from another Graph mailbox or host is never followed.
- A conversation must contain a verified non-draft message. Draft messages and pending-delivery snapshots are not accepted as sent/received case evidence.
- Personal and shared-mailbox conversation IDs remain mailbox-scoped. Server-fetched SMTP Message-ID, In-Reply-To and References provide the cross-mailbox relationship; subject text is never case-link evidence.
- Multiple distinct case IDs remain a hard failure. The strict event never offers a manual case override.
- After verification, the resolver reads the case record and uses its actual stored ID. It does not manufacture a padded ID.
- Send-only subject formatting preserves non-case text, Unicode, spacing and reply/forward prefixes, while replacing the first recognized case reference and removing subsequent duplicate/conflicting references. Only recognized case-reference text and adjacent duplicate separators are removed. An overlong result blocks rather than truncating the title.
- Before writing, the handler checks that the subject, sending mailbox, conversation and current compose item have not changed. It verifies the written subject before allowing Send. The handler completes once, and late network/SSO responses after its 12-second deadline cannot initiate a subject write.
- Verified unlinked conversations retain their subjects exactly. Clearly new mail without a conversation ID retains the existing local bypass, provided the runtime is available. A saved new draft with only unverifiable draft evidence can block: it is not treated as a verified unlinked conversation.
- The interactive compose helper keeps its existing explicit-choice behavior and subject formatter; strict send changes do not replace that flow.

**Schema changes required: none.** The implementation reuses existing case records, durable case-email attachment snapshots (mailbox, immutable/source message IDs, conversation IDs, SMTP IDs and delivery state), immutable Entra tenant/object user bindings, and stored delegated Microsoft connections. It does not create a new case-number field, rekey old cases, add columns or migrate records.

Existing link metadata must be present and correct. Older snapshots with missing metadata, ambiguous links, emails unavailable to Graph, or mail moved to an unsupported Online Archive may require review. Never resolve such uncertainty from a typed subject tag. The existing indexed email-link candidate lookup remains the storage seam; no new index DDL is applied by this change.

**No new Graph permissions are requested by this change.** Keep the delegated mail/shared-mail access already used by TechDesk. Office SSO's `access_as_user` API scope and Office preauthorization may still require IT setup in the existing Entra registration; this is distinct from Graph consent and browser sign-in.

## 6. Block-mode failure-impact assessment — approve before activation

| Failure / condition | Impact on an assigned pilot user | Recovery / limitation |
|---|---|---|
| TechDesk API, database, network or Graph unavailable | Reply/Reply All/Forward cannot be verified and is blocked, even if it may ultimately be unlinked | Restore the dependency or use the IT rollback procedure; there is no Send Anyway path |
| Office SSO not consented, unavailable, or user lacks a TechDesk identity binding | Send check cannot authenticate and blocks | IT fixes registration/consent; user first signs into TechDesk with the correct work account |
| Delegated Graph connection expired or shared mailbox access missing | Affected send is blocked | Reconnect Microsoft using existing controls; verify Exchange/shared permission |
| Multiple cases match or the linked case is missing | Send is blocked | Review durable case links; subject edits alone cannot fix the association |
| Large thread exceeds ten pages, metadata missing, or check exceeds 12 seconds | Send is blocked; no subject is silently truncated or guessed | Investigate metadata/performance; try again after correction |
| Runtime/CDN/hosting cannot load | Outlook Block policy can prevent sending before TechDesk code runs, including new/unrelated mail | Restore hosting/CDN access or roll back assignment/manifest |
| Offline startup or unsupported client | Enforcement/availability depends on client and tenant policy | Pilot exact builds and offline behavior. No unconditional all-client guarantee |
| Another add-in changes the subject after TechDesk completes | This handler cannot prove the final subject remains unchanged | Test co-installed add-ins; order is not assumed to be controllable |
| Timeout while an Office subject write is already in flight | Email remains blocked; the draft subject may already have changed | Recheck the draft and retry; no recipients/body/attachments are rewritten |

**Business tradeoff:** mandatory verification makes outgoing email dependent on TechDesk and Microsoft availability. The task pane does not need to be open, but the event runtime must load. App code cannot guarantee universal offline enforcement. The mailbox-wide `OnSendAddinsEnabled` policy discussed in Microsoft's current documentation is a separate IT decision that can affect other add-ins; do not enable it automatically.

Before activation record: pilot group, exact Outlook builds, named IT rollback owner, approved failure tolerance, support coverage, and manager approval of blocked unrelated mail. Native send-check execution is not proof that the actual message was delivered; existing post-send evidence capture and case tracking remain responsible for that.

## 7. Production pilot package and deployment sequence

The generated handoff files are in `generated-artifacts/outlook-send-check/`:

- `techdesk-outlook-send.production.xml` — version `1.0.0.3`, Block send event, existing add-in ID.
- `techdesk-outlook-taskpane.rollback.xml` — version `1.0.0.4`, same add-in ID/task-pane commands, no send event.
- Automated test and manifest-validation output, plus a copy of this guide.

Production origin was obtained from the deployment configuration:
`https://agent-command-center-michaelmillane.replit.app`

The manifest uses the existing configured Entra client ID. No client secret or bearer token is included.

1. Review/approve the failure-impact assessment and pilot scope. **Do not activate Block mode before approval.**
2. IT verifies the existing Entra registration, API scope, Office client preauthorization, tenant restrictions and each pilot agent's delegated connection. These checks require tenant access and have not been performed by an automated unit test.
3. Publish the application code through the normal approved release process. This implementation work does not itself publish anything. Publishing updates assets for any users who already have a send-event manifest; it does not assign the new event to ordinary task-pane users.
4. Verify the live HTTPS runtime HTML, JavaScript, icons, API authentication and root allowlist before installing the pilot manifest. Verify there are no hosting-login redirects; the subject API should reject unauthenticated requests.
5. Regenerate/validate the XML if the approved origin or Entra client ID differs from this package. Use the deployed runtime's same origin and registration.
6. Check the installed add-in version first. `1.0.0.3` must exceed it. If not, regenerate with a higher `--manifest-version=` and generate a still-higher no-event rollback version.
7. Apply the send-check manifest only to an explicitly approved pilot group. Because the add-in ID is shared, do not replace an organization-wide assignment and assume it is pilot-only. Use an isolated pilot assignment/test tenant and verify the admin center's actual update scope; avoid duplicate overlapping assignments.
8. Wait for Microsoft propagation and restart affected Outlook clients. Confirm the active manifest actually includes OnMessageSend.
9. Execute the checklist below. Only after documented acceptance should an organization-wide proposal be considered. Such a rollout needs separate explicit approval.

Reproducible generation commands, run from the project root with the existing registration available to the process:

```sh
node artifacts/outlook-addin/scripts/generate-manifest.mjs \
  https://agent-command-center-michaelmillane.replit.app \
  "$PWD/generated-artifacts/outlook-send-check/techdesk-outlook-send.production.xml" \
  --send-checks

node artifacts/outlook-addin/scripts/generate-manifest.mjs \
  https://agent-command-center-michaelmillane.replit.app \
  "$PWD/generated-artifacts/outlook-send-check/techdesk-outlook-taskpane.rollback.xml" \
  --manifest-version=1.0.0.4

pnpm --filter @workspace/outlook-addin exec office-addin-manifest validate \
  ../../generated-artifacts/outlook-send-check/techdesk-outlook-send.production.xml
```

The generator reads the existing client ID internally; never paste a client secret into an XML file or command. Generation preserves existing icon files and does not overwrite the ordinary checked-in production manifest. Send-check generation rejects Replit development/local hosts; development builds skip producing a deployable send-check XML.

## 8. Pilot acceptance record

Record **Pass / Fail / Not tested**, tester, Outlook build and evidence for every item. Run the email scenarios in **New Outlook and Classic Outlook**, personal and support mailboxes, with the task pane **closed and pinned**. Use controlled test recipients.

- [ ] Native Reply with no tag: exactly the actual stored case ID is inserted.
- [ ] Native Reply All: recipients and Cc/Bcc stay intact.
- [ ] Native Forward: original subject text, forwarded content, attachments and signature remain intact.
- [ ] Correct existing ID is not duplicated; repeated sends/checks are idempotent.
- [ ] Plain, bracketed, padded and conflicting numeric CASE references become one verified stored ID.
- [ ] Unicode, machine serials, spacing and RE/FW prefixes remain unchanged outside case references.
- [ ] Verified unlinked reply, even with a manually typed case tag, is unchanged.
- [ ] A truly new unsaved mail without conversation identity is unchanged when the handler runs.
- [ ] Personal/shared copies with different conversation IDs link through verified SMTP relationships.
- [ ] A second linked case on a later page blocks rather than selecting the first case.
- [ ] Draft-only, missing, malformed and too-large conversation checks fail closed.
- [ ] Missing case, auth failure, expired Graph connection, denied shared access and API outage block without sending.
- [ ] Long subjects are not truncated; user receives a failure and can shorten the draft.
- [ ] A sender/subject/item change during checking blocks; late timeout responses do not initiate a write.
- [ ] Offline launch, intermittent connectivity, WebView/CDN restrictions and other installed add-ins have documented outcomes.
- [ ] Existing Home/no-selection/unlinked/linked-case screens, pinning, account login, KB, Resolve and case creation remain unchanged.
- [ ] The actual sent message is subsequently captured by existing tracking and normal case/Next Action By logic runs. No draft becomes accepted evidence before delivery.
- [ ] Rollback drill removes native Send interception while keeping the task pane usable.
- [ ] Manager and IT sign off on the blocked-mail impact before any scope expansion.

## 9. Rollback procedure

1. Stop pilot expansion. Keep unsent drafts; do not ask users to delete/recreate messages.
2. The named Microsoft 365 administrator removes the pilot send-event assignment or updates that pilot deployment to `techdesk-outlook-taskpane.rollback.xml`. Keep ordinary task-pane access assigned as appropriate.
3. The provided rollback manifest has the same add-in ID, a **higher version** than the pilot, and no `OnMessageSend`, LaunchEvent runtime or Office-SSO requirement. If any version at or above `1.0.0.4` has already been deployed, generate a higher no-event manifest before updating.
4. Allow Microsoft assignment/cache propagation; restart Outlook and reopen a draft. Confirm the ordinary task pane still opens and Send no longer invokes the native check. This change is not instantaneous; IT owns communication and verification.
5. No database restore, record deletion, Graph-consent revocation or case-link migration is needed. Any case tag already written to a saved draft remains; rollback does not undo message edits automatically.
6. Do **not** implement rollback by returning `allowEvent: true` on server failures. That silently bypasses a mandatory control while leaving it apparently enabled. Removing the event assignment is the explicit, auditable boundary.
7. Re-enabling the pilot later requires another higher version, renewed approval and the acceptance checks.

Only IT can make the Microsoft 365 assignment/manifest change. No organization-wide installation, tenant policy change, consent change or publishing was performed as part of this implementation.

## 10. Automated verification results — 17 November 2026

| Check | Result |
|---|---|
| Targeted API tests: send resolver, send-only subject formatting, signed Office identity, API route, existing compose assistance | 65 passed across 5 files; the corrected metadata-fixture tests were rechecked in the 24-test resolver file |
| Full Outlook add-in test suite | 138 passed across 22 files |
| Manifest-generation regression after the development-host guard | 1 passed; included in the suite count, not an additional unique test |
| API TypeScript check | Passed |
| Outlook add-in TypeScript check | Passed |
| API build / development startup | Passed; development API serving |
| Outlook add-in production build | Passed; existing tooltip source-map warning remains non-fatal |
| Pilot manifest Microsoft validator | XML schema passed. Overall Marketplace validation exits 1 solely because `Block SendMode is not allowed`; this is an admin-deployment-only package, not Marketplace-approved |
| No-event rollback manifest Microsoft validator | Passed overall, including XML schema |
| Development API without an Office SSO bearer | Correctly returned HTTP 401; a browser/session-only request cannot run the send check |
| Development runtime allowlist | HTTP 200, matched that environment's configured runtime origin |
| Browser preview | Existing sign-in screen rendered; no task-pane UI changes were made |

Coverage includes Reply/Reply All/Forward callbacks, subject-only mutation, duplicate/conflicting tags, stored legacy IDs, Unicode and spacing, missing metadata, pagination ambiguity and bounds, invalid pagination destinations, ignored drafts, authorization failures, timeouts, late responses, sender/context changes, write failures and readback verification. Manifest tests compare the read/compose command surfaces with the ordinary manifest and verify a higher-version rollback has no send event.

These are automated development checks, not live Microsoft tenant or native Windows acceptance results. No live emails were sent for this verification. IT must still validate Office SSO, delegated Graph access, exact Outlook builds, shared-mailbox behavior, the production runtime/allowlist, failure impact and the rollback drill before enabling the pilot. No production database migration was executed.
