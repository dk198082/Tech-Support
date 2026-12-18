---
name: Microsoft 365 authority boundary
description: Target ownership and integration rules for Microsoft 365 communications inside the TechDesk single-workspace experience.
---

Microsoft 365 remains authoritative for email, Teams, SharePoint content, transport, retention, compliance, and communication audit. TechDesk owns support workflow, case associations, command state, and deliberately admitted evidence snapshots, accessed through native-host companions and the web management workspace.

The user reports that experienced support staff rely heavily on rich Outlook functionality and hold difficult-to-replace knowledge. Existing basic piloting already found the replacement Outlook experience insufficient. The user approved planning an Outlook-first add-in pilot with background case updates and a 10–15-second routine update target. They subsequently clarified that duplicate web email capabilities should be removed after transition, not retained as a permanent alternative.

**Why:** The user clarified that previous piloting, not a hypothetical concern, prompted the architectural shift. Adoption and preserving experts' existing productivity matter more than recreating Outlook parity.

**How to apply:** Validate Outlook integration and workflow efficiency, not another replacement-inbox design. Preserve existing email features through evaluation. Treat 10–15 seconds as a usability target for routine updates, not a measured result or a guarantee for complex case work.

The user also requested a companion native Teams pilot sharing Outlook's editable case-update controls and the existing TechDesk backend.

The Outlook companion must include Knowledge Base and Resolve Case pop-out work surfaces while retaining the case context in the task pane.

**Why:** The user wants detailed KB and resolution work without replacing the case information beside the Outlook email.

**How to apply:** Reuse TechDesk's forms and backend rules in case-bound Office dialogs, preserve unsaved work when changing actions, and refresh the correct case after a confirmed save. Respect one dialog per host and verify actual client behavior rather than promising that all windows remain unobstructed.

The user approved a separate Outlook-panel frontend within the existing Tech Support project, retaining the shared backend/database and full web app. Duplicate communication UI is to be removed for the pilot, not held until a post-pilot product decision.

**Why:** A compact panel simplifies routine work without making detailed case information, management tools or durable history redundant.

**How to apply:** Keep an Open full case path and one backend authority. Outlook owns replies/composition/mailbox actions, and its panel owns creating cases from email and attaching/linking emails to existing cases. Remove TechDesk Inboxes, embedded Teams, ordinary mail controls and all TechDesk Quick Steps from standalone and embedded UI for the pilot. Preserve readable case evidence, AI assistance/native draft handoff, management tools, backend tracking and case operations. Do not infer approval for database reduction, record/draft/preference deletion or removal of non-email intake. Keep reversible rollout and concrete safety checks, but do not require a second product decision on these removals.

**Why:** The user explicitly wants capabilities in one place rather than too many places, and clarified on November 9, 2026 that leaving duplicates during the pilot would confuse agents. Verification, draft preservation and reversible rollout still protect agents during transition.

**Why:** Agents should update the same case from their current work surface without inconsistent rules or duplicate data entry.

**How to apply:** Use shared host-neutral case controls with thin Outlook/Teams adapters and one server-side authority. Teams message capture requires an explicit review before admitting selected information into the more broadly visible case record; do not treat access to a chat as permission to copy all of it.

**Why:** A generic two-way synchronization engine would duplicate Microsoft lifecycle and compliance responsibilities while creating ambiguous merge, retention, authorization, and recovery behavior.

**How to apply:** Classify each cross-system feature as a live read, command, durable link, bounded snapshot, or TechDesk workflow. Use webhooks as invalidation hints and resource-specific recovery for completeness. Never let session identity select an app-only mailbox. Case/shared sends use a server-approved mailbox; explicitly personal sends use verified delegated Microsoft identity. Only a committed evidence snapshot is immutable.

Mailbox search stays a live Microsoft 365 read within the selected mailbox, folder, and date range, not a browser-only filter or a replicated mailbox index.

**Why:** Microsoft Graph message search searches sender, subject, and body but returns at most 1,000 matches. It cannot combine native message search with the ordinary filter/order parameters; received-date constraints belong in the search expression. These are provider constraints, not an application-wide pagination limit.

**How to apply:** Make the search scope and limit visible, retain the normal paginated folder view when search is cleared, and bind opaque continuation tokens to the search terms as well as mailbox identity and folder/date scope. Preserve verified delegated access for personal mail. See Microsoft's search contract: https://learn.microsoft.com/en-us/graph/search-query-parameter .

An Outlook pilot needs an approved, browser-accessible hosting boundary as well as TechDesk's Entra login. Do not assume a private publishing gate or an external-access token can be carried through an Office task pane's secondary asset and API requests.

**Why:** The native host must load scripts, icons and same-origin dialog pages before application sign-in can function. A platform access gate can block those requests independently of otherwise-correct Entra or Graph authentication.

**How to apply:** Re-check current deployment visibility before tenant rollout. Obtain explicit IT approval before weakening an outer access gate; retain app-level identity restrictions. Never embed a shared platform bearer in the manifest or URL as a workaround. Keep the panel, initial dialog and API on the approved canonical origin for this pilot.

The add-in-style browser entry point should now be a live pilot using the same TechDesk backend and actual records as the existing UI, not a mandatory separate demo mode or dataset.

**Why:** The user states TechDesk is still in early pilot, accepts use of the shared records, and wants meaningful evaluation of the add-in interface as the primary agent work surface. Real case work is more useful for this evaluation than a synthetic preview.

**How to apply:** Reuse the current environment, identity, API and canonical writes; do not require a second database, copied records or a mock-only workflow before activation. Keep normal authorization and explicit save/send approvals. Isolate browser startup from Office APIs, not from shared case data; native message access and reply insertion still require Outlook, and browser validation is not native client certification. Any retained illustrative demo must remain clearly separate from real operations.