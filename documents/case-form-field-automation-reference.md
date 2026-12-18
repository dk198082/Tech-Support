# Case Form Field Automation Reference

**Last reviewed:** September 22, 2026
**Scope:** The Case Form section beginning with **Priority**, including its editable case fields and calculated target/status indicators.

## Purpose

This document records:

- how each field is populated when a case is created;
- whether a default is used;
- whether an agent can update it manually;
- which application events update it automatically; and
- the business rules used for automatic updates and status calculations.

The document describes the current application behavior. It distinguishes between:

1. **Persisted fields** stored on the case;
2. **Client-side state** used by the current browser; and
3. **Derived indicators** calculated for display but not stored as fields.

## Summary

| Visible field | Stored or derived | Creation behavior | Manual update | Automatic updates after creation |
|---|---|---|---|---|
| Priority | Persisted | Defaults to **MEDIUM** unless selected/reviewed otherwise | Yes | No automatic priority changes after creation |
| Current Stage | Persisted as `status` | Always created as **New/Unassigned** | Yes | Quick Step, dependency-resolution workflow, resolution, close, and reopen actions; email and loop-in events leave it unchanged |
| Category | Persisted | Manual creation defaults to **Other** if blank; email intake infers a category | Yes | Resolution confirmation replaces it with the selected root cause |
| Assigned To | Persisted as `owner` in this header control | Defaults to the creating agent in manual creation | Yes | No automatic update to this header field after creation |
| Next Action By | Persisted as `assignedTo` | Normally follows the creating/assigned agent; reviewed email intake may provide another value | Yes | Internal email/loop-in recipient, shared **Customer** marker for external email, and assignment Quick Steps |
| Next Action Due | Persisted as `nextActionBy` | Creation time plus the priority’s first-response period | Yes | Recalculated by stage-change rules unless a browser-local manual override is active |
| Target: First Response | Derived | Target selected from Priority and measured from case creation | No | Recalculated as time and stage change |
| First Response status | Derived | Starts On Track, At Risk, or Breached | No | Changes with time and when Current Stage leaves New/Unassigned or Assigned |
| Target: Solution Identified | Derived | Target selected from Priority and measured from case creation | No | Completes when the case first enters Solution Identified |
| Solution Identified status | Derived from persisted milestone timestamp | Starts On Track, At Risk, or Breached | No | Becomes Met or Late when `solutionIdentifiedAt` is first recorded |
| Target: Resolution | Derived | Target selected from Priority and measured from case creation | No | Completes when `resolvedAt` exists or Current Stage is Closed |
| Resolution status | Derived from persisted resolution timestamp/stage | Starts On Track, At Risk, or Breached | No | Becomes Met or Late on resolution/closure |

---

## SLA target matrix

All three targets are measured from the case creation time. They are calendar elapsed times, not business-hours calculations.

| Priority | First Response | Solution Identified | Resolution |
|---|---:|---:|---:|
| CRITICAL | 4 hours | 7 days | 14 days |
| HIGH | 8 hours | 14 days | 28 days |
| MEDIUM | 24 hours | 21 days | 42 days |
| LOW | 48 hours | 28 days | 56 days |

Source: `artifacts/support-cockpit/src/lib/sla-config.ts`

---

## Field-by-field behavior

## 1. Priority

### Storage

Priority is stored on the case. The supported values are:

- CRITICAL
- HIGH
- MEDIUM
- LOW

### Case creation

**Manual case creation**

- The form defaults Priority to **MEDIUM**.
- An agent can select another value before submitting.
- The API also defaults a missing Priority to **MEDIUM**.

**Email intake / triage**

- Email analysis initially proposes **MEDIUM**.
- During triage review, an agent can select a different value before creating the case.

**Database fallback**

- The database column default is also **MEDIUM**.
- Normal application inserts explicitly provide a Priority, so the database default is a final fallback rather than the usual source.

### Updates after creation

- Priority is manually editable through the Priority picker.
- The change is immediately persisted through the case update API.
- If saving fails, the UI rolls back to the previous value unless the agent has already made a newer selection.
- No external event or workflow automatically changes Priority after case creation.

### Effect on other fields

Priority determines the three SLA target durations shown above.

Changing Priority changes the displayed First Response, Solution Identified, and Resolution targets because those indicators are recalculated using the new Priority.

**Important:** changing Priority does not directly recalculate the persisted `nextActionBy` value. A subsequent stage event may recalculate Next Action Due using the case’s remaining SLA value.

---

## 2. Current Stage

### Storage

Current Stage is stored as the case `status`.

The supported UI values are:

- New/Unassigned
- Assigned
- In Progress
- Solution Identified
- Pending Resolution
- Closed

