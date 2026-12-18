---
name: Metrics dashboard trends
description: Product rules for weekly case-flow and backlog reporting on the metrics dashboard.
---

Show the latest 12 calendar weeks represented in case history. Use grouped columns for cases opened and cases closed, plus a line for the number of cases still open at each week end. Put the backlog line on a secondary axis because backlog and weekly flow can differ substantially in scale.

**Why:** The user asked to compare weekly intake and closures while also seeing whether unresolved work is accumulating, and delegated the axis choice.

**How to apply:** Week boundaries start Monday in UTC. Count closures only from durable resolution timestamps. Anchor the window to the latest represented case timestamp so historical or imported datasets remain meaningful.