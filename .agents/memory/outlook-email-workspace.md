---
name: Outlook email workspace ownership
description: Signature ownership and the boundary between Microsoft working drafts and canonical TechDesk sends.
---

Signatures and their defaults belong to an authenticated agent plus a verified sending identity. This also applies to the support mailbox: each agent has their own support-sender signatures, not a shared signature library. New agents start with None and no personal content.

**Why:** The approved Outlook reference deliberately excluded personal signatures; sharing a mailbox must not accidentally share an agent's identity or defaults.

**How to apply:** Never seed source-machine signature contents or trust a browser-supplied From address. Hosted HTTPS images and private uploaded signature logos must retain the same agent/sender boundary.

Microsoft working drafts are recovery copies, not admitted case correspondence. Final delivery still uses the canonical case/inbox send paths, with a durable send-once claim.

**Why:** Sending the recovery copy directly would bypass existing SMTP threading, attachment authorization, case handoffs, and shared-history admission. An accepted send followed by cleanup failure must not become a retryable send.

**How to apply:** Keep message bodies in Microsoft 365 and only ownership/source/version/reference metadata in TechDesk. Check Microsoft change versions as well as local revisions: Outlook edits do not participate in TechDesk's database locks. Preserve uncertain deliveries for Sent Items review rather than retrying automatically.

Guard editor replacement, not just page navigation. Switching the reply/forward target within the same case is also a potentially destructive transition.

**Why:** The case email rail remains interactive while composing; changing a keyed editor can otherwise unmount unsaved work without invoking the navigation guard.

**How to apply:** Route every composer-target change through Save/Discard/Keep editing. Schedule draft-resume work only inside accepted navigation, and recheck for edits when asynchronously loaded resume data is finally applied.

Treat Outlook-added files as Microsoft-owned working content, not TechDesk-managed attachment references. Their list is read-only in TechDesk; attachment changes happen in Outlook followed by an explicit reload.

**Why:** Allowing the browser to choose Microsoft message/file IDs would widen mailbox authority, while mirroring draft bytes would create a second mutable copy before the agent has admitted anything as case evidence.

**How to apply:** Preserve files during ordinary editor saves, resolve all transfers from the actor-owned working draft, and pass them through canonical sends. Retain unsupported files in Outlook rather than sending a partial message. Recheck Microsoft versions after file retrieval and after canonical preparation; local revision locks cannot protect against Outlook edits.

Draft inline-image previews are editor-only representations, not message content.

**Why:** Browsers cannot render CID sources, but replacing them permanently with authenticated TechDesk URLs would produce broken images for recipients and expose private draft references.

**How to apply:** Keep canonical CID HTML at every editor output boundary, including change callbacks and imperative reads. Never rely on HTML data attributes supplied by external content to restore a CID. Authorize preview bytes against the agent-owned saved draft, even in a shared mailbox, and restrict inline delivery to byte-verified raster formats.

Use the Outlook-specific upload-session contract, not OneDrive upload assumptions.

**Why:** Microsoft's Outlook examples acknowledge intermediate chunks with HTTP 200 and bare next-byte offsets, and finish with HTTP 201 plus an attachment Location header rather than a JSON attachment body. Simple attachment creation may instead echo the whole base64 payload.

**How to apply:** Consult the Outlook large-attachment documentation when changing transfer handling. Keep preauthenticated upload URLs out of logs and never attach a Graph bearer token to their requests; budget simple-create responses separately from session metadata.

Streamed case attachments need accepted-copy archival, with archival retries separate from delivery retries.

**Why:** TechDesk's case-owned message identity is not a Microsoft message identity. Treating the two as interchangeable during background recovery can turn a retrievable sent file into a permanently unavailable attachment. Archival errors after acceptance must not enable another send.

**How to apply:** Retain the Microsoft destination identity alongside the case-owned evidence identity, skip pending sends in background archival, and archive accepted bytes through a bounded stream. Verify recovery and opening the file, not just successful delivery.

Preparation progress is advisory, not permission to retry delivery. Cancellation must compete with the final dispatch boundary in durable storage, not only with a browser or process-local abort signal.

**Why:** A lost poll or server restart cannot prove that Microsoft did not accept mail, and cancellation may reach a different server instance from the active transfer. Replacing the existing send-once claim with progress state could enable duplicate email.

**How to apply:** Report destination-acknowledged bytes, retain the canonical send claim and acceptance result, reject cancellation once dispatch starts, and keep an uncertain send blocked even if its progress is missing or stale.