**Retired stage values:** **Waiting on Customer** and **Waiting on Internal** are no longer case stages. They are absent from the Current Stage picker, filters, dashboards, Quick Steps, and API status types. Existing cases stored with either retired stage are normalized to **In Progress** by the database migration.

### Case creation

All standard creation paths create the case at:

> **New/Unassigned**

This is explicitly set by the server insert. The database has the same default as a fallback.

### Manual updates

An agent can select a stage directly from the Current Stage picker.

A manual stage change:

1. persists the new stage; and
2. invokes the automatic Next Action Due rule for that stage.

### Automatic event triggers

Current Stage can also change through the following application actions:

| Event | New stage / rule |
|---|---|
| Run a Quick Step whose action is “set status” | Stage configured in the Quick Step |
| Mark an internal dependency resolved | Stage selected by that workflow |
| Confirm a resolution | Pending Resolution |
| Mark the case closed | Closed |
| Reopen a case | In Progress |

Each stage-changing action uses the same persisted case update path. Most also invoke the stage-based Next Action Due calculation.

The following communication events explicitly leave Current Stage unchanged:

- sending email to an internal recipient;
- sending email to an external recipient; and
- looping in an internal department/person.

### Milestone side effect

The first time Current Stage becomes exactly **Solution Identified**, the server sets `solutionIdentifiedAt` to the current time.

Business rules:

- The timestamp is set only when the exact stage value is `Solution Identified`.
- It is set only if it is currently empty.
- Leaving and later returning to Solution Identified does not replace the original timestamp.

### Implementation constraint

The database stores stage as text and does not enforce a transition state machine. The UI constrains agents to the listed values, but the server/database does not independently enforce valid transition order.

---

## 3. Category

### Storage

Category is stored on the case.

### Case creation

**Manual case creation**

- The agent can select a Category.
- If the submitted Category is blank or missing, the UI/API uses **Other**.

**Email intake / triage**

Email intake examines the email subject and body and selects the first matching category:

| Keywords | Suggested category |
|---|---|
| network, wifi, ethernet, connectivity, vpn, internet | Network |
| software, application, app, install, crash, error, bug, update, upgrade | Software |
| hardware, device, machine, unit, power, printer, scanner, sensor, serial | Hardware |
| login, password, access, sso, authentication, locked, account | Software |
| email, outlook, calendar, teams, office, 365 | Software |
| No keyword match | General |

The triage reviewer can replace the suggested value before case creation.

### Updates after creation

- Category is manually editable through the Category picker.
- Confirming a resolution automatically writes the selected **root cause** into the case Category.
- The available resolution root causes are Hardware, Software, Configuration, User Error, and Unknown.

This means resolution can replace an earlier operational Category such as Network or Authentication with a root-cause classification.

### Implementation constraint

The server stores Category as text and does not enforce the UI category list as a database constraint.

---

## 4. Assigned To

### Important label/data distinction

In the Case Form header, the control labeled **Assigned To** displays and updates the persisted `owner` field.

This is separate from the person shown inside the **Next Action By** card, which displays and updates `assignedTo`.

### Case creation

**Manual case creation**

- The Assigned To / owner selection defaults to the authenticated creating agent.
- The agent can choose another directory user before creating the case.

**Email intake / triage**

- A triage reviewer can select the owner.
- If no owner is supplied, the server defaults owner to the case’s `assignedTo` value.
- If neither value is supplied, the server canonicalizes the fallback as **Unassigned**.

### Updates after creation

- The header control is manually editable.
- Changing it persists the new owner and adds an assignment log entry.
- No outgoing-email, loop-in, stage, SLA, resolution, or timing event automatically updates this `owner` field after creation.

---

## 5. Next Action By

### Important label/data distinction

The value shown under **Next Action By** is stored as `assignedTo`.

It normally identifies the person expected to perform the next action. For an external-email hand-off, it can instead contain the shared **Customer** marker. It is not a date; the date is **Next Action Due**.

### Case creation

**Manual case creation**

- Defaults to the authenticated creating agent.
- Initially follows the form’s Assigned To / owner selection.
- If the agent manually changes Next Action By, it stops following later changes to the form’s Assigned To selection.

**Email intake / triage**

- A reviewer can explicitly select the next-action assignee.
- When email entity matching falls back to the Technical Support account, intake can supply a fallback assignee.
- If no value is supplied, the server uses **Unassigned**.

### Manual updates

- The person can be changed through the Next Action By picker.
- Assignment Quick Steps can assign the next action to the current agent or to Unassigned.

### Automatic event triggers

