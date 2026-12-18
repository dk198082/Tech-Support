---
name: Next Action By auto-set
description: Stage-rule driven auto-population of Next Action By; manual override tracking; how to propagate type changes to cockpit.
---

## The rule

`stageNextActionBy(status, slaSecondsRemaining)` in `App.tsx` returns the default datetime-local string (or null = no-op):

| Status | Default |
|---|---|
| In Progress | current SLA deadline |
| New / Solution Identified | no change |
| Pending Resolution | +7 calendar days |
| Closed | "" (clear) |
| All others | null (don't touch) |

Customer-email handoffs have their own 48-elapsed-hour response rule, independent of stage defaults; see [Waiting assignment without waiting stages](waiting-assignment-without-stages.md).

## Override guard

`CaseFieldEdits.nextActionByIsManual?: boolean`

- Auto-set (`applyStageNextAction`) skips if `nextActionByIsManual === true`
- Agent editing the DateTimeField → `handleFieldChange` sets `nextActionByIsManual: true`
- "Reset" button → `handleResetNextActionBy` ignores the flag and forces `nextActionByIsManual: false`
- SummaryTab shows a green "Auto" badge when not manual; a "↺ Reset" link when manual

## Persistence

`nextActionBy` flows through `PATCH /api/cases/:id` → `patchCase()` → `next_action_by` column → response.

## Combined person and date control

The user-facing `Next Action By` field combines the responsible person picker with the editable date/time. Keep the legacy assignment value for persistence, queue semantics, and send automation, but do not show it as a separate `Assigned To` field or duplicate it in case summaries.

**Why:** Agents experienced the separate assignment field and the old Who/What lines as redundant views of the same next-action responsibility.

**How to apply:** Manual person changes continue through assignment persistence; successful email sends and Teams handoffs continue updating that person automatically. Preserve the date's stage defaults, manual-override guard, Auto badge, and Reset action.

## New case responsibility defaults

In the New Case form, the Assigned to User selection initializes and continues to drive the Next Action By person until the agent manually changes the latter. Once overridden, later assignment changes must not replace the chosen next-action person; an explicit reset may restore synchronization.

**Why:** Most new cases start with the same owner and next-action person, but handoffs and supervisory workflows need those responsibilities to diverge deliberately.

**How to apply:** Persist the assigned user through the case owner field and the next-action person through the assignment field.

## New case due-date default

Every newly created case starts with Next Action Due equal to its First Response Target deadline, including manual creation and reviewed email intake.

**Why:** New/Unassigned cases still require an immediate response commitment; leaving the due date blank disconnects the work queue from the first-response SLA.

**How to apply:** Derive the deadline from the creation timestamp plus the selected priority's first-response duration, persist it during the atomic case insert, and mirror it in the client-side case object shown before refetch.

## Critical: rebuilding types after schema changes

The cockpit uses TypeScript **project references** — it resolves `@workspace/api-client-react` types from `lib/api-client-react/dist/*.d.ts`, **not** from source.

After editing any type in `lib/api-client-react/src/` or `lib/api-zod/src/` you must also:
1. Update `lib/api-client-react/src/generated/api.schemas.ts` (the interface)
2. Update `lib/api-zod/src/generated/types/<schema>.ts` (the interface)
3. Run `cd lib/api-client-react && pnpm exec tsc --build` to regenerate `dist/*.d.ts`

Without step 3 the cockpit typecheck will report the old type even though source is correct.

**Why:** The cockpit `tsconfig.json` lists `lib/api-client-react` as a `references` entry with `composite: true`, so TypeScript reads the pre-compiled declarations from `outDir: "dist"`.
