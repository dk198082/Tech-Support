---
name: Assignment starts active work
description: Lifecycle rule connecting case assignment to the In Progress stage.
---

`Assigned` is not a case lifecycle stage. Assigning a person to a case in `New/Unassigned` moves the case directly to `In Progress`. Historical `Assigned` values are treated as `In Progress`.

Assignment must not regress a case that has already reached `Solution Identified`, `Pending Resolution`, or `Closed`. Unassigning a case does not automatically rewrite its lifecycle stage.

**Why:** Assignment is a brief routing event rather than a meaningful support stage, so exposing it separately added noise and made the journey less accurate.

**How to apply:** Keep `Assigned` out of status types, selectors, journey steps, filters, dashboards, SLA pre-response rules, and Quick Steps. Enforce the intake-to-active transition on the server and mirror it optimistically in the client.

The intake stage's displayed title is **New**, without an assignment qualifier. Keep its existing stored identifier compatible rather than renaming persisted statuses for a label change.

**Why:** The user explicitly requested the shorter stage title; existing cases, lifecycle rules, and history parsing still depend on the legacy identifier.

**How to apply:** Use the short title consistently in stage controls, filters, cards, dashboards, and accessible labels. Do not rewrite stored statuses or historical activity descriptions as part of display-label changes.