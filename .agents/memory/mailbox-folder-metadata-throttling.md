---
name: Mailbox folder metadata throttling
description: How the mailbox browser should behave when Graph throttles metadata for a well-known folder.
---

The mailbox folder list must retain the server-owned, well-known Inbox alias when Microsoft Graph temporarily rejects its folder metadata request. Use neutral zero counts until a later refresh succeeds rather than removing Inbox from navigation.

**Why:** Graph can return 429 for an individual standard-folder metadata request while the overall folder-list endpoint and other mailbox operations remain available. Filtering that response out makes the primary Inbox appear to have been deleted.

**How to apply:** Treat metadata counts and folder availability separately for the well-known Inbox alias. Keep mailbox identity and folder resolution server-side, and replace placeholder counts with live values on the next successful refresh.