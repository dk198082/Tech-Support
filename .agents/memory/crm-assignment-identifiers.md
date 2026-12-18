---
name: CRM assignment identifiers
description: The durable identity format for case Owner and Assigned To values.
---

# CRM assignment identifiers

Employee values in case `Owner` and `Assigned To` fields use the lowercase email value from the active CRM directory/system-user record. Display names and UI labels are input aliases only; shared queue identities and `Unassigned` remain separate non-employee values.

**Why:** Entra-backed identity matching is safer and more stable than mutable display names, while queue and unassigned cases must not be mistaken for individual employees.

**How to apply:** When importing or updating cases, resolve an employee display label (including labels with an internal-recipient suffix) against the active directory and persist its email. Leave unmatched external values, blank owners, and `Unassigned` unchanged.

Case responsibility pickers use an explicitly approved support-user shortlist, not the full employee directory. Do not automatically add the logged-in agent to those choices.

**Why:** The user narrowed Assigned to User and Next Action internal options specifically; this is not a request to restrict email or Teams recipients.

**How to apply:** Keep the shortlist shared between new-case entry and existing-case controls. Retain existing assignments until explicitly replaced, keep internal values as lowercase emails, and leave communication recipient search unrestricted.

The editable Customer entry in Next Action changes the case's responsible-person value only; it must not rename the linked CRM contact.

**Why:** Editing next-action responsibility should not silently modify an authoritative customer record.

**How to apply:** Seed from the linked contact, allow a reviewed customer-name override, and persist that name through the case assignment handler without changing contact IDs or contact records.