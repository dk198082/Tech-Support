---
name: Teams thread persistence
description: Safety rules for multi-thread Teams case discussions and Graph chat mappings.
---

TechDesk thread IDs are public API identifiers, while Microsoft Graph chat IDs are server-only implementation details. Every discovered Graph chat, including secondary historical chats, must therefore receive a generated opaque TechDesk ID.

**Why:** Exposing a Graph chat ID breaks the API boundary. Likewise, falling back to process memory after a configured durable-store failure makes created threads disappear after a restart.

**How to apply:** Use in-memory mappings only when no durable database is configured (including isolated tests). If the configured store cannot read or write, surface the failure rather than claiming a durable thread was created. Update the stored activity timestamp whenever a live incoming notification arrives so the discussion list remains correctly ordered across restarts.