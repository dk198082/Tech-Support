---
name: Signature image authority
description: Why validated logo objects must be immutable and sends must resolve owner-scoped references before dispatch.
---

Uploaded signature logos must remain private to the authenticated agent plus the verified sending identity, including signatures for a shared support mailbox. Canonical send handlers authorize and resolve the references into inline CID attachments before delivery claims are acquired.

**Why:** A shared From address does not grant another agent access to a personal signature library. Private preview URLs cannot work for external recipients, and treating logo resolution failure as a post-dispatch error risks duplicate sends.

**How to apply:** Keep browser previews owner-scoped and rebuild inline attachments on canonical sends, without fetching arbitrary browser-supplied URLs. Plain-text sends need no logo attachment.

Validate and normalize uploaded images into a new server-only object, not the object targeted by the direct upload URL.

**Why:** Presigned PUT URLs are replayable until expiry. Validation alone is insufficient if the browser can overwrite the same object afterward.

**How to apply:** Preserve separate staging and finalized objects; never expose a write URL for validated bytes. Retain finalized references while signatures or working drafts can still refer to them.
