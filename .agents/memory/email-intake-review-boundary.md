---
name: Email intake review boundary
description: Human review and persistence rules for creating cases from shared or personal mailbox triage.
---

Mailbox-originated case creation must be a two-step flow: analyze the email without persistence, then open a pre-populated New Case form. Only submission of the reviewed form may create the case and finalize triage. Any visible shared or personal mailbox email can enter this flow regardless of Outlook read state or whether it has a pending triage record.

**Why:** Automated CRM matching and AI generation are suggestions. Agents must be able to correct them before a case exists, and canceling review must leave the triage item pending.

**How to apply:** Keep shared and personal mailbox ownership, source-message idempotency, attachment archival, read-state handling, and triage finalization in the reviewed commit path. Analysis must not insert a case, mark the source processed, or accept/claim the triage item. Disable Create Case only for an existing durable case association (apart from temporary in-flight locking); do not require unread state or a triage ID.

When analysis finds no existing CRM contact, it should suggest a new contact from the originating sender and signature, prefill first name, last name, email, and phone, and open New Contact in the review form.

**Why:** Unmatched external senders otherwise require agents to retype reliable contact details already present in the source email.

**How to apply:** Prefer a recoverable external From header in forwards, use the current author for external replies (including replies to forwards), and restrict signature clues to that author's section. Require corroborating name/email evidence for a signature phone. Without a separator, an email elsewhere in the final lines does not authorize scanning those lines for numbers: use a standalone author anchor and contiguous signature lines, so third-party numbers in the narrative stay excluded. Never automatically activate New Contact when an existing CRM contact matched. Never mix an internal forwarder's name or phone with a recovered external customer's email; leave uncertain identity details blank.

Account ownership and sender identity are separate decisions: an asset, account-name/domain clue, or holding account must not imply that its first contact authored the email. Keep uncertain contact selection empty rather than using a partial-name match.

**Why:** Intake screenshots showed a staff-looking name/phone alongside a different external email, but did not prove whether the values were auto-filled or edited. Conservative suggestions address the demonstrated risk without claiming a proven cause or modifying native Dynamics records.

**How to apply:** Preserve asset-account priority while requiring independent email evidence for automatic contact selection. In the review form, load an existing contact's details as one record, never supplement missing fields with a different email candidate. Agent edits remain authoritative.

Retain the email-derived contact suggestion even when a CRM contact matches, so explicitly choosing New Contact can prefill all four fields. Keep suggestions editable and preserve corrections when switching contact modes.

**Why:** The user requested email-body prefilling whenever an agent chooses to enter a new contact, not only when intake automatically finds an unmatched sender.

**How to apply:** A matched contact remains the default; only an explicit New Contact choice uses the retained suggestion. Do not infer “unmatched” merely because the matched record is missing from the browser’s CRM snapshot.