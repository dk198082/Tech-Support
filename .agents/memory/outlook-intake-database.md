---
name: Outlook intake database locking
description: Connection budgeting and transaction boundaries for reviewed Outlook creation and retries.
---

Never hold a pooled connection for an Outlook message lock while acquiring another connection for nested work. Keep case/contact/asset creation and email evidence as separate transactions on the lock-owning session; perform Graph authorization before locking and file archival after releasing it.

**Why:** A small pool can be exhausted by lock holders whose nested reads or writes need another slot. Combining everything into one transaction would instead remove the durable partial-creation retry boundary. The observed incident also included unrelated connection failures, so eliminating this deadlock risk is not proof that network/database establishment problems are solved.

**How to apply:** Keep the lock cross-process, avoid occupying connections while waiting on duplicate messages, and destroy sessions whose transaction/lock cleanup cannot be trusted. Retain source-key deduplication and distinguish database failures from Microsoft permission problems. Verify bounded pool pressure with isolated PostgreSQL, never by writing to the configured CRM database.
