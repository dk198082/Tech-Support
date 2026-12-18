---
name: Email rendering budgets
description: Why resource-limited incoming email rendering must fail closed for a whole message.
---

Reject resource-exhausting email displays as a whole with a clear notice; do not silently clip quoted history or substitute unsanitized source.

**Why:** Agents rely on complete earlier correspondence. A partial body can look complete and hide relevant history, while parsing deeply nested unsupported wrappers can overflow before recursive sanitation finishes.

**How to apply:** Keep the shared incoming-rendering policy consistent across the cockpit and companion. Protect parsing as well as traversal, and verify supported history remains complete. These display limits must not delete or change saved correspondence or weaken remote-content blocking.
