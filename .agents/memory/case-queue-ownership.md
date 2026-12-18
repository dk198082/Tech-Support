---
name: Case queue ownership
description: The business rule for the cockpit's MyCases queue and the distinction between owner and assignee.
---

Owned Cases is scoped by normalized Case Owner only. Assigned To is a separate workflow field for the next actor or internal dependency and does not determine the ownership queue.

**Why:** Using `owner OR assignedTo` left cases in an agent's queue after ownership was transferred whenever the other field still contained that agent. Agents still need to find their work assignments, so the cockpit presents a separate Assigned Cases view rather than blending the two concepts.

**How to apply:** Normalize display names, email addresses, and email local-parts before comparing the authenticated agent to either field. Keep Owned Cases and Assigned Cases as explicit, independently filtered views in both Home and the left case pane.