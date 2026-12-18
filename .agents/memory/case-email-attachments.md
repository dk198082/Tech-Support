---
name: Case email attachments
description: Security and UX constraints for serving email attachments in the case workspace.
---

Case attachment requests must prove case membership and determine the source mailbox from server-held case/attachment records; the browser must never nominate a mailbox or Graph identifier beyond the requested case message and attachment.

Personal mailbox browsing and attachment must use the authenticated agent's verified delegated Microsoft token with Graph `/me`; app-only Graph remains limited to server-controlled mailboxes. Attaching an email must persist both a durable full-message snapshot and downloadable attachment bytes in private case-owned storage. Once archived, opening a file must not require a Graph token or the source message.

Mailbox reading-pane attachments are authorized by mailbox mode plus the selected Graph message ID, not by a TechDesk triage record. Outlook messages in Sent Items, custom folders, or outside pending triage may still have viewable attachments.

Personal-folder intake may use a mailbox-scoped key for deduplication and provenance, but case email responses and attachment parent references must expose the server-stored source Graph message ID. Historical snapshot IDs may authorize the same case-owned record, while Graph retrieval must always use the stored source ID and mailbox.

**Why:** Cross-mailbox access would expose another agent’s email. Metadata-only persistence still breaks after Graph IDs, messages, or delegated connections change. A valid email attachment can also contain active HTML/SVG/XML content that becomes stored XSS if rendered inline at the cockpit origin.

**How to apply:** Resolve personal mailbox identity and delegated consent server-side, never from browser mailbox input. For live mailbox previews, resolve the mailbox from authenticated mode and fetch attachments beneath the selected message; do not require a triage ID. Archive new files during intake, serve storage first, and use Graph only for bounded legacy recovery before persisting the bytes. Backfills must be idempotent and distinguish recoverable from permanently unavailable files. Validate case attachment requests against the case-owned message set and use `X-Content-Type-Options: nosniff`; render only a narrow safe image/PDF set inline and force active or untrusted MIME types to download. Keep intake keys separate from source-message IDs and accept a legacy snapshot ID only as an alternate lookup for the same case-scoped record.