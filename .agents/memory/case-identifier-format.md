---
name: Case identifier format
description: Rules for allocating and migrating numeric case identifiers.
---

Newly allocated TechDesk case identifiers use a `CASE-` prefix followed by at least five zero-padded numeric digits. Existing CRM identifiers are preserved as-is unless a coordinated migration updates every case-owned reference.

**Why:** Case IDs are referenced by email, Teams, attachments, logs, and durable CRM records, so renaming legacy IDs in isolation would break those relationships.

**How to apply:** Keep numeric sorting tolerant of both legacy and padded IDs. Only migrate existing IDs with a complete foreign-key and communication-history migration plan.