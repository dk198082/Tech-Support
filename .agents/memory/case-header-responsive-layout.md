---
name: Case header responsive layout
description: Responsive behavior for the case header's priority, stage, category, owner, and assignee controls.
---

In compact case-header layouts, each field must remain a non-shrinking flex item and wrap as a complete label/value unit. Do not use equal-width grid columns or truncate the value pills to make the row fit.

**Why:** Tight center-pane widths caused labels and pill values to collapse into adjacent controls and separator lines, making values unreadable.

**How to apply:** Preserve whole-field wrapping in compact mode; keep vertical separators only in the desktop single-row layout.