# @workspace/case-companion-ui

Host-neutral TechDesk case companion controls shared by the Outlook add-in and the future Teams app.
No fetching, no host (Office/Teams) APIs: hosts pass `onSave` and own auth/navigation.

Exports: `QuickCaseUpdate`, `CASE_RESPONSIBILITY_PEOPLE`, `classifyAssignee`, `assigneeLabel`,
date helpers (`parseCaseTimestamp`, `isoToLocalInput`, `localInputToIso`, ...).

## Host contract
- `onSave(payload)` POSTs the quick-update route and resolves, or rejects with `{ status, message }`.
  409 keeps all input and shows a conflict banner. `expected*` fields echo the raw server values.
- Choosing Customer persists `Waiting on Customer` (CUSTOMER_MARKER); existing `Customer` and legacy values are retained verbatim; `customerName` is display-only.
- An unchanged due date is sent back as the raw stored `nextActionBy` (never re-formatted).

## CSS contract (host must define)
Tailwind v4 host must scan this package: `@source "<path>/lib/case-companion-ui/src";`
Classes: `td-label`, `td-input`, `td-btn`, `td-btn-primary`, `td-btn-ghost`, `td-chip`, `td-rise`.
CSS variables (space-separated HSL): `--foreground --muted --muted-foreground --border --input --ring
--primary --accent --accent-foreground --destructive --sidebar --sidebar-foreground --radius`.
See `artifacts/outlook-addin/src/index.css` (`@layer components`) for the reference implementation.
