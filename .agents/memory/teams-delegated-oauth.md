---
name: Microsoft delegated OAuth
description: Agent-selected mail uses delegated Microsoft tokens; support sending/background processing and SharePoint remain app-only.
---

App-only Graph tokens cannot post to live Teams chats, so real two-way Teams requires per-agent delegated OAuth. Personal-mailbox actions also use delegated OAuth, while support-mailbox sending/background processing, SharePoint, change-notification subscriptions, and read-only history for case-thread mappings remain app-only. Outlook-selected shared messages are an exception: read them with the agent's delegated shared-mail permission so Microsoft enforces access to the exact item.

**Why:** Microsoft blocks live chat posting for application tokens — only delegated tokens (or bots) can post. Graph also rejects single-member `group` chats, so a case thread can only be created once a second participant is known. For personal email, delegated `Mail.ReadWrite` does not grant send access; `Mail.Send` must be requested explicitly, and existing connections must consent again after that scope is added.

**How to apply:** Delegated Teams writes and personal-mailbox actions must run as the agent's *Microsoft* identity (from OAuth consent), not their cockpit login identity — the two can differ. Keep support-mailbox sending on the app-only path. When a delegated permission is added, expose a direct reconnect action on the relevant permission error so the agent can grant the new scope. A disconnected or non-member agent may use the app-only path to view a known stored case thread, but that path must never discover arbitrary tenant chats, create chats, add members, or send messages. Its UI state is explicitly read-only; missing Graph read permission is an unavailable-history error, not an empty thread.

**Why the Outlook exception:** TechDesk login alone does not prove access to an arbitrary selected shared-mailbox message. Reading the exact item with delegated permission prevents analysis or admission from bypassing Microsoft mailbox authorization. Never fall back to an application token after a delegated denial.
