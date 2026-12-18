# TechDesk Cockpit — Feature Reference

> **Audience:** Developers and product owners who need to understand the business rules, data flows, and implementation status of each feature in the Tech Support Agent Cockpit.
>
> **Last updated:** August 2026

---

## Table of Contents

1. [AI Summary](#1-ai-summary)
2. [Case Description](#2-case-description)
3. [SLA Tracking](#3-sla-tracking)
4. [Case Reassignment & Agent Directory](#4-case-reassignment--agent-directory)
5. [Stage / Status Lifecycle](#5-stage--status-lifecycle)
6. [Priority Scoring](#6-priority-scoring)
7. [Notification Rules](#7-notification-rules)
8. [Next Action Timestamp](#8-next-action-timestamp)
9. [Global Search](#9-global-search)
10. [New Case Modal — Account-Scoped Filtering & Similar Cases](#10-new-case-modal--account-scoped-filtering--similar-cases)
11. [Teams Chat & Loop-In — Case Log Persistence](#11-teams-chat--loop-in--case-log-persistence)
12. [Email Compose — Open in Outlook](#12-email-compose--open-in-outlook)
13. [Knowledge Base — Inline Search, Pin, Offline Queue](#13-knowledge-base--inline-search-pin-offline-queue)
14. [Case Log API](#14-case-log-api)
15. [Implementation Status Summary](#15-implementation-status-summary)

---

## 1. AI Summary

### What agents see
A read-only card in the **Summary** tab of the Case Workspace, labelled with a Sparkles icon. It displays a one-paragraph narrative describing the issue, the affected customer, and any relevant asset.

### How it is generated — current state
The text is **static template content**, not live AI output. Each of the 37 case templates in `demo-seed.ts` carries a hand-authored `aiSummary` sentence. At import time, three tokens are substituted:

| Token | Replaced with |
|---|---|
| `{accountName}` | Importing account's name from CRM |
| `{contactName}` | Matched contact's full name |
| `{assetName}` | Matched asset name / model |

The 8 built-in seed cases in `mock-data.ts` have their summaries written by hand. There is no LLM call, no API route, and no regenerate action.

### Key files
| File | Role |
|---|---|
| `src/lib/demo-seed.ts` | Template definitions (`TEMPLATES[]`) and `interp()` substitution |
| `src/lib/mock-data.ts` | Hand-authored summaries for seed cases |
| `src/components/SummaryTab.tsx` | Renders `caseData.aiSummary` (read-only) |

### Gap / upgrade path
The `aiSummary` field is a plain string on `CaseRecord`. Replacing static content with a live call to the Replit-managed OpenAI or Anthropic proxy requires: adding a `/api/ai/summary` route that accepts case + CRM context, wiring a "Regenerate" button in `SummaryTab`, and streaming the response into the field.

---

## 2. Case Description

### What agents see
A longer free-text block in the Summary tab, above the AI Summary card. Agents can edit it inline.

### How it is generated — current state
Authored the same way as the AI Summary: each case template in `demo-seed.ts` carries a `description` string, filled with the same `{accountName}/{contactName}/{assetName}` tokens. The description is editable by agents; edits are persisted to the API server via `PATCH /api/cases/:id`.

### Key files
| File | Role |
|---|---|
| `src/lib/demo-seed.ts` | Per-template `description` string |
| `src/components/SummaryTab.tsx` | Editable field; calls `onFieldChange` |
| `src/App.tsx` → `App.handleFieldChange()` | Merges edits and PATCHes server |

---

## 3. SLA Tracking

### The SLA value
Each case stores `slaSecondsRemaining: number` — the number of seconds until (or since, when negative) the SLA deadline. This value is set at case creation and **counts down in real time** on the client; it is not recalculated when an agent takes an action.

### Display thresholds

| Label | Condition | Where used |
|---|---|---|
| **Breached** (red) | `<= 0` | Queue cards, dashboard table, CaseHeader badge |
| **At-risk** (amber) | `> 0 && <= 1800` (30 min) | Supervisor dashboard KPI |
| **Next-hour table** | `> 0 && <= 3600` | Dashboard "SLA Breaches Within 1 Hour" table |
| **SLA Risk filter** | `< 7200` (2 h), excl. Closed | CaseQueue filter tab |

### Countdown mechanics
- `CaseQueueCard` runs a `setInterval` (1 second) that decrements a local copy of `slaSecondsRemaining`.
- `App.tsx` maintains a parallel `slaLiveRef` map for alert threshold tracking (also 1-second tick).
- Countdown **pauses** only when `status === "Closed"` or `status === "Pending Resolution"`.
- No server-side recalculation occurs. Stored values are fixed at creation time.

### Actions that affect SLA display (but not the stored value)
| Action | Effect on SLA display |
|---|---|
| Set status → Closed | Countdown pauses; breach styling hidden |
| Set status → Pending Resolution | Countdown pauses |
| Reopen (→ In Progress) | Countdown resumes from wherever it is |
| Any other action | No effect on SLA value |

### Demo seed distribution
| Bucket | `slaSecondsRemaining` range | Count |
|---|---|---|
| Breaching | −1 to −3 600 (already past deadline) | 3 |
| At-risk | 1 to 1 800 (within 30 min) | 7 |
| Healthy | 1 801 to 5 days | 25 |
| Closed | 1 to 2 days (moot — Closed cases excluded from KPIs) | 10 |

### Key files
| File | Role |
|---|---|
| `src/lib/types.ts` | `CaseRecord.slaSecondsRemaining` field definition |
| `src/lib/demo-seed.ts` lines 361–369 | SLA value generation |
| `src/components/CaseQueueCard.tsx` lines 69–96 | Client-side countdown and breach styling |
| `src/App.tsx` lines 197–265 | Live ref tracking and alert tick |
| `src/components/SupervisorDashboard.tsx` lines 51–79 | KPI threshold queries |
| `src/pages/Dashboard.tsx` lines 136–211 | "Breaches Within 1 Hour" table |

---

## 4. Case Reassignment & Agent Directory

### Agent directory source — current state

The list of available agents (shown in owner/assignee pickers, Teams recipient search, and the SummaryTab) is sourced **live from the Dynamics 365 PostgreSQL database** via the `/api/directory/users` endpoint.

**Query:** `SELECT * FROM crm.systemuser WHERE isdisabled = false AND isintegrationuser = false AND islicensed = true AND fullname NOT LIKE '#%'`

The result is cached server-side for **5 minutes**. Microsoft Graph is used as a fallback only if the D365 database pool is unavailable. If both fail, an empty list is returned (pickers show no suggestions; agents can still type free-form names).

> **Previous state:** The pickers used a hardcoded `mockAgents[]` array from `mock-data.ts`. This has been fully replaced by the live D365 `systemuser` query. The mock array is retained only for demo-seed case generation.

### Guest UPN handling
Azure AD guest user UPNs contain `#EXT#` and fail Zod `.email()` validation. The `emailOrNull()` helper in `directory-store.ts` strips these before schema parsing — they are included in the directory with a null email rather than excluded.

### Manual reassignment
Agents use the **Reassign** control in the Case Header. Flow:

1. Agent clicks the owner or assignee picker.
2. Picker shows all agents from the live D365 directory (excluding current assignee).
3. Agent selects a new owner and optionally types a reason note.
4. On confirm: `App.handleReassign()` updates state, PATCHes the server, and appends a log entry. The reason note appears in the success toast but is **not persisted to the case log**.

### Automatic reassignment — generation time only
When demo cases are generated from a CSV import, `generateDemoCases()` assigns agents automatically:

- A weighted pool is built from `mockAgents`.
- The logged-in agent receives **3× weight** so the "Mine" filter always has content.
- Cases with status `New/Unassigned` always get `owner: "Unassigned"` regardless of the draw.

There is **no runtime auto-routing** — no round-robin, no escalation-triggered reassignment, no rules engine.

### Key files
| File | Role |
|---|---|
| `artifacts/api-server/src/lib/directory-store.ts` | Live D365 `systemuser` query, 5-min cache, Graph fallback, `emailOrNull()` |
| `artifacts/api-server/src/lib/d365crm-db.ts` | `listSystemUsers()` — DB query + `SystemUserRow` interface |
| `artifacts/api-server/src/routes/directory.ts` | `GET /api/directory/users` endpoint |
| `src/components/SummaryTab.tsx` | Consumes `useListDirectoryUsers` for agent name lists |
| `src/components/TeamsChat.tsx` | Consumes `useListDirectoryUsers` for recipient search |
| `src/App.tsx` → `handleReassign()` | State update, server PATCH, log append |

---

## 5. Stage / Status Lifecycle

### Available statuses
```
New/Unassigned → Assigned → In Progress → Solution Identified
                                        → Pending Resolution → Closed
```

All seven values are a TypeScript union in `src/lib/types.ts`.

### How status is set

| Trigger | Resulting status | Persisted? |
|---|---|---|
| Manual picker in CaseHeader | Any of the 7 values | ✅ Server PATCH |
| Teams loop-in to department | Stage unchanged; Next Action By updated | ✅ |
| Dependency resolution (internal) | Configurable (supplied by caller) | ✅ |
| Resolution confirmation button | `Pending Resolution` | ✅ |
| Close action | `Closed` | ✅ |
| Reopen action | `In Progress` (clears resolution data) | ✅ |

### Status-driven UI behaviour
| Status | Effect |
|---|---|
| `New/Unassigned` | Queue card shows grey badge |
| Active internal dependency | Internal Dependency Banner shown in workspace header |
| `Pending Resolution` | Yellow banner shown in workspace; SLA countdown pauses |
| `Closed` | SLA countdown pauses; breach styling hidden; workspace becomes read-only; reopen button shown |

### Key files
| File | Role |
|---|---|
| `src/lib/types.ts` lines 2–9 | Status union type |
| `src/components/CaseHeader.tsx` | Status picker dropdown |
| `src/App.tsx` lines 338–573 | `updateStatus()` and all status-setting action handlers |
| `src/components/CaseWorkspace.tsx` lines 124–193 | Pending/Closed banner and mode logic |
| `src/components/InternalDependencyBanner.tsx` | Active hand-off display and mark-resolved |

---

## 6. Priority Scoring

### Formula
Each case receives a **composite score (0–100)** used to sort the queue. Higher = more urgent.

| Component | Max points | Calculation |
|---|---|---|
| **SLA urgency** | 40 | 40 pts if breached (`<= 0`); scales linearly to 0 at ≥ 7 days remaining |
| **Priority tier** | 40 | CRITICAL = 40, HIGH = 30, MEDIUM = 20, LOW = 10 |
| **Status urgency** | 20 | `New/Unassigned` = 20, `Assigned` = 15, `In Progress` = 10, waiting states = 5, `Pending Resolution` = 2 |

### Queue ordering
1. Breached cases (SLA ≤ 0, status ≠ Closed) float to the **top**, sorted by score descending.
2. All other cases follow, also sorted by score, but **manual drag-reorder overrides** the score sort for non-breached cases.

### Key files
| File | Role |
|---|---|
| `src/lib/scoring.ts` | `scoreCase()` — full formula |
| `src/components/CaseQueue.tsx` lines 153–189 | Breach split + score sort + manual order |

---

## 7. Notification Rules

### Trigger condition
Every second, `App.tsx` checks every non-Closed case. When **all three** conditions are met, a notification fires:

1. `slaSecondsRemaining <= 1800` (within 30 minutes of breach, or already breached)
2. Status ≠ `Closed`
3. Case ID not already in `notifiedCasesRef` (deduplication Set, persisted in `sessionStorage`)

### Notification content
| SLA state | Toast message |
|---|---|
| Already breached (`<= 0`) | `"SLA already breached"` |
| Imminent (`> 0 && <= 1800`) | `"SLA breach in < 30 minutes"` |

### Deduplication
`notifiedCasesRef` is backed by `sessionStorage` so it survives hot-module reloads (HMR) within a browser session. Each case fires at most once per session. Dismissing a toast removes it from the visible list but leaves the Set entry intact — the notification will not re-fire on the same case in the same browser session.

### Scope
- ✅ In-app toast banners and notification panel only
- ❌ No email, Teams, webhook, or push notifications

### Key files
| File | Role |
|---|---|
| `src/App.tsx` lines 197–283 | `slaLiveRef` tick, threshold check, toast dispatch, dismiss handler |
| `src/components/NotificationPanel.tsx` | Notification list, mark-read, dismiss-all |

---

## 8. Next Action Timestamp

### What agents see
A datetime field labelled **"Next Action By"** in the Summary tab. It shows when the agent should next act on the case.

### How it is set
| Source | How |
|---|---|
| Demo generation | Random datetime 1–5 days ahead, between 09:00–16:00 local time |
| Seed mock cases | Hand-authored fixed datetimes in `mock-data.ts` |
| Agent edit | Inline datetime picker in SummaryTab; stored in local `fieldEdits` state |

### Persistence — current state
⚠️ **Next Action By edits are local-session only.** `App.handleFieldChange()` merges the value into `fieldEdits` state but does **not** PATCH the server for this field. The value is lost on page refresh.

### No automation
There is no countdown display, no alert when the timestamp passes, and no status change triggered by it. It is purely informational.

### Key files
| File | Role |
|---|---|
| `src/lib/types.ts` | `CaseRecord.nextActionBy` and `CaseFieldEdits` |
| `src/components/SummaryTab.tsx` | Display and edit field |
| `src/App.tsx` → `handleFieldChange()` | Does not PATCH server for this field |

---

## 9. Global Search

### What agents see
A full-screen overlay opened by **`Cmd+K`** (Mac) / **`Ctrl+K`** (Windows) or the **Search… ⌘K** button in the NavBar. Results appear grouped by entity type as the agent types.

### How it works
Search is **entirely client-side** — no API call is made. The cockpit already holds all CRM accounts, contacts, assets, and cases in memory (loaded at boot). `GlobalSearch.tsx` filters these four datasets simultaneously using `searchCases()` (from `src/lib/crm.ts`) and string matching on name/ID fields.

| Group | Matched fields | Max results shown |
|---|---|---|
| Cases | Case ID, title, customer name, contact name | 5 |
| Accounts | Account name | 5 |
| Contacts | Contact full name, phone | 5 |
| Assets | Asset name, serial number | 5 |

### Keyboard navigation
| Key | Action |
|---|---|
| `↑` / `↓` | Move between results |
| `Enter` | Activate highlighted result |
| `Esc` | Close the overlay |

### Result actions
| Result type | Action |
|---|---|
| Case | Opens the case in the workspace immediately |
| Account | Opens New Case modal with Account pre-filled |
| Contact | Opens New Case modal with Contact pre-filled |
| Asset | Opens New Case modal with Asset pre-filled |

### State wiring
`App.tsx` owns `showGlobalSearch` and `newCasePrefill` state. `GlobalSearch` calls `onSelectCase` (opens workspace) or `onNewCaseFromRecord` (sets `newCasePrefill` and opens `NewCaseModal`). `NewCaseModal` receives `initialAccount`, `initialContact`, and `initialAsset` props; prefill is cleared when the modal closes.

### Key files
| File | Role |
|---|---|
| `src/components/GlobalSearch.tsx` | Overlay UI, grouped results, keyboard nav |
| `src/lib/crm.ts` → `searchCases()` | Case text matching |
| `src/components/NavBar.tsx` | Search button, `onOpenSearch` prop |
| `src/App.tsx` | `showGlobalSearch`, `newCasePrefill`, `Cmd+K` listener |

---

## 10. New Case Modal — Account-Scoped Filtering & Similar Cases

### Contact / Asset scoping by account

When an Account is selected in the New Case form:
- The Contact picker immediately shows **all contacts belonging to that account** — no minimum query length required.
- The Asset picker immediately shows **all assets belonging to that account** — no minimum query length required.

Without an account selection, at least **1 character** must be typed before results appear (to avoid showing thousands of unfiltered records).

Technically: `contactResults` and `assetResults` are derived from an empty query string when an account is selected. The `matches()` function in the CRM store treats an empty query as match-all, returning all records for the scoped account.

### Similar case suggestions

As the agent types the case description (fires after **3+ characters**, debounced 400ms), the form calls:

```
GET /api/cases/suggest?q={description}&category={selectedCategory}
```

The server queries PostgreSQL using ILIKE on case `title`, `description`, and `category`, then joins `crm.techdesk_case_log` to include any Teams chat summary logged on those cases. Up to **5 suggestions** are returned.

Each suggestion card shows:
- Case ID and title
- Status and category badges
- Teams chat summary excerpt (if one exists in the log)

Clicking a suggestion opens that case in the workspace. The suggestion panel is hidden when the description is empty or fewer than 3 characters.

### Key files
| File | Role |
|---|---|
| `src/components/NewCaseModal.tsx` | Form, account-scoped picker logic, suggestion panel, prefill props |
| `artifacts/api-server/src/routes/cases.ts` | `GET /cases/suggest` route (placed before `/:caseId`) |
| `artifacts/api-server/src/lib/crm-d365db-cases.ts` → `searchSimilarCases()` | PostgreSQL ILIKE + log join |
| `artifacts/api-server/src/lib/case-store.ts` → `findSimilarCases()` | Wrapper |
| `lib/api-client-react/src/generated/api.ts` | `useGetCaseSuggestions` hook |

---

## 11. Teams Chat & Loop-In — Case Log Persistence

### Teams chat panel
The Teams mode in the Context Panel shows a case-scoped chat thread. Agents can:
- View and send messages (via Microsoft Graph when LIVE, mock when DEMO)
- Search for recipients from the live D365 agent directory

### Loop-in (department hand-off)
When an agent clicks **Loop in department** and sends a message to an internal team:

1. A Teams notification is sent to the selected department.
2. A `teams` type log entry is written to `crm.techdesk_case_log` via `POST /api/cases/:caseId/log`:
   ```json
   {
     "type": "teams",
     "actor": "<agent display name from D365 directory>",
     "timestamp": "<ISO 8601>",
     "description": "Looped in [Department]: [message text]"
   }
   ```
3. Next Action By is set to the selected internal recipient; case status is unchanged.
4. An Internal Dependency record is created, surfacing the **Internal Dependency Banner** in the workspace header.

### Actor name resolution
The `agentName` prop flows from the logged-in user's display name down through `App → ContextPanel → TeamsChat`. This ensures the actor recorded in the case log matches the agent's real D365 display name, not a placeholder.

### Mark dependency resolved
Clicking **Mark Resolved** in the Internal Dependency Banner:
- Clears the internal dependency record
- Sets status back to **In Progress**
- Appends a resolution log entry

### Key files
| File | Role |
|---|---|
| `src/components/TeamsChat.tsx` | Chat UI, loop-in handler, `useCreateCaseLog` call |
| `src/components/ContextPanel.tsx` | Passes `agentName` prop to TeamsChat |
| `src/components/InternalDependencyBanner.tsx` | Banner display and mark-resolved |
| `artifacts/api-server/src/routes/cases.ts` | `POST /cases/:caseId/log` route |
| `artifacts/api-server/src/lib/crm-d365db-cases.ts` → `insertCaseLog()` | DB INSERT |

---

## 12. Email Compose — Open in Outlook

### What agents see
A button labelled **Open in Outlook** in the email compose pane footer.

### Previous behaviour (stub)
Previously, clicking the button fired a toast notification (`"Opening in Outlook..."`) and did nothing else — no email was opened.

### Current behaviour
`handleOpenOutlook()` builds a `mailto:` URI from the **live compose state** at the moment of click:

| Compose field | Maps to `mailto:` parameter |
|---|---|
| To addresses | `mailto:address1,address2` |
| CC addresses | `&cc=address1,address2` |
| BCC addresses | `&bcc=address1,address2` |
| Subject | `&subject=RE: [CASE-ID] Title` |
| Body (current draft) | `&body=...` |

The URI is opened via `window.open(mailtoUrl)`. The operating system hands it to the default mail client (Outlook Desktop on most corporate machines). If no default is set, the browser prompts the user to choose one.

**Scope:** This action does not send email through the cockpit. It is a hand-off to the local mail client for scenarios requiring Outlook-specific features (file attachments, rich formatting, signatures).

### Key files
| File | Role |
|---|---|
| `src/components/EmailComposePane.tsx` → `handleOpenOutlook()` | Builds and opens `mailto:` URI |

---

## 13. Knowledge Base — Inline Search, Pin, Offline Queue

### KB search (context panel)
The KB mode in the context panel allows agents to search the SharePoint-backed KB by keyword. The case title is pre-filled as the initial query. Results show title, category, root-cause badge, summary, and step count.

### Use This Solution
Clicking **Use This Solution** on a KB article:
1. Pre-fills the Resolution Panel with the article's resolution type, root cause, summary, and steps.
2. Auto-opens the Resolution Panel.
3. The agent may edit the pre-filled fields before confirming.
4. Dismissing the panel clears the prefill (BR-14).

### Pin Article
Clicking **Pin Article** adds the article to the **Pinned Article Strip** — a bar shown below the case header while the agent works through the steps. Multiple articles can be pinned simultaneously. Each pinned article can be expanded (inline preview) or dismissed (X button).

### KB write offline queue
When a resolution is confirmed with **Save to KB** checked and SharePoint is unavailable:
1. The article JSON is written to `sessionStorage` under a queue key.
2. A yellow warning banner appears in the workspace.
3. On next page load, the queue is retried automatically (mount effect in `App.tsx`).
4. The agent can also click **Retry now** in the banner.
5. Stale queue entries (e.g. case closed long ago) show a warning and can be dismissed individually.

The queue survives browser refreshes but not logout (sessionStorage is cleared on session end).

### Key files
| File | Role |
|---|---|
| `src/components/KbSearchPanel.tsx` | Context panel KB search, Use This Solution, Pin |
| `src/components/KnowledgeBase.tsx` | KB article list, root-cause badges |
| `src/components/PinnedArticleStrip.tsx` | Pinned article display strip |
| `src/components/ResolutionPanel.tsx` | Receives KB prefill; validation and save-to-KB |
| `src/lib/kbQueue.ts` | sessionStorage queue read/write/retry/dismiss logic |
| `src/App.tsx` lines 544–622 | Queue retry on mount, banner state |

---

## 14. Case Log API

### Overview
The case log is the single append-only audit trail for every event on a case. It is stored in `crm.techdesk_case_log` in the D365 PostgreSQL database.

### Endpoints

#### `GET /api/cases/:caseId/log`
Returns all log entries for a case, ordered by `timestamp` ascending. Merges server DB entries with any locally seeded entries for demo cases.

**Response schema:**
```typescript
{
  entries: Array<{
    id: string
    caseId: string
    type: "note" | "call" | "email" | "teams" | "system" | "status_change" | "created"
    actor: string        // display name of the agent or "System"
    timestamp: string    // ISO 8601
    description: string
  }>
}
```

#### `POST /api/cases/:caseId/log`
Appends a new log entry. Called by: Teams loop-in handler, email send handler, note-add in Log tab.

**Request body (`CreateCaseLogInput`):**
```typescript
{
  type: "note" | "call" | "email" | "teams" | "system" | "status_change" | "created"
  actor: string
  timestamp: string  // ISO 8601
  description: string
}
```

**Route ordering note:** The `POST /cases/suggest` route is registered **before** `GET /cases/:caseId` in Express to prevent `"suggest"` being interpreted as a case ID.

### Log entry types

| Type | When created | Actor |
|---|---|---|
| `created` | Case first created | System |
| `status_change` | Any status transition | Agent display name |
| `note` | Agent adds a note in Log tab | Agent display name |
| `email` | Email sent via compose pane | Agent display name |
| `teams` | Teams message sent or loop-in fired | Agent display name (from D365 directory) |
| `call` | (Future) Call completed | Agent display name |
| `system` | System-generated events | `"System"` |

### Key files
| File | Role |
|---|---|
| `artifacts/api-server/src/routes/cases.ts` | `GET/POST /cases/:caseId/log` routes |
| `artifacts/api-server/src/lib/crm-d365db-cases.ts` | `insertCaseLog()`, `searchSimilarCases()` |
| `artifacts/api-server/src/lib/case-store.ts` | `addCaseLog()`, `findSimilarCases()` wrappers |
| `lib/api-zod/src/generated/types/createCaseLogInput.ts` | Zod schema + TypeScript type |
| `lib/api-client-react/src/generated/api.ts` | `useCreateCaseLog`, `useGetCaseSuggestions` hooks |

---

## 15. Implementation Status Summary

| Feature | Status | Notes |
|---|---|---|
| SLA countdown | ✅ Live, client-side | Not server-recalculated on case actions |
| Priority scoring | ✅ Formula-driven | Drives queue sort order |
| Status lifecycle | ✅ All 7 stages, server-persisted | |
| Case reassignment | ✅ Manual, server-persisted | Reason note not persisted to log |
| Agent directory | ✅ Live from D365 `systemuser` | 5-min cache; Graph fallback |
| SLA notifications | ✅ In-app toast + panel, deduped per session (sessionStorage) | No external alerts |
| AI Summary | ⚠️ Static templates only | No LLM integration yet |
| Case Description | ✅ Editable, server-persisted | Initial content from templates |
| Next Action By | ⚠️ Local-session only | Not server-persisted; no alerts when due |
| Auto-reassignment | ⚠️ Generation-time only | No runtime routing rules |
| Global Search | ✅ Client-side, all entities | Cases, Accounts, Contacts, Assets; Cmd+K |
| New Case — account scoping | ✅ Contact/asset filtered by account | Empty query = show all for account |
| Similar case suggestions | ✅ DB ILIKE + Teams log join | Fires at 3+ chars, debounced |
| Teams loop-in → case log | ✅ Persisted to DB, real actor name | `POST /api/cases/:caseId/log` |
| Open in Outlook | ✅ Full `mailto:` URI from compose state | Replaced non-functional stub |
| KB inline search + pin | ✅ SharePoint LIVE / mock DEMO | Cmd+K or KB button |
| KB Use This Solution | ✅ Pre-fills resolution panel | Agent can edit before confirming |
| KB offline write queue | ✅ sessionStorage retry on mount | Manual retry also available |
| Case log API | ✅ GET + POST, append-only, D365 DB | All event types supported |

---

*This document reflects the codebase as of August 2026. Cross-reference `documents/data-model.md` for the canonical data model, `src/lib/scoring.ts` for the live scoring formula, and `documents/api-reference.md` for the full REST API surface.*
