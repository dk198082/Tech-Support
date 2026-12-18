---
name: Mailbox actions and case links
description: Durable rules for inbox actions and showing mailbox-message case associations.
---

Mailbox Reply, Reply All, Forward, and Delete are mailbox capabilities, not pending-triage capabilities. They must remain available when a message has no pending triage record; only case creation depends on pending triage eligibility.

**Why:** Accepted messages lose their pending triage identifier, which previously made the entire action toolbar disappear even though Microsoft Graph could still perform normal mailbox actions.

**How to apply:** Route non-triage actions through server-resolved mailbox identity and opaque Graph message IDs. Keep Create Case visible but disabled with a reason when the selected message is not eligible.

Case-number badges must use persisted associations returned by the server. The browser must never infer a relationship from subject text or local state. Server-side legacy recovery may use an unambiguous case reference only when the sender is already an admitted participant on that case.

**Why:** Subjects can be edited, duplicated, or carry case-like text without proving authorization or association.

**How to apply:** When changing mailbox list responses or attachment behavior, preserve server-backed association lookup for both shared and personal mailboxes.

Forwarding from either the Personal or Tech Support inbox must allow any valid email address, not only addresses in the contact list.

**Why:** The user explicitly requires forwarding to recipients outside known contacts.

**How to apply:** Treat directory and CRM contacts as optional suggestions, never as a recipient allowlist. Preserve the complete address the agent enters rather than substituting a partially matching contact.