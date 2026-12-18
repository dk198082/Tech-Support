# TechDesk Outlook add-in pilot — build and IT handoff

## Status and scope

The pilot implementation is in this project as a **separate Outlook frontend**, sharing TechDesk's existing API, Entra authentication, CRM integration, case database, AI services and email reconciliation.

- Frontend: `artifacts/outlook-addin`
- Existing form/dialog host: `artifacts/support-cockpit/src/components/CompanionHost.tsx`
- Backend: the existing `artifacts/api-server`, with `/api/outlook/*` adapters
- Host-neutral quick-update controls: `lib/case-companion-ui`
- Authoritative scope: `documents/plan-338-outlook-addin-pilot.md`

This is an implemented pilot, **not a claim that Microsoft tenant deployment or native Outlook acceptance testing has occurred**. Those require an approved hosting configuration, administrator installation and actual pilot clients.

The existing TechDesk web application remains intact. No mailbox UI retirement, historical deletion, database replacement, or archive migration has been performed.

## What the pilot does

1. Opens a TechDesk task pane beside a received/sent Outlook email.
2. Resolves the selected message through Graph on the server, using the signed-in agent's delegated personal connection or the server-configured Technical Support mailbox.
3. Shows the linked case, account/contact/machine context, summary, approved next step, responsibility and due date.
4. Analyzes an unlinked email without creating records, then opens the **actual existing New Case form** for account/contact/asset lookup, serial-number precedence, reviewed prefills and optional new records.
5. Creates only after the agent submits the reviewed form, using canonical transactional case creation and a durable source key. Admission errors report the created case so retry can resume rather than create another.
6. Provides explicit, confirmed linking to an existing case.
7. Saves responsibility, due date and an optional note through the existing case store. Stale edits receive a conflict instead of silently overwriting changed responsibility/due dates. Closed cases are read-only.
8. Generates an editable AI reply proposal using case context and Suggested Resolution research. The agent explicitly inserts it into native Outlook. The add-in has **no send button or new ordinary-email send endpoint**.
9. Opens Knowledge Base and Resolve as native Office dialogs, keeping the parent task pane loaded.
10. Opens the corresponding full TechDesk case for detailed work.

### Knowledge Base dialog

Uses the existing SharePoint search/document component, including authorized document opening and solution text. Article pinning is not required and is hidden in this host. Using a solution requests reviewed text insertion through the parent Outlook pane, rather than attempting mailbox APIs from a dialog.

### Resolve dialog

Uses the actual existing resolution form, persisted/revision-guarded AI drafts, validation and reviewed customer-email preview.

- Save to Knowledge Base and Send Resolution Email retain their existing ON defaults.
- Confirmed resolution closes immediately.
- No Response becomes Pending Resolution and retains the existing seven-inactive-day closure service.
- Resolution notices use the existing server-built preview, shared support mailbox and durable send-once path; this is the deliberate exception to ordinary replies being sent in native Outlook.
- Unconfirmed email delivery is surfaced and never automatically retried.
- Knowledge Base publication failure after resolution is reported without inviting another resolution/send attempt.
- KB research during resolution is inline in the **same dialog**, never a nested Office dialog.
- Cancel does not resolve, publish an article or send a notice. The existing form may save a resolution **draft**, as it does in the full app.

Direct native-Outlook attachment insertion from the KB is not included: agents can open authorized documents and use Outlook's own attachment controls. The add-in does not place private file URLs or document bytes into dialog messages.

## Communication tracking

No second mailbox synchronization service was added. Linking/creation admits a server-fetched message snapshot and attachment metadata through the same durable evidence path used by TechDesk.

- Conversation IDs are mailbox-bound.
- SMTP Message-ID and reply/reference headers support cross-mailbox correlation.
- Graph reads request immutable message IDs.
- Ambiguous matches are not silently admitted.
- Unsent drafts cannot create/link accepted case evidence.
- Existing reconciliation continues when the task pane is closed.
- Existing accepted external-send handling assigns Customer with a due date 48 hours after the actual send.
- A qualifying reply from the case contact returns responsibility to the case owner.
- Folder moves within the same primary mailbox are not equivalent to moving into an Exchange Online Archive. Archive/PST access is not implemented or promised by this pilot.

