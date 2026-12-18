---
name: Support email retention requirements
description: Business preservation requirement and existing PST/online-archive use.
---

The support team needs to never permanently delete email records. Email volume fills individual mailboxes, so members currently move older mail into local Outlook PST files. The shared Technical Support mailbox already has online archiving; individual support members need an online archival approach too.

Archived email must be searchable and readable inside TechDesk. Opening Outlook on the web is not an acceptable substitute for this requirement.

The archive MVP also includes moving emails from the Personal and Technical Support inboxes into their corresponding Online Archives, ideally by drag-and-drop. The user explicitly chose move rather than copy, with inbox removal only after archiving is confirmed.

**Why:** The user needs both historical access and relief from primary-mailbox capacity limits; retaining an inbox copy does not meet the latter goal.

**How to apply:** Validate transfer support separately from read access. Preserve source messages on failed or uncertain transfers, prevent unsafe retries, and retain case history and associations when mailbox identifiers change. This requirement does not authorize permanent deletion, cross-user transfers, or unverified bulk migration.

**Why:** The user identified long-term email availability and mailbox capacity as requirements for TechDesk to be viable, and explicitly selected in-app archive search and reading rather than an external Outlook workflow.

**How to apply:** Plan storage capacity, historical access, migration verification and Microsoft-managed retention together. Do not equate moving mail to an Archive folder, enabling an online archive, or hiding a Delete button with guaranteed preservation. Keep Microsoft 365 authoritative for retention/compliance, and verify client/API access before promising archived mail can be read inside TechDesk.

## Graph archive capability evidence

Do not treat the general Graph mail overview's archive exclusion as the complete capability picture. Research on 2026-10-20 found official beta mailbox import/export APIs explicitly covering archives, generated beta SDK support, and official archive-redirect documentation. These are not proof of production-ready interactive archive search or tenant availability.

**Why:** Microsoft's general overview, roadmap, newer endpoint documentation, and community reports describe different levels of archive support. A blanket “no Graph archive API exists” is misleading, while SDK presence alone does not establish released production support.

**How to apply:** Recheck current release documentation and verify personal/shared main archives and auto-expanded auxiliary archives separately. Distinguish opaque import/export items from ordinary readable message bodies and attachments. Verify search semantics, permissions, redirects, and live availability before committing to a TechDesk archive integration. Reference https://learn.microsoft.com/en-us/graph/api/resources/mailbox-import-export-api-overview?view=graph-rest-beta and https://learn.microsoft.com/en-us/graph/handle-archive-mailbox-redirects .
