---
name: Outlook customer context boundary
description: Keep all interactive customer reads scoped, including advanced and reviewed creation workflows.
---

Routine Outlook case reading should load only the selected case's customer display context. Advanced Customer Lookup, reviewed case creation (including native companion dialogs), and legacy inboxes must also use bounded searches rather than downloading full CRM collections.

**Why:** The CRM snapshot is large; resolving a few display labels must not download all accounts, contacts and assets. Missing linked records must remain distinguishable from fields that were never linked.

**How to apply:** Derive linked customer IDs from authorized server-side cases and preserve opaque IDs unchanged. Resolve analyzed intake IDs exactly, including effective TechDesk ownership, before mounting the reviewed form. Use the existing shadow database and shared record normalization; do not introduce another store or require the full in-memory provider to be ready for bounded reads. Clear and cancel cached reads before resolving a changed agent identity.

Shared Home and Case Detail startup must not inherit a bulk CRM readiness gate. Case lists may load the linked context for their cases, but not all CRM records; ordinary field pickers should request bounded server-side matches. Advanced workflows must offer explicit pagination so records beyond the first page remain reachable, without automatically draining every page.

**Why:** The user identified repeated 60–90-second waits despite the records already existing in the shadow database and approved removing this startup dependency without changing the UI.

**How to apply:** Treat bulk-cache health as informational for routine case reading. Background refresh must leave capacity for interactive reads/saves. Preserve existing displayed data and unsaved edits on a refresh failure rather than unmounting the workspace.

Search pages are temporary results, not the form's selection state. Retain selected records and pending confirmation context independently of whether a picker is open or its query changes.

**Why:** Asset ownership confirmation happens after the picker closes; later case-creation responses can also refer to selections no longer present in the current page. Dropping that context can clear the customer or lose the displayed asset link.

**How to apply:** A closed picker may stop requests but must not discard context needed by a pending approval. Query/scope changes must still reject late results, while approved selections survive those changes.