The shared quick-update control saves a canonical customer marker, not a contact's free-text name, so the existing customer-reply hand-back rule continues to recognize it. Legacy assignments may be retained, but new employee selections use the approved nine-person list.

## Authentication and authority

- Entra remains the only login provider. No new identity authority or case database is introduced.
- The task pane cannot assume third-party cookies work in Outlook.
- A same-origin Office sign-in dialog shows the current TechDesk identity and requires explicit approval.
- A short-lived, PKCE-bound request is exchanged once for an opaque TechDesk session bearer. It is retained only in task-pane memory, not local/session storage.
- Session tokens, Graph tokens and OAuth credentials never appear in URLs, manifests or parent/dialog messages.
- Handshake state uses expiring records in the existing session store; there is no new schema or destructive migration.
- Personal mailbox identity comes from the agent's server-held delegated connection, not a browser-supplied email address.
- Shared mailbox identity is server-configured. The client cannot request an arbitrary mailbox.
- Dialog messaging checks exact origin, a per-dialog binding and the bound case.
- Only one Office dialog is open at once. Outlook selection changes do not retarget an existing dialog.
- Reply insertion rechecks the selected message and refuses to put an old case's draft into another message. Insertion is additive and asks for confirmation.
- Agents must already have the appropriate authorized TechDesk/Microsoft access. The add-in does not grant new Microsoft permissions.
- Reading Outlook-selected shared support messages requires a connected Microsoft account with delegated `Mail.Read.Shared` consent and permission on the selected shared-mailbox item. Existing connections may need to reconnect to consent to this scope. The server never falls back to its application token for these reads; denied access blocks analysis, case creation and linking. Support sending and background shared-mail processing remain on their existing application-token paths.

## Hosting prerequisite — do not skip

Deployment metadata inspected during this build reports:

- Published origin: `https://agent-command-center-michaelmillane.replit.app`
- Current Replit deployment visibility: **private**

The production manifest targets that verified origin, but the newly built add-in assets are not live until the project is republished.

**A private Replit access gate may prevent Outlook from loading the task pane, JavaScript, icons, dialogs or API calls.** Replit external-access tokens are not a suitable browser/add-in workaround: secondary asset requests do not automatically carry them, and a shared bearer must not be embedded in the manifest.

IT must approve the hosting/access design before installation:

1. An approved, browser-accessible HTTPS origin that serves the panel, its dialogs and authenticated API; or
2. An IT-managed access/front-door arrangement that demonstrably supports Outlook webviews and all required same-origin requests.

If making this project's network endpoint publicly reachable is considered, explicitly review the loss of Replit's outer gate first, enforce the intended Entra pilot-user/group restrictions and verify every protected API route. Public reachability is **not** permission to expose case data. No visibility change was made by the build.

Keep the panel, initial Office dialog page and API on the same approved origin for this implementation. Update the existing canonical Entra origin/callback configuration through the approved configuration process if the host changes; do not trust arbitrary forwarded hosts. The existing callback path is `/api/auth/entra/callback`.

## Manifest files and commands

Files:

- `artifacts/outlook-addin/manifest/techdesk-outlook.production.xml`
- `artifacts/outlook-addin/manifest/techdesk-outlook.dev.xml`
- Generator: `artifacts/outlook-addin/scripts/generate-manifest.mjs`
- Raster icons: `artifacts/outlook-addin/public/icons/`

The development manifest is for temporary testing only and depends on the development workspace being awake and accessible. Never use it for an organization-wide rollout.

To generate a manifest for an explicitly approved HTTPS origin:

```sh
cd artifacts/outlook-addin
node scripts/generate-manifest.mjs https://approved-host.example manifest/techdesk-outlook.production.xml
pnpm run manifest:validate
```

The generator rejects credentials, URL paths and query strings. The manifest contains no application secrets and uses a stable add-in ID. It declares message-read and compose commands, pinning and shared-folder support in the applicable version override.

`ReadWriteMailbox` is the Office add-in manifest permission for the requested native mailbox functionality. It is separate from Graph/Entra permission consent and must be reviewed by IT. The manifest deliberately does not register an ItemSend/event-based auto-send handler.

