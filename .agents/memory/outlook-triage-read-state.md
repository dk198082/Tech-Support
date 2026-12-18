---
name: Outlook triage read state
description: How Outlook read and deletion changes affect pending email triage.
---

Outlook’s unread/read state is presentation state for the cockpit inbox, not a triage decision. A message that is read in Outlook remains available for an agent to create as a case or reject; only its unread indicator changes. A message removed from the Outlook Inbox is removed from the pending cockpit queue.

Navigation badges must preserve that distinction: the personal inbox badge shows Outlook Inbox unread count, while the shared Tech Support Inbox badge shows pending triage and is explicitly labeled as such.

**Why:** Reading an email does not mean the support agent has completed the triage decision. Conflating the two would silently hide customer requests before the agent acts.

**How to apply:** Keep Outlook read-state reconciliation separate from queue-status transitions. Source the personal badge from Graph folder `unreadItemCount`; source the support badge from pending triage records. Any future push notification or polling optimization must preserve this distinction.