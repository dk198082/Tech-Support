---
name: Background case replies
description: Privacy, evidence admission, and closure safety when no agent has an inbox open.
---

Known case replies must be admitted while agents are offline, independently of triage review. Scan mailbox metadata through the configured support mailbox or the personal mailbox owner's delegated connection; fetch full content only after a proven case match. Reading a reply elsewhere in Outlook must not prevent admission.

**Why:** Browser-driven refresh missed customer responses when nobody opened the inbox, leaving customer-wait responsibility and No Response closure timers stale. Automatic evidence admission is not permission to accept an intake item or create a case.

**How to apply:** Keep server reconciliation separate from intake decisions, preserve SMTP/native reply identity and full evidence, and commit the receipt with its customer handoff and inactivity-clock update atomically. Retries and copies across mailboxes must not extend the timer repeatedly.

Defer No Response closure if the background scan is incomplete or mailbox access is uncertain. Mailbox requirements must survive token deletion and include open-case evidence predating scheduler installation. Bootstrap history without an arbitrary lookback cutoff.

**Why:** A scan failure cannot be interpreted as proof that the customer has not responded, especially after server downtime.

**How to apply:** Retain scan progress on failure and never use app-only credentials as a substitute for unavailable delegated personal access. Require coverage through the current closure decision timestamp, and evaluate inactivity against that same timestamp, not a recent-success TTL. Finishing a resumed historical window alone cannot authorize closure. A future case-specific closure gate must account for cross-mailbox SMTP references, not just the mailbox where the parent was archived.

Keep admission bounded even when conservative closure gating cannot cover every mailbox in one pass.

**Why:** Closing from another mailbox's previous-pass success can miss a reply between passes. Increasing the scan budget without a bound risks monopolizing server resources.

**How to apply:** Continue fair background admission but defer the closure batch when the mailbox set exceeds a pass's coverage. Improve this with a separately justified case-specific gate rather than weakening freshness or owner checks.

Microsoft continuation URLs may change percent-encoding without changing mailbox identity.

**Why:** Live Graph paging returned a literal `@` where the initial server URL used `%40`; comparing raw path strings incorrectly rejected valid pagination.

**How to apply:** Validate the exact Graph origin and decoded path segments, retaining segment boundaries so an encoded slash cannot escape to another mailbox.

Agents must be able to organize case correspondence into ordinary mailbox folders without losing tracking. Do not equate the ordinary Archive folder with a separate Online Archive mailbox or local PST.

**Why:** The team explicitly relies on moving and archiving emails in Outlook. Inbox/Sent Items-only discovery cannot reliably cover this workflow, and received-time-only scanning can miss later draft-to-sent transitions.

**How to apply:** Use mailbox-wide discovery and modification-aware catch-up, with deduplication so moving or rereading old mail does not count as a new customer response. Keep separate archive-store integration explicit. Malformed read responses must fail without advancing coverage; bounded read retries must never be reused for sending or other writes.