The Microsoft manifest validator has passed for the generated production XML. This validates manifest structure and declared capabilities; it **does not prove that private hosting is accessible, assets are published, runtime APIs are supported, Graph access works, or native client tests have passed**.

## IT installation checklist

1. Confirm the actual pilot agents, tenant, Outlook clients/build numbers and shared-mailbox access pattern.
2. Approve and test the hosting/access arrangement above.
3. Review Entra app assignment, the existing application/delegated Graph permissions and consent. Verify the shared mailbox and each pilot agent's personal Microsoft connection. Reconnect through TechDesk if the existing scopes/consent are stale.
4. Publish the project through the normal publishing process. Confirm the task-pane URL, icons, commands page and initial dialog pages load under the approved access policy.
5. Regenerate/validate the manifest if the approved origin differs.
6. Use the tenant's approved custom Outlook add-in deployment process, targeting **only the pilot users/group** first. Administrator permissions or sideload availability depend on tenant policy.
7. Open a received/sent message, launch TechDesk and connect the intended Entra identity.
8. Test both personal and Technical Support mailboxes, including the actual shared-folder/shared-mailbox arrangement.
9. Complete the matrix below before broader rollout.

No Microsoft tenant configuration, organization-wide installation, production visibility change or publish was performed by the build.

## Required live-client matrix

Record actual versions/builds and results; every row below starts **not yet verified**.

| Client/configuration | Identity + task pane | Create/link | Update + conflict | AI insert/signature | KB/Resolve dialogs | Incoming/outgoing while pane closed |
|---|---|---|---|---|---|---|
| Classic Outlook for Windows, actual pilot build | Pending | Pending | Pending | Pending | Pending | Pending |
| New Outlook for Windows, actual pilot build | Pending | Pending | Pending | Pending | Pending | Pending |
| Outlook on the web, approved browser | Pending | Pending | Pending | Pending | Pending | Pending |
| Technical Support shared mailbox, actual access pattern | Pending | Pending | Pending | Pending | Pending | Pending |

Runtime checks require secure Office dialog support, including Dialog Origin 1.1, and report an unsupported-client error rather than weakening origin checks. Not every perpetual/older Outlook client that accepts the XML necessarily passes those runtime checks.

Mobile and untested Mac configurations are not pilot acceptance claims. Select a received/sent source email for case creation/linking; unsent compose drafts are deliberately not accepted case evidence. Using AI from a source email opens a native reply; some detached/unsaved composer scenarios require returning to that source email.

### Acceptance scenarios

- Create from an unlinked customer email; verify no case exists until reviewed submission.
- Use account/contact/asset lookups, new-contact prefill and a serial belonging to another account. Confirm asset-account priority and reviewed cross-account behavior.
- Cancel creation; confirm no case/contact/asset was created.
- Submit twice/concurrently or retry a failed admission; confirm source-key deduplication and no duplicate contact/asset.
- Link an existing case explicitly; verify another authorized agent can read admitted history.
- Update responsibility/due/note; inspect the same case in the full app. Force a concurrent edit and verify the panel preserves unsaved values on conflict.
- Switch Outlook emails with an unsaved draft; verify the old draft cannot be inserted into the new email.
- Generate/edit/insert an AI reply, then inspect recipients, signature, existing content, subject and quoted conversation before sending manually.
- Search/open a KB document; use solution text; change selection while the KB dialog is open and verify stale insertion is refused.
- Resolve Confirmed and No Response on designated test cases; check defaults, exact notice preview, cancellation, publication and delivery-warning handling.
- With the pane closed, send to an external test customer from native Outlook; verify accepted evidence, Customer and actual-send +48-hour due date. Receive a qualifying contact reply and verify owner hand-back.
- Move a message to another primary-mailbox folder and confirm tracking survives; test Exchange Online Archive separately without assuming Graph/PST equivalence.
- Verify disconnect, session expiry and a different Microsoft identity cannot reuse cached case data.

## Local verification and remaining gates

