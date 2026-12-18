---
name: Multi-recipient assignment
description: Case assignment rules for email and Teams messages sent to multiple recipients.
---

When a send has exactly one recipient, retain automatic assignment. When a send has multiple recipients, require the agent to choose one recipient before sending. Treat dialog cancellation or delivery failure as no-op for assignment, status, case journey, and Next Action By.

**Why:** Choosing the first recipient silently created the wrong owner and stage when agents addressed customers and colleagues together. Applying the case transition before message delivery also left cases in misleading states when Microsoft delivery failed.

**How to apply:** Use the recipient selected in the confirmation step as the canonical assigned-to email. An email to an external recipient sets Waiting on Customer; email to an internal recipient and any Teams handoff set Waiting on Internal. Preserve a friendly display name for logs and UI, while storing the normalized email identifier for assignment.

For Teams, recipients are the current thread members for a normal reply, or the colleagues being added when using the member picker. For a newly created Teams discussion, creating the thread is not a message delivery. Retain its selected colleagues only until the first sent message so that first message still prompts for assignment; discard that temporary handoff state when the agent switches threads or starts a new discussion.

When the current Assigned To value matches a candidate, preselect it in the confirmation dialog. Match both normalized email identifiers and equivalent friendly names (including last-name-first forms); leave the choice blank when no candidate matches.