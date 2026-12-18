---
name: Resolution lifecycle
description: Confirmed versus No Response closure rules and inactivity timing.
---

Resolved: Confirmed closes the case immediately. Resolved: No Response enters Pending Resolution and closes after seven days without further case activity. Reopening cancels the pending close; further agent or communication activity starts a fresh seven-day window.

**Why:** The user explicitly requires different outcomes for confirmed customer resolution and an unanswered resolution.

**How to apply:** Apply the same rule with or without the customer email option. Closure must be durable and run without a browser session, while preserving send-once protection for resolution emails. Automated AI backfills are not agent activity and must not reset the timer.

Existing No Response pending records receive a full seven-day grace period when their timer is first enabled rather than being closed immediately based on old timestamps.

**Why:** Enabling a previously missing timer must not unexpectedly close old cases at startup.