The live browser pilot at `/outlook-addin/` uses the existing TechDesk sign-in, API and real records. It replaces the default sample-data screen. Its KB, Resolve and manual New Case windows use a browser host; none of these browser surfaces load the Microsoft Office SDK. Office.js redirects non-Office embedded frames to `about:blank`, so loading it here would break Replit's Preview even when a top-level page works.

The generated Outlook manifest uses `/outlook-addin/?host=outlook` to opt into native Office startup. Preserve this query parameter when installing the manifest. It is a runtime selector, **not authentication**; existing TechDesk and Microsoft authorization still protect real operations. Browser acceptance must include a nested-iframe check and must not be confused with live Outlook-client certification. Selected-email linking and native draft insertion still require Outlook. See `documents/outlook-live-pilot-quick-start.md` for browser operation.

- Both frontend production builds and the API/cockpit/add-in TypeScript checks passed.
- 70 focused API/reconciliation/intake tests, 10 shared responsibility-control tests and 6 Office-host boundary tests passed.
- Microsoft's manifest validator accepted the generated production XML.
- HTTP checks confirmed the task pane and icons serve successfully and the new configuration endpoint rejects unauthenticated requests.
- The standalone browser landing was checked at desktop and narrow phone widths.
- The browser test environment could not safely intercept Office.js and protected API mutations, so **authenticated interactive form/dialog journeys were not browser-verified**. Native Outlook authentication, shared-mailbox behavior, signatures, dialog messaging and actual email delivery remain live-tenant acceptance gates, not passed tests.
- Runtime logs report some existing personal Microsoft connections requiring reconnection. Restore the designated pilot connections before evaluating closed-pane tracking.

## Pilot timing

The 10–15-second routine-update goal is a target, not a measured result.

For each pilot agent/client, record at least five normal updates after sign-in/cache warm-up:

| Client/build | Open linked case (seconds) | Change responsibility/due/note + save (seconds) | Success/conflict | Extra web-app visits needed | Agent feedback |
|---|---:|---:|---|---:|---|
| Fill during pilot | | | | | |

Separate sign-in, first-load CRM fetching and normal update timing. Report median and slowest successful update, not only the fastest.

## Post-pilot web-app simplification inventory

This is a cutover specification, **not authorization to remove these features now**.

| Capability | Pilot location | Proposed post-pilot web app treatment |
|---|---|---|
| Inbox browsing, folders, moving/archive, read/unread | Native Outlook | Retire duplicated mailbox work surfaces after acceptance |
| Ordinary reply/reply-all/forward, signatures, attachments, sending | Native Outlook | Retire duplicated ordinary mail composers/actions |
| Create case from an email | Outlook panel → existing reviewed form dialog | Retire duplicate inbox intake buttons; keep canonical backend |
| Attach/link selected email to existing case | Outlook panel | Retire duplicate mailbox attachment actions after verification |
| Routine responsibility/due/note update | Shared companion controls | Simplify detailed app controls; retain authorized deeper edits |
| Case communication evidence/history | Shared backend; detail app for investigation | Retain read-only evidence/history and troubleshooting, not a mailbox replica |
| Customer/account/contact/asset details | Shared canonical lookup/data | Retain detailed records and administration |
| KB research and resolution | Outlook dialogs + shared backend | Retain detailed access as needed; one rule set, no divergent implementations |
| Case queues, metrics, manager reporting, configuration/audit | TechDesk web app | Retain |
| Historical case/email evidence and existing records | Existing durable stores | Retain; no deletion or database pruning |

Only retire overlapping web surfaces after native workflows, identity, shared-mailbox reconciliation and management access pass the pilot and the product owner approves cutover.

## Reference documentation

- Feature ownership and reversible cutover review: [Outlook and TechDesk](outlook-techdesk-feature-ownership.md) — recommendations only; no feature retirement authorized.
- Microsoft Office dialogs: https://learn.microsoft.com/en-us/office/dev/add-ins/develop/dialog-api-in-office-add-ins
- Outlook shared folders/mailboxes: https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/delegate-access
- Shared-folder manifest element: https://learn.microsoft.com/en-us/javascript/api/manifest/supportssharedfolders
- Replit private deployments: https://docs.replit.com/features/publishing/private-deployments
- Replit external access tokens: https://docs.replit.com/features/deployment-customization/external-access-tokens
