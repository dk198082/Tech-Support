---
name: Mailbox folder hierarchy
description: Rules for exposing nested Microsoft 365 folders in the TechDesk mailbox browser.
---

Custom shared-mailbox folders may be returned either at the mailbox root or beneath Inbox. Preserve Microsoft Graph parent/child relationships in the cockpit and keep all discovered folders expandable, selectable, and valid move destinations. Standard folders keep stable aliases; custom folders use short-lived opaque references bound to the mailbox identity and mode.

**Why:** Agents organize support mail in server-side Outlook folders, but Graph folder IDs and mailbox ownership are server authority and must not become browser-controlled identifiers.

**How to apply:** Discover visible root custom folders and Inbox descendants server-side, return only opaque custom-folder references plus app-scoped parent references, keep continuation URLs private, and resolve every message-list or move request against the server-owned reference map.