---
name: Case Journey insights
description: Source-of-truth and presentation rules for lifecycle metadata in the case journey.
---

Case Journey timestamps should be derived from recorded case activity rather than inferred from the current status. Missing history should be shown explicitly as “Active now” for the current stage or “Not started” for future stages.

**Why:** The case model stores creation time and current SLA state, but does not provide authoritative timestamps for every lifecycle transition.

**How to apply:** Use case-log status/creation events for stage timing, keep the live SLA countdown on the active stage, and format timestamps compactly for the stepper.