---
name: TechDesk-owned contacts and assets
description: System-of-record decision for contacts and assets created during manual case entry.
---

Contacts and assets created from the New Case workflow are TechDesk-owned records linked to an existing Dynamics customer account. Do not write these records into native Dynamics storage.

**Why:** The user explicitly chose TechDesk-only persistence for manually created contacts, then requested the same creation pattern for assets.

**How to apply:** Keep native Dynamics contacts and assets read-only. Merge TechDesk-owned records into lookup results so they can be selected for cases and viewed alongside CRM records.

Customer Lookup may reassign either imported or TechDesk-created contacts/assets to another account using persistent TechDesk-only overrides. Never update native Dynamics relationships or cascade the move into historical case accounts. Preserve record identities; do not carry an asset's old-account service location across the move.

**Why:** The user explicitly selected TechDesk-only reassignment rather than updating Dynamics.

**How to apply:** Reapply overrides after every CRM refresh, require confirmation and an expected current account to protect concurrent moves, and record server-owned attribution. Existing case links and histories remain intact.