---
name: Resolution email delivery
description: Decisions for customer resolution notices, acknowledgment, and uncertain delivery outcomes.
---

Customer resolution emails are short notices rather than copies of internal resolution notes. The agent must see and acknowledge the exact server-built sender, linked contact, subject, and body before sending through the shared support mailbox. Missing, invalid, or internal contact addresses block the email option instead of using an inferred address.

**Why:** A case resolution has a durable workflow state, but Microsoft Graph mail acceptance can be ambiguous after a timeout or provider error. Retrying an accepted email could send a duplicate to the customer; agent-authored technical details should not leak into a generic notice.

**How to apply:** Reserve delivery atomically with the confirmed resolution, allow only the winner to call Graph, and expose persisted delivery status to agents. Treat ambiguous sends and post-send persistence failures as unknown/non-retryable until someone checks shared Sent Items. Only a definite rejection should permit an explicit, newly reviewed retry; never interpret a missing response as proof that no email was sent.