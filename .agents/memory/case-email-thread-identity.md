---
name: Case email thread identity
description: Identity and delivery boundaries for keeping case emails linked across agents and mailboxes.
---

Valid customer replies should remain associated with a case even when the subject changes. A single case reference is a useful fallback, not the primary threading mechanism.

**Why:** Treating replies as new emails and matching only an already-admitted mailbox message ID caused customer responses to lose their inbox case badge and shared thread association.

**How to apply:** Preserve native Microsoft reply relationships whenever the original message is accessible in the sending mailbox. Conversation identifiers must be compared within the same mailbox; use SMTP message and reply-reference identities for copies across mailboxes. Never read another agent's personal mailbox to resolve a reply. Conflicting case evidence requires manual selection rather than an arbitrary match.

Current native Outlook scope: retain independent Create Case and case tools. The manager approved building two reply entry points: Reply in Outlook from an existing linked case, and opening TechDesk within a native reply draft to a linked email. Automatically add a missing number only in a verified active compose context; retain manual Apply Case Number for fallback. Never rewrite received email, intercept Send or require additional IT/admin setup. The separate TechDesk application's own email-generation workflows are outside this change.

**Why:** IT chose case-tools-only operation after send-enforcement failures disrupted ordinary email. The manager says around 50% of cases are created by someone other than the person replying, so Create Case & Reply must not be the primary or required workflow.

**How to apply:** Support existing cases and different responding agents subject to mailbox authorization. Review conflicting references explicitly rather than silently replacing them; never promise automatic compose activation across Outlook clients without native evidence. Keep the emergency send-handler bypass and distinguish hosted-code changes from IT retiring an already-installed send-event manifest.

Historical requirement: the manager requested the linked case number **exactly once** in outgoing subjects, including native Outlook replies, not just TechDesk-generated replies. If missing, add it; replace duplicate/conflicting subject references only after the actual case link has been verified. Unlinked conversations stay unchanged.

**Why:** The user explicitly chose enforcement on every Outlook reply, where the ordinary TechDesk send path does not run.

**How to apply:** Keep incoming conflict detection strict; never use outgoing subject cleanup as an inbound case-matching shortcut. Native enforcement requires IT to deploy the send-event manifest and configure Office SSO. Strict enforcement has a send-availability tradeoff that must be accepted before rollout.

For the lower-administration pilot, the user chose native Outlook Reply/Reply All plus compose-panel subject assistance, with an Apply Case Number fallback. This is an alternative to strict send enforcement, not permission to claim every outgoing email is covered.

**Why:** The user explicitly requested the “even simpler option” to avoid additional tenant-level send-check setup and keep composing/sending in Outlook.

**How to apply:** Apply automatically only from the active, authenticated compose context and verified reply identity. Explicit case choice is allowed when identity is unavailable, but must not admit drafts or change case state. Clearly explain that a closed compose panel, or later manual subject edits, bypass this assistance; leave the optional strict send hook separate.

The IT lead subsequently requested the strict native send-check implementation as a separate controlled-pilot deliverable, not automatic replacement of the installed task-pane pilot. Enabling Block mode requires a failure-impact assessment and rollback procedure; organization-wide activation requires explicit approval.

**Why:** Strict verification can prevent unrelated email from sending during authentication, Graph or TechDesk outages. Implementation approval is not approval to impose that availability tradeoff on all agents.

**How to apply:** Preserve the existing task pane and interactive helper. Deliver an opt-in manifest and IT acceptance instructions; do not change tenant assignment, consent, offline policy or publish automatically.

Re-enabling strict native send enforcement now requires renewed manager approval after a controlled native-client acceptance test. Preserve task-pane-only operation as the recovery path.

**Why:** On 2026-11-17 the manager approved pausing enforcement for affected users after background verification timeouts blocked apparently unrelated personal email even with the panel closed. Previous implementation approval must not be treated as continuing activation approval.

**How to apply:** Treat IT confirmation of the installed manifest/assignment as the authority for live enforcement state. Approval of a pause is not proof IT applied it. Do not silently bypass checks in the runtime or automatically reinstall the send-event manifest.

IT subsequently explicitly approved a hosted emergency bypass because manifest removal/update had not restored normal Outlook sending. That pause deliberately allows sends without verification; it is not a fail-open implementation of strict enforcement.

**Why:** Disabling only the manifest can leave cached strict runtimes blocking ordinary mail during deployment propagation.

**How to apply:** Preserve the old runtime URL and action as an immediate completion handler while retiring send enforcement. Publishing and actual native-client delivery tests are required before claiming recovery. Do not restore strict behavior or activate new send manifests without renewed approval; a runtime that cannot load remains subject to Outlook's installed Block policy.

For compose assistance, verified original SMTP reply identity takes precedence over a draft's conversation ID. Distinct received/sent copies must not become false conflicts; genuine multiple-case evidence requires explicit choice among the verified candidates.

**Why:** An original and its composing reply need not retain the same conversation ID, particularly when a subject changes. Applying the strict send check's ambiguity rejection directly to an interactive helper also prevents its manual fallback from ever resolving a real multiple-case thread.

**How to apply:** Keep native draft/From/subject staleness guards at the write boundary. Verify original-message metadata within the authorized mailbox, aggregate/deduplicate its case evidence, and permit explicit choice only within existing candidates when candidates exist. Do not relax the separate strict send hook.

The pinned add-in must follow the currently highlighted Outlook email throughout inbox navigation. An unlinked email shows Create Case, Link to Case and Open Home Page rather than the previous email's case. Protect unsaved edits before switching.

**Why:** The manager explicitly expects the unlinked-email screen on every relevant selection, not only on initial add-in launch.

**How to apply:** Keep email selection and case context bound together; asynchronous reads and cached views must not restore a case from an older selection.

In the Outlook workspace, Home and return actions from menu pages must default to the currently selected email's linked case, not the general desktop Home dashboard. Customer Lookup and Metrics remain accessible as temporary views.

**Why:** The manager clarified that retaining embedded formatting alone was insufficient: the selected email's case is the expected default destination.

**How to apply:** Resolve the return destination from the latest Outlook selection, not the last case manually browsed. With no linked case, do not reopen a stale case. Keep standalone desktop navigation unchanged.

Prepared Outlook drafts are not accepted correspondence. Capture their identities durably before dispatch, but publish case evidence only after accepted delivery or verified recovery of the actual sent/received message.

**Why:** Delivery can succeed while the subsequent history write fails, and an immutable draft ID can refer to Sent Items after dispatch. Deleting that ID after an uncertain send can erase the sent copy.

**How to apply:** Exclude drafts from automatic evidence admission, retain sent identity for recovery, and never automatically retry or delete a message after an ambiguous dispatch result. Metadata recovery failures must not convert an accepted send into a retryable error.