| Event | Next Action By result |
|---|---|
| Send an email to an internal recipient | Set to the selected recipient’s normalized email address |
| Send an email to an external recipient | Set to the shared **Customer** label |
| Loop in an internal department/person | Set to that department/person |
| Assignment Quick Step | Set to the current agent or Unassigned, according to the Quick Step |

Sending an external email does not persist the customer’s name, contact name, or email address in Next Action By.

Changing Priority, Category, Current Stage, or an SLA target does not by itself change the Next Action By value.

---

## 6. Next Action Due

### Storage

Next Action Due is stored as `nextActionBy`, a date/time value.

### Case creation default

At creation, it is calculated as:

> **Case creation time + the Priority’s First Response target**

Therefore:

| Priority | Initial Next Action Due |
|---|---:|
| CRITICAL | Creation + 4 hours |
| HIGH | Creation + 8 hours |
| MEDIUM | Creation + 24 hours |
| LOW | Creation + 48 hours |

The initial value effectively acts as the first-response deadline, although the data field has the more general name `nextActionBy`.

### Manual updates

- An agent can directly edit the date and time.
- A direct edit is treated as a manual override in the current browser.
- The UI offers a reset action that returns the date to the default rule for the current stage.

### Automatic stage rules

When Current Stage changes, the app applies these rules:

| New Current Stage | Next Action Due rule |
|---|---|
| New/Unassigned | Do not change the existing value |
| Assigned | Current time + remaining first-response SLA seconds |
| In Progress | Current time + remaining first-response SLA seconds |
| Solution Identified | Do not change the existing value |
| Pending Resolution | Current time + 7 calendar days |
| Closed | Clear the value |

### Events that invoke the stage rules

- Manual Current Stage change;
- Quick Step status change;
- Confirming a resolution;
- Marking a case closed.

Sending email and looping in an internal department/person do not invoke these rules because they no longer change Current Stage. Therefore, those communication events do not automatically recalculate Next Action Due.

### Manual override constraint

The manual-override flag is client-side state, not a durable database field.

Consequences:

- While the same browser retains the override state, stage changes do not replace the manually selected date.
- The flag is saved in browser storage, but it is not shared with another browser or agent.
- The server cannot distinguish a manually selected date from an automatically selected date.
- Another session can apply an automatic stage rule and replace the date.

### “Due” status

Next Action Due does not have a separately stored status. Any due/overdue presentation elsewhere in the cockpit is calculated by comparing the persisted date with the current time.

---

## 7. Target: First Response and status

### Storage

The target and status are not persisted as independent case fields.

They are calculated from:

- case creation time;
- current Priority;
- Current Stage; and
- current time.

### Target

The target is the First Response duration in the SLA matrix.

### Response event rule

The application does not store an actual first-response timestamp.

Instead, it treats the case as:

- **Not responded:** Current Stage is New/Unassigned or Assigned.
- **Responded:** Current Stage is any other value.

Therefore, moving a case to In Progress is treated as evidence of a first response even if no customer communication was recorded. Conversely, a response that does not move the case out of New/Unassigned or Assigned is not recognized by this indicator.

### Status rules while awaiting response

| Condition | Status |
|---|---|
| More than 20% of target time remains | On Track |
| Positive time remains, but less than 20% of the target | At Risk |
| Deadline reached or passed | Breached |

### Status after the stage indicates a response

- The display becomes **Responded ✓**.
- It shows **Met ✓** if the target deadline has not yet passed at calculation time.
- It shows **Late** if the target deadline has passed.

### Accuracy limitation

Because no response timestamp is stored, Met/Late is based on the current calculation time when the UI observes a responded stage—not the exact time of the first customer response.

The API’s aggregate SLA statistics intentionally exclude First Response performance for the same reason.

---

## 8. Target: Solution Identified and status

### Storage

The target and display status are derived.

The milestone timestamp `solutionIdentifiedAt` is persisted when the case first enters Solution Identified.

### Target

The target is the Solution Identified duration in the SLA matrix, measured from case creation.

### Status before the milestone

| Condition | Status |
|---|---|
| More than 20% of target time remains | On Track |
| Positive time remains, but less than 20% of target | At Risk |
| Deadline reached or passed | Breached |

### Completion trigger

The first persisted transition to Current Stage **Solution Identified** records the current timestamp.

### Status after the milestone

- **Met ✓** when elapsed time from creation to `solutionIdentifiedAt` is within the target.
- **Late** when elapsed time exceeds the target.
- The value displays either **Met in [duration]** or **Late by [duration]**.

### Reopen/re-entry behavior

The original timestamp is retained. Returning to Solution Identified does not restart the target or replace the milestone time.

---

## 9. Target: Resolution and status

### Storage

The target and display status are derived.

The resolution milestone uses the persisted `resolvedAt` timestamp when available. Current Stage **Closed** is also treated as resolved for display purposes.

