---
name: CRM refresh authority
description: Why shadow CRM refresh uses complete content reconciliation rather than timestamp watermarks.
---

Do not introduce timestamp-only or PostgreSQL-statistics-based incremental CRM
refresh without a documented upstream transactional change/deletion contract.
Preserve source-side retained records and TechDesk-owned reassignment semantics.

**Why:** The inspected shadow schema has nullable native modification timestamps
and deletion flags, but no universal record version or documented deletion feed.
TechDesk creations and overrides have independent change lifecycles. Equal row
counts and maximum timestamps cannot establish that cached content is current.

**How to apply:** Treat a full read as the recovery authority; optimize transfer
using complete ID/content reconciliation unless the upstream contract changes.
Avoid OFFSET pagination of computed content hashes: PostgreSQL can recompute the
hashes of skipped rows on every page. See `docs/crm-shadow-refresh.md` for the
investigation and performance limitations.
