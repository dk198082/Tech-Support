---
name: Teams user identity
description: Outbound Teams messages must display the authenticated agent or actual Graph sender, never a fixed demo name.
---

The Teams pane classifies outbound messages by the authenticated user but should display that user's resolved name, with a neutral "You" fallback for unauthenticated demo data.

**Why:** A fixed agent name is misleading when multiple support users share the cockpit and can make identity/debugging look like a Microsoft Graph permission problem.

**How to apply:** Pass the authenticated display name through Teams API boundaries; use Graph's sender display name for live messages. Treat Graph scopes/tokens as the separate source of delivery permissions.