### Target

The target is the Resolution duration in the SLA matrix, measured from case creation.

### Status before resolution

| Condition | Status |
|---|---|
| More than 20% of target time remains | On Track |
| Positive time remains, but less than 20% of target | At Risk |
| Deadline reached or passed | Breached |

### Resolution event flow

When an agent confirms a resolution:

1. Current Stage becomes **Pending Resolution**.
2. Next Action Due becomes current time + 7 calendar days, unless protected by the current browser’s manual override.
3. The selected root cause is written to Category.
4. `resolvedAt` is recorded by the resolution API.
5. A log entry states that a 7-day auto-close timer started.

The separate **Mark Closed** action changes Current Stage to Closed and clears Next Action Due.

### Status after resolution

- **Met ✓** when elapsed time from case creation to `resolvedAt` is within target.
- **Late** when elapsed time exceeds target.
- The value displays **Met in [duration]** or **Late by [duration]**.

If the case is Closed but has no `resolvedAt`, the UI uses the current time as an approximation.

### Reopen behavior

Reopening changes Current Stage to **In Progress** and clears the browser’s local resolution panel data.

The current server update path does not clear the persisted `resolvedAt` or `solutionIdentifiedAt` timestamps. Therefore, reopening a previously resolved case does not restart its historical Solution Identified or Resolution SLA clocks.

### Auto-close caveat

The resolution workflow and log describe a “7-day auto-close timer,” and Next Action Due is set seven days ahead. In the current code reviewed for this document, no background scheduler was found that automatically changes Pending Resolution to Closed when that date arrives. Closure currently requires an explicit close action or another workflow that sets Closed.

---

## Creation-path comparison

| Field | Manual case creation | Email intake / triage |
|---|---|---|
| Priority | MEDIUM default; agent may change | MEDIUM suggestion; reviewer may change |
| Current Stage | New/Unassigned | New/Unassigned |
| Category | Agent selection; Other fallback | Keyword inference; reviewer may change |
| Assigned To (`owner`) | Creating agent default; agent may change | Reviewer selection; otherwise follows next-action assignee |
| Next Action By (`assignedTo`) | Creating agent default; agent may change | Reviewer/fallback routing; otherwise Unassigned |
| Next Action Due | Creation + First Response target | Creation + First Response target |
| First Response target/status | Derived after creation | Derived after creation |
| Solution target/status | Derived after creation | Derived after creation |
| Resolution target/status | Derived after creation | Derived after creation |

---

## Key implementation observations

1. **First Response is inferred, not recorded.**  
   There is no persisted first-response timestamp. Stage is used as a proxy.

2. **SLA indicators are calculations, not editable fields.**  
   Their targets come from Priority; their statuses come from timestamps, stage, and current time.

3. **Manual Next Action Due protection is not shared across sessions.**  
   The override flag is browser-side metadata, while the date itself is persisted.

4. **“Assigned To” and “Next Action By” are different person fields.**  
   The visible Assigned To control uses `owner`; the Next Action By person uses `assignedTo`.

5. **Resolution changes Category.**  
   The resolution root cause replaces the existing Category value.

6. **Reopening does not reset historical SLA timestamps.**  
   The original solution and resolution timestamps remain persisted.

7. **Pending Resolution has a seven-day due date but no confirmed background auto-close scheduler.**

8. **Waiting responsibility is represented by Next Action By, not Current Stage.**
   The two former waiting stages are retired. External email assigns the shared **Customer** marker; internal email and loop-ins assign the specific internal recipient. None of these events changes Current Stage or recalculates Next Action Due.

---

## Primary implementation references

- `artifacts/support-cockpit/src/components/CaseHeader.tsx`
  - Case Form controls and visible labels
- `artifacts/support-cockpit/src/components/SLAPillGroup.tsx`
  - SLA target/status display calculations
- `artifacts/support-cockpit/src/lib/sla-config.ts`
  - SLA durations by Priority
- `artifacts/support-cockpit/src/components/NewCaseModal.tsx`
  - Manual case creation defaults and selections
- `artifacts/support-cockpit/src/App.tsx`
  - Manual updates, automatic workflow events, and Next Action Due stage rules
- `artifacts/api-server/src/routes/cases.ts`
  - Case API creation defaults, updates, resolution, and aggregate SLA calculations
- `artifacts/api-server/src/lib/crm-d365db-cases.ts`
  - Persisted case creation/update rules and milestone timestamps
- `artifacts/api-server/src/lib/email-case-intake.ts`
  - Email intake defaults, category inference, and reviewed overrides
- `artifacts/api-server/src/lib/crm-techdesk-migrate.ts`
  - Database-level fallback defaults and normalization of retired waiting stages