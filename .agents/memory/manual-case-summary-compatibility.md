---
name: Manual case summary compatibility
description: How manually entered or AI-drafted New Case summaries are persisted while legacy description consumers remain in use.
---

The New Case “Case Summary” is the user-visible initial summary and should populate the case summary value. Keep an equivalent description value until all existing description-based search, reporting, and display consumers are migrated.

**Why:** Existing case surfaces prefer the summary but several compatibility paths still read the description. Saving only one field would make a newly created case appear complete in some views and empty in others.

**How to apply:** Any manual-case creation flow, including AI drafting, must preserve the same summary text across the summary and compatibility description values. Do not apply this rule to extracted key fields from inbound email intake, which intentionally uses the two fields differently.