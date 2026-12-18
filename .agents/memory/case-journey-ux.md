---
name: Case journey UX
description: Defines the intended role and interaction model of the Case Journey section.
---

# Case journey UX

The Case Journey is a compact, read-only milestone history. It defaults open but can be collapsed. It shows lifecycle position and a timestamp for each completed stage without offering a second stage-editing control or repeating SLA target/status information.

**Why:** The user confirmed that Current Stage should have one authoritative editing control and SLA pills should remain the operational urgency surface. The journey remains useful for historical context, but duplicated controls and metrics add clutter and ambiguity.

**How to apply:** Keep stage editing in the Current Stage picker, SLA urgency in the SLA pills, and milestone history in the journey. Persist each stage transition to durable case history so its timestamp survives reloads. For legacy records without a current-stage history entry, `modifiedAt` may be shown as a current-as-of marker, not as a claimed transition time. Never invent missing historical dates. Do not add clickable stage dots, repeated SLA targets, or generic Completed/Not started labels.