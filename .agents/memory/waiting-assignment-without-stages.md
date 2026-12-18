---
name: Waiting assignment without waiting stages
description: Distinguishes the shared customer-wait assignment marker from case lifecycle stages.
---

# Waiting assignment without waiting stages

`Waiting on Customer` and `Waiting on Internal` are not case stages. External email hands next-action responsibility to `Customer`; internal email and loop-ins assign the specific internal recipient. Legacy waiting assignment markers remain valid without becoming lifecycle stages. When an outgoing customer email triggers this handoff, advance **New** to **In Progress**, leaving all later stages unchanged.

**Why:** Waiting responsibility belongs in Next Action By. The user explicitly requested that a customer-email handoff also starts active work for a New case; it must not regress later lifecycle stages.

**How to apply:** Keep both waiting values out of status selectors, filters, Quick Steps, API status enums, and automatic stage rules. Treat `Waiting on Customer` as a valid non-employee assignment marker only.

A successful external email starts a fresh 48-elapsed-hour customer response target, including weekends, and replaces any older manual next-action deadline. Internal sends retain their existing deadline.

**Why:** The user requires a 48-hour target before a TO agent follows up. Removing waiting stages also removed their incidental deadline updates, so communication handoffs must set deadlines independently of lifecycle transitions.

**How to apply:** Update the customer responsibility and deadline together only after delivery succeeds, update the visible date immediately, and clear its old manual-override flag. Failed or cancelled sends must not change either field.

The same external-email handoff applies when an agent sends from native Outlook, once that sent message is admitted to an existing case. Calculate the deadline from Microsoft's actual send time, not the later discovery time.

**Why:** The pilot uses Outlook as the communication surface; capturing the thread without updating responsibility leaves the case workflow incorrect.

**How to apply:** Commit evidence and responsibility together, suppress duplicate mailbox copies, and preserve newer correspondence or case edits during historical catch-up. Background changes must also replace stale browser-local responsibility and deadline overrides.

When a newly received case-linked email matches the case contact's CRM email and the case is waiting on the customer, return the next-action assignment to the case owner. Do not change lifecycle stage or the existing deadline.

**Why:** The customer's response ends the customer-wait handoff and makes the assigned agent responsible for the next step.

**How to apply:** Match the sender against the case's linked contact, atomically require the customer-wait marker before assigning the stored owner, and ignore other senders or previously captured messages.