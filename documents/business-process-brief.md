# Business & Process Brief
## Tech Support Agent Cockpit

*Comprehensive reference — problem statement, process flows, all features, business rules, and user training guide*

---

## Table of Contents

1. [Problem We're Solving](#1-problem-were-solving)
2. [Who Uses It](#2-who-uses-it)
3. [Current (Before) Process](#3-current-before-process)
4. [Pain Points](#4-pain-points)
5. [Desired Outcomes / Critical Success Factors](#5-desired-outcomes--critical-success-factors)
6. [Major Process Stages](#6-major-process-stages)
7. [Major Decisions](#7-major-decisions)
8. [Key Business Rules](#8-key-business-rules)
9. [Integration Architecture](#9-integration-architecture)
10. [Complete App Flow & Feature Reference — User Training Guide](#10-complete-app-flow--feature-reference--user-training-guide)

---

## 1. Problem We're Solving

Technical support teams work across three or more disconnected systems simultaneously — a CRM for customer identity, an email client for customer communication, a chat tool (Teams) for internal collaboration, and a separate knowledge base for known solutions. Switching between these systems during a live support engagement fragments the agent's attention, slows case resolution, risks data-entry errors, and makes it hard to enforce consistent process (SLA tracking, resolution quality, KB reuse). There is no single workspace that surfaces all of these in context, tied to the case in front of the agent.

---

## 2. Who Uses It

| User | Role |
|---|---|
| **Tier 1 / Tier 2 Support Agent** | Primary user. Works the case queue, communicates with customers, resolves issues. |
| **Support Team Lead / Supervisor** | Monitors queue health, reassigns cases, reviews resolution quality via the Dashboard. |
| **Internal Subject-Matter Expert (dept)** | Receives hand-off requests from agents; tracked as an Internal Dependency on the case. |
| **Customer** | Indirect — receives outbound emails and resolution confirmations generated inside the cockpit. |

---

## 3. Current (Before) Process

1. Agent opens the CRM to look up the customer, contact, and asset.
2. Agent opens the email client to read inbound messages and compose replies.
3. Agent opens Teams to consult a colleague or loop in another department.
4. Agent opens a separate KB wiki or SharePoint site to search for known fixes.
5. Agent manually copies case notes into a ticket system and sets status/priority by hand.
6. On resolution, agent writes a freeform note; KB article creation is optional and unstructured.
7. SLA timers are tracked in a spreadsheet or ticket system with no ambient visibility during the work session.

---

## 4. Pain Points

| # | Pain Point |
|---|---|
| P1 | **Context switching** — agents jump between 4+ tools, losing focus and time on every switch. |
| P2 | **No ambient SLA visibility** — breach risk is invisible until it is too late to act. |
| P3 | **Inconsistent resolution quality** — no structured template for root cause, steps, or fix type. |
| P4 | **Knowledge loss** — most resolutions are never captured as reusable articles; the same issue is diagnosed repeatedly. |
| P5 | **CRM data is re-entered** — customer name, contact, phone, and asset are transcribed by hand into case notes. |
| P6 | **No hand-off tracking** — escalations to other departments are informal; nobody knows if they were actioned. |
| P7 | **Email and case are siloed** — email threads live in the mail client with no awareness of the underlying case. |
| P8 | **Stale KB** — even when articles exist, agents can't search them in context without switching to SharePoint. |
| P9 | **Past case knowledge is invisible** — agents re-diagnose issues already solved in previous cases. |
| P10 | **Finding a case requires knowing its ID** — no cross-entity search across cases, contacts, accounts, and assets. |

---

## 5. Desired Outcomes / Critical Success Factors

| CSF | Observable Outcome |
|---|---|
| **Single-workspace resolution** | Agents complete an entire case — lookup, comms, collaboration, resolution, KB save — without leaving the cockpit. |
| **Consistent resolution structure** | Every closed case has a typed root cause, a plain-language summary, and numbered steps; KB creation is one click from the resolution form. |
| **Live SLA awareness** | Queue cards and the workspace header show countdown timers; critical cases surface to the top automatically. |
| **CRM as reference, not friction** | Customer name, contact, phone, and asset resolve from a single ID lookup; agents never re-enter CRM data. |
| **Auditable case history** | Every status change, note, call, email, Teams loop-in, and reassignment appends to an immutable log visible in the Log tab. |
| **Reliable KB reach** | Agents search the SharePoint-backed KB inline, preview articles, and pin one to the workspace while they follow its steps. |
| **Internal hand-offs are tracked** | A dependency on another department is logged on the case, updates Next Action By, and is visible to supervisors without changing case stage. |
| **Similar past cases surface automatically** | When creating a new case, agents see up to 5 similar past cases with their Teams chat summaries, preventing repeat diagnosis. |
| **Global search across all entities** | Agents find any case, account, contact, or asset from a single search overlay, and can launch a pre-filled new case from any result. |
| **Configurable integrations without code changes** | Teams, email, Dynamics 365, SharePoint KB, and CRM connections are toggled via credentials; mocks keep the cockpit usable without them. |

---

## 6. Major Process Stages

```
[ Case Arrives ]
      │
      ▼
[ Triage & Assign ]           Agent reviews queue, sets priority, assigns to self or colleague.
      │                        SLA timer starts; status → Assigned.
      ▼
[ Investigate ]                Agent reads CRM context (account, contact, asset), reviews
      │                        email thread, opens the inline KB search panel (context panel
      │                        or Cmd+K) pre-filled with the case title, and pins a known
      │                        article to the workspace if a match is found.
      │                        Similar past cases (with Teams chat summaries) are suggested
      │                        in the New Case form to surface prior resolutions.
      ▼
[ Communicate & Collaborate ]  Agent replies to customer via email (compose, send, open in
      │                        Outlook); consults colleague via Teams; logs a hand-off to an
      │                        internal department (loop-in creates a case log entry and
      │                        updates Next Action By without changing case status).
      ▼
[ Work & Update ]              Agent updates description/notes, records activity as log entries,
      │                        and advances the case through its lifecycle stages.
      ▼
[ Resolve ]                    Agent confirms resolution type, root cause, summary, and fix
      │                        steps. Chooses whether to send a resolution email and/or save
      │                        a KB article. Status → Pending Resolution → Closed.
      ▼
[ Knowledge Capture ]          If "Save to KB" selected, article is pushed to SharePoint.
                               Article is immediately searchable and pinnable in future cases.
```

---

## 7. Major Decisions

| Decision | Rationale |
|---|---|
| **CRM is read-only reference data** | The CRM stays the system of record for customer identity. The cockpit stores only CRM IDs — never display fields — preventing drift and duplication. |
| **CSV import as anti-corruption layer** | Real CRM exports load via a validated CSV pipeline that preserves opaque IDs, maps field aliases, normalises phone numbers, and rejects bad rows loudly — decoupling the cockpit from any specific CRM schema. |
| **D365 PostgreSQL as primary agent directory** | The agent/owner directory is sourced directly from the `crm.systemuser` D365 PostgreSQL table (filtered to licensed, active, non-integration users), cached 5 minutes server-side. Microsoft Graph is a fallback only. This avoids Graph `User.Read.All` permission requirements and keeps directory data consistent with the CRM. |
| **In-memory mocks with live provider seams** | All integrations default to mocks and activate live providers only when credentials are present, keeping the cockpit fully functional in development and demo environments. The NavBar surfaces this state as a per-service DEMO / LIVE / LIVE ⚠ badge so agents can tell at a glance which channels are live. |
| **Append-only case log** | No log entry is ever edited or deleted. Every action creates a new entry, giving a complete and trustworthy audit trail. Stored in `crm.techdesk_case_log`. |
| **Teams loop-in persists to case log** | When an agent loops in a teammate via Teams, the cockpit writes a `teams` type log entry (actor, timestamp, description) to the case log via `POST /api/cases/:caseId/log`. This makes inter-team collaboration visible in the case timeline. |
| **Resolution is a structured form, not a free-text note** | Root cause is a controlled enum; summary and steps are required fields. This enforces data quality and enables one-click KB article generation. |
| **KB articles are denormalised copies** | KB entries are stored as independent records (not linked to live case state) so they survive case archival and can be served without case context. |
| **KB write failures are queued, not dropped** | If SharePoint is unavailable at save time, the article is held in a sessionStorage retry queue, retried automatically on next load and manually on demand. |
| **Similar case suggestions use DB-side ILIKE** | `GET /api/cases/suggest` queries PostgreSQL with ILIKE on title, category, and description, joining `techdesk_case_log` for Teams chat summaries. Results (up to 5) are shown in the New Case modal as the agent types a description. |
| **Global search is client-side** | All CRM accounts, contacts, assets, and cases are already loaded into the cockpit's in-memory store. Global search filters these in the browser (no extra API round-trip), grouped by entity type, max 5 per group. |
| **Three-column layout** | Queue → Case workspace → Context panel reflects the natural agent mental model: "what's next → what I'm doing → what I need to know." |

---

## 8. Key Business Rules

| Rule | Detail |
|---|---|
| **BR-01** | A case must have an Account and a Contact. Asset is optional. |
| **BR-02** | CRM record IDs are stored and referenced verbatim; the cockpit never parses, generates, or interprets them. |
| **BR-03** | A CSV import with zero valid accounts is rejected (HTTP 400); the previous CRM dataset stays active. |
| **BR-04** | Rows with duplicate IDs within a single import are flagged with row number and reason, and excluded. |
| **BR-05** | Log entries are append-only — no entry is modified or deleted after creation. |
| **BR-06** | A case can only reach Closed status after a Resolution record is confirmed (type + root cause + summary + steps). |
| **BR-07** | KB article creation requires explicit opt-in ("Save to KB") during resolution; articles are never created automatically. |
| **BR-08** | Queue order is driven by computed SLA risk score; CRITICAL cases always rank above HIGH, etc. |
| **BR-09** | Logging a department hand-off (Teams loop-in) updates Next Action By and creates a case log entry with the actor's real display name without changing case status. |
| **BR-10** | In-progress case edits are agent-scoped and must not persist across logout or account switch. |
| **BR-11** | When the KB SharePoint list exceeds 200 items, the API must follow `@odata.nextLink` until all articles are fetched. |
| **BR-12** | If SharePoint is unavailable at save time, the KB article is held in a sessionStorage retry queue; the queue is retried automatically on the next page load and can also be triggered manually without reloading. |
| **BR-13** | The NavBar shows a DEMO / LIVE / LIVE ⚠ badge independently for each integration service (Email, Teams, SharePoint KB, CRM). A degraded service shows LIVE ⚠ without affecting other badges; DEMO means credentials are absent and the mock provider is active. |
| **BR-14** | Selecting "Use This Solution" from a KB article pre-fills the resolution panel (type, root cause, summary, and steps) and auto-opens it. The agent may edit the pre-filled fields before confirming; dismissing the panel clears the prefill. |
| **BR-15** | When an account is selected in the New Case form, the Contact and Asset pickers immediately show all records scoped to that account (no minimum query length required). Without an account selection, at least 1 character must be typed before results appear. |
| **BR-16** | Similar case suggestions in the New Case modal are debounced and fire when the description reaches 3+ characters. Results include up to 5 cases with their Teams chat summaries pulled from the case log. |
| **BR-17** | The "Open in Outlook" action in the email compose pane builds a `mailto:` URI from the live compose state (To, CC, BCC, Subject, Body) and opens the system default mail client. It does not send email through the cockpit. |
| **BR-18** | The agent directory shown in owner/assignee pickers and Teams recipient search is sourced from D365 `systemuser` (licensed, active, non-integration users only), cached 5 minutes. Display names are deduplicated by system user ID, not by name. |
| **BR-19** | All API routes except `/health`, `/auth/login`, `/auth/callback`, `/auth/logout`, and `/auth/mobile/*` require an active authenticated session. Unauthenticated requests receive HTTP 401. |
| **BR-20** | SLA breach alerts fire at most once per case per session (deduplicated in sessionStorage) and at thresholds of 30 minutes remaining. They do not re-fire after hot-module reloads. |

---

## 9. Integration Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                         Support Cockpit                             │
│                      (React / Vite / TypeScript)                   │
└────────────────────────────┬────────────────────────────────────────┘
                             │ HTTPS REST
                             ▼
┌─────────────────────────────────────────────────────────────────────┐
│                          API Server                                 │
│                    (Express / TypeScript / Node)                    │
│                                                                     │
│  /api/auth          ←── Replit OAuth (session-backed)               │
│  /api/cases         ←── Case CRUD + log + suggest                   │
│  /api/crm           ←── CRM data (CSV import or D365 DB)            │
│  /api/d365crm       ←── D365 PostgreSQL status + tables             │
│  /api/email         ←── Email threads (Graph or mock)               │
│  /api/teams         ←── Teams chat (Graph or mock)                  │
│  /api/kb            ←── Knowledge Base (SharePoint or mock)         │
│  /api/directory     ←── Agent directory (D365 systemuser or Graph)  │
│  /api/graph         ←── Graph proxy (badge status)                  │
│  /api/stats         ←── Dashboard metrics                           │
└──┬─────────┬──────────┬──────────┬──────────┬──────────────────────┘
   │         │          │          │          │
   ▼         ▼          ▼          ▼          ▼
D365     Microsoft    Microsoft  SharePoint  Replit
PostgreSQL  Graph      Graph      (KB list)   Auth
(CRM +     (Email)   (Teams +                (OpenID
 systemuser)          Directory)              Connect)
```

### Integration States per Service

| Service | LIVE condition | DEMO fallback |
|---|---|---|
| **CRM** | D365 PostgreSQL pool available | In-memory CSV import |
| **Email** | `GRAPH_CLIENT_*` + mailbox configured | Mock email thread |
| **Teams** | `GRAPH_CLIENT_*` + tenant configured | Mock Teams chat |
| **KB** | `SHAREPOINT_HOSTNAME` + `SHAREPOINT_SITE_PATH` set | Mock article list |
| **Agent Directory** | D365 `systemuser` table reachable | Graph `/users` or mock |

---

## 10. Complete App Flow & Feature Reference — User Training Guide

This section describes every screen, feature, and workflow in the cockpit from the perspective of a support agent. Use it for onboarding, refresher training, and process audits.

---

### 10.1 Signing In

**Screen:** Login screen ("TechDesk")

1. Open the cockpit URL in your browser.
2. Click **Log in** — you are redirected to the Replit OAuth login page.
3. After authenticating, you are returned to the cockpit automatically.
4. Your name appears in the top-right of the NavBar for the rest of the session.
5. All case edits and session state are tied to your account. Logging out or switching accounts clears in-progress edits (BR-10).

---

### 10.2 Navigation Bar

The dark bar across the top of every screen. From left to right:

| Element | What it does |
|---|---|
| **TechDesk logo / name** | Branding; clicking it returns you to the queue if you are in the dashboard. |
| **Search… ⌘K button** | Opens the Global Search overlay (see 10.4). |
| **CRM badge** (e.g. `D365 LIVE`) | Shows which CRM source is active (CSV / D365 LIVE) and its record counts. Click to refresh CRM data from source. |
| **Email badge** (`LIVE` / `DEMO`) | Green = live Microsoft Graph email. Grey = demo mock mode. |
| **Teams badge** (`LIVE` / `DEMO`) | Green = live Microsoft Graph Teams. Grey = demo mock mode. |
| **KB badge** (`LIVE` / `DEMO`) | Green = live SharePoint KB. Grey = demo mock mode. |
| **Envelope icon + unread count** | Unread emails across all linked mailboxes. Click to open the inbox browser. |
| **Bell icon** | SLA breach notifications. Red dot = unread alerts. Click to open the notification panel. |
| **Dashboard icon** | Toggles the Supervisor Dashboard view. |
| **Logout** | Ends your session. In-progress edits are cleared. |

---

### 10.3 Case Queue (Left Column)

The left column shows all open cases, sorted by SLA risk score (highest urgency first).

#### Filtering and Searching

- **Search box** at the top of the queue filters by case ID, title, customer name, or contact name as you type.
- **Status filter** chips below the search restrict the list to specific lifecycle states.
- **Priority filter** restricts to Critical / High / Medium / Low.

#### Case Queue Card

Each card shows:
- Case ID with a five-digit number (e.g. `CASE-01043`)
- Case title and customer account name
- Contact name
- Priority badge (colour-coded: red = Critical, orange = High, yellow = Medium, blue = Low)
- Status label
- **SLA countdown** — time remaining before breach; turns red under 1 hour, orange under 4 hours
- Computed priority score (used for sort order)

#### Selecting a Case

Click any card to open that case in the centre workspace. The previous case's edits are preserved in local storage until you explicitly save or discard them.

#### Creating a New Case

Click **+ New Case** at the top of the queue. See section 10.8.

---

### 10.4 Global Search Overlay

**Open with:** `Cmd+K` (Mac) / `Ctrl+K` (Windows) or the Search button in the NavBar.

The overlay searches across **all entities simultaneously** — Cases, Accounts, Contacts, and Assets — as you type. Results appear grouped by entity type, up to 5 per group.

#### Keyboard Navigation

| Key | Action |
|---|---|
| `↑` / `↓` | Move between results |
| `Enter` | Open the highlighted result |
| `Esc` | Close the overlay |

#### Result Actions

| Result type | What happens on Enter / click |
|---|---|
| **Case** | Opens that case in the workspace immediately |
| **Account** | Opens the New Case modal with that Account pre-filled |
| **Contact** | Opens the New Case modal with that Contact pre-filled |
| **Asset** | Opens the New Case modal with that Asset pre-filled |

> **Tip:** Use global search to jump to a case when a customer calls and gives you their account name — find the account, click it, and a new case form opens pre-loaded with their details.

---

### 10.5 Case Workspace (Centre Column)

The main work area. Three zones: Header, Tabs, and (when needed) the Resolution Panel.

#### Case Header

Shows case ID, title, customer name, and current status. Controls:

| Control | Purpose |
|---|---|
| **Status dropdown** | Move the case through its lifecycle (New → Assigned → In Progress → Solution Identified → Pending Resolution → Closed). |
| **Priority dropdown** | Change urgency level. |
| **Owner picker** | Assign the case to an agent from the live D365 directory. |
| **Assignee picker** | Set a working assignee (can differ from owner). |
| **Email button** | Opens the email compose pane in the context panel. |
| **Teams button** | Opens the Teams chat panel in the context panel. |
| **KB button** | Opens the Knowledge Base search in the context panel. |
| **Resolve button** | Opens the Resolution Panel (only available when case is not Closed). |
| **SLA countdown** | Live timer. Pauses automatically when status is Closed or Pending Resolution. |

#### Tabs

| Tab | Contents |
|---|---|
| **Summary** | Case description, editable fields (category, next action, CRM references). Account / Contact / Asset pickers linked to live CRM data. |
| **Case Log** | Full chronological activity timeline — notes, status changes, emails sent, Teams messages, loop-in events, and call summaries. Add a note directly from this tab. |
| **Attachments** | Email attachments and files linked to the case. |
| **Related Cases** | Similar cases and navigation shortcuts to related cases. |
| **Attach Email** | Browse your inbox and attach an existing email thread to this case. |

---

### 10.6 Context Panel (Right Column)

The collapsible right panel switches between three modes based on what the agent needs:

#### Email Mode

- Full email thread for the current case (incoming + outgoing, chronological)
- **Reply** opens the compose pane inline
- **Compose** tab lets you write a new email from scratch
- **To / CC / BCC** fields with auto-complete from CRM contacts and the agent directory
- **Subject** pre-filled with `RE: [CASE-ID] Case Title`
- **Send** — dispatches via Microsoft Graph (LIVE) or logs a mock send (DEMO)
- **Open in Outlook** — builds a `mailto:` link from the current compose state and opens your local Outlook/mail client. Useful for attaching files or using Outlook formatting.
- **Inbox browser** — click the folder icon to browse personal or shared mailboxes, search emails, and attach any thread to the current case

#### Teams Mode

- Case-scoped Teams chat thread
- **Send message** with recipient directory search (sourced from D365 `systemuser`)
- **Loop in department** — select an internal team; this:
  1. Sends a Teams notification to that team
  2. Creates a `teams` log entry on the case (actor = your display name, description = the message)
  3. Sets Next Action By to the selected recipient without changing case status
  4. Creates an Internal Dependency banner visible in the workspace header
- The **Internal Dependency Banner** at the top of the workspace shows the active hand-off; click **Mark Resolved** when the internal team has responded

#### Knowledge Base Mode

- Search the SharePoint-backed KB by keyword (or the case title is pre-filled)
- Articles show title, category, root-cause badge, summary, and step count
- **Use This Solution** — pre-fills the Resolution Panel with the article's type, root cause, summary, and steps (BR-14)
- **Pin Article** — pins the article to the workspace strip so you can reference it while working the case
- **Pinned Article Strip** — appears below the case header; shows pinned articles; click to expand, X to dismiss

---

### 10.7 Knowledge Base Offline Queue

If the SharePoint KB is unavailable when you save a resolution with "Save to KB" checked:

1. The article is placed in a **sessionStorage retry queue** automatically.
2. A yellow warning banner appears in the workspace.
3. On your next page load, the queue retries automatically.
4. You can also click **Retry now** in the warning banner to push immediately.
5. If an article in the queue becomes stale (case closed long ago), you can dismiss it individually.

> The queue persists across browser refreshes but not across logout — save important resolutions before logging out if SharePoint is unreachable.

---

### 10.8 Creating a New Case

**Open with:** `+ New Case` button in the queue, or from a Global Search result (pre-fills CRM fields).

#### Form Fields

| Field | Required | Notes |
|---|---|---|
| **Account** | ✅ | Type to search CRM accounts |
| **Contact** | ✅ | Type to search — once an Account is selected, all contacts for that account appear immediately (no need to type) |
| **Asset** | ❌ | Optional — once an Account is selected, all assets for that account appear immediately |
| **Category** | ✅ | Controlled list (Hardware, Software, Network, etc.) |
| **Priority** | ✅ | Critical / High / Medium / Low |
| **Title** | ✅ | Short description of the issue |
| **Description** | ✅ | Full problem description |
| **Assign to** | ❌ | Select from agent directory |

#### Similar Case Suggestions

As you type the description (3+ characters), the form shows up to 5 **similar past cases** below the description field. Each suggestion shows:
- Case ID and title
- Status and category
- Teams chat summary (if agents used Teams loop-in on that case)

Click any suggestion to open it in the workspace — useful to check if the issue was already resolved and what the fix was.

---

### 10.9 Resolving a Case

Click **Resolve** in the case header. The Resolution Panel slides in from the right.

#### Resolution Form

| Field | Required | Notes |
|---|---|---|
| **Resolution type** | ✅ | Fixed / Workaround / No Fix / By Design / Referred |
| **Root cause** | ✅ | Controlled enum (Hardware Failure, Config Error, User Error, etc.) |
| **Summary** | ✅ | Plain-language one-paragraph summary of what was done |
| **Solution steps** | ✅ | Numbered steps; at least one required |
| **Save to KB** | ❌ | Tick to push a KB article to SharePoint from this resolution |

If you used **Use This Solution** from a KB article, these fields are pre-filled — review and edit before confirming.

#### Confirming Resolution

Click **Confirm resolution** → status moves to **Pending Resolution** → then **Close case** moves it to **Closed**.

Closed cases become read-only. The resolution summary and steps are shown in a **Case Closed** overlay. An agent with appropriate access can click **Reopen** (sets status back to In Progress).

---

### 10.10 Case Log Tab — Activity Timeline

Every action on a case is recorded here automatically:

| Event type | When it appears |
|---|---|
| **Case created** | When the case is first submitted |
| **Status changed** | Every status transition, with old → new state |
| **Owner / Assignee changed** | When picker is updated and saved |
| **Note added** | When an agent types a note in the Log tab |
| **Email sent** | When an email is dispatched via the compose pane |
| **Teams message / loop-in** | When an agent sends via Teams or loops in a department |
| **Internal dependency resolved** | When the dependency banner is marked resolved |
| **KB article saved** | When a resolution is confirmed with "Save to KB" ticked |
| **Case closed / reopened** | Lifecycle events |

To add a note: click **+ Add note** at the top of the Log tab, type your note, and click **Save**.

---

### 10.11 Supervisor Dashboard

**Open with:** Dashboard icon in the NavBar.

The dashboard is read-only and refreshes on open.

#### Metrics Panel (top row)

| Metric | What it shows |
|---|---|
| **Open Cases** | Total cases not yet Closed |
| **SLA Risk** | Cases breaching SLA within the next hour |
| **Active Agents** | Agents with at least one open assigned case |
| **Avg Resolution (MTTR)** | Mean time to resolution across closed cases this week |
| **KB Articles** | Articles added to the KB this week |

#### Charts

- **Cases by status** — bar chart of cases in each lifecycle state
- **Cases by assignee** — workload distribution across agents
- **MTTR by category** — average resolution time broken down by issue category

#### SLA Breach List

Lists every case breaching or near breach, with:
- Case ID and title
- Assignee name
- Time remaining
- Direct link to open that case in the workspace

---

### 10.12 SLA Notifications

The bell icon in the NavBar shows a red dot when there are unread SLA alerts.

- Alerts fire when a case crosses the **30-minute remaining** threshold.
- Each case triggers at most **one alert per session** (no duplicate alerts on page refresh or hot reload — BR-20).
- Click the bell to open the notification panel; mark individual alerts read or dismiss all.

---

### 10.13 CRM Data and the D365 Connection

The cockpit reads customer data (accounts, contacts, assets) from your Dynamics 365 CRM via a direct PostgreSQL connection.

- **NavBar CRM badge** shows `D365 LIVE` with record counts when the connection is healthy.
- **Refresh** icon next to the badge pulls a fresh snapshot from D365.
- If the D365 connection is unavailable, the badge shows `LIVE ⚠` and the last-loaded dataset remains active.
- In environments without D365 credentials, the badge shows `DEMO` and a CSV-imported or mock dataset is used.

The **agent directory** (owner/assignee pickers, Teams recipient search) is sourced from D365 `systemuser` — the same system — so names are always consistent with your CRM.

---

### 10.14 Quick Reference — Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Cmd+K` / `Ctrl+K` | Open Global Search overlay |
| `Esc` | Close overlay / cancel current modal |
| `↑` / `↓` in search | Navigate results |
| `Enter` in search | Open highlighted result |

---

### 10.15 Common Workflows — Step by Step

#### Workflow A: Customer calls in with a new issue

1. `Cmd+K` → type the customer name or account → click the Account result
2. New Case modal opens with Account pre-filled
3. Add Contact (shows all contacts for that account immediately)
4. Type description → review Similar Case suggestions for prior fixes
5. Set Category, Priority, Title → **Create case**
6. Work the case; use the Teams / Email / KB context panel as needed
7. Resolve when done

#### Workflow B: Customer emails in about an existing case

1. NavBar envelope → Inbox Browser → find the email
2. Click **Attach to case** → select the existing case
3. The email thread appears in the case's Email tab
4. Reply inline using the compose pane in the context panel

#### Workflow C: Issue requires another team's help

1. Open the case → Context Panel → Teams mode
2. Click **Loop in department** → select the relevant internal team → type your message → Send
3. Next Action By moves to the selected internal recipient; case status is unchanged
4. The hand-off appears as an entry in the Case Log with your name as actor
5. When the team responds, click **Mark Resolved** in the Internal Dependency Banner
6. A resolution log entry is added

#### Workflow D: Known fix exists in the KB

1. Open the case → Context Panel → KB mode (or click the KB button in the header)
2. Search by keyword (or accept the pre-filled case title)
3. Find the article → click **Use This Solution**
4. Resolution Panel opens pre-filled with the article's type, root cause, summary, and steps
5. Edit if needed → **Confirm resolution** → **Close case**

#### Workflow E: Supervisor checks queue health

1. Click Dashboard icon in the NavBar
2. Review SLA Risk count and the Breach List
3. Click any breaching case in the list to jump to it directly
4. Reassign via the Owner / Assignee picker in the case header

---

*Compiled from project codebase, data model (`documents/data-model.md`), API reference (`documents/api-reference.md`), call integration guide (`docs/call-integration-technical-guide.md`), and full build history.*

*Last reviewed: August 2026 — added Sections 9–10 (integration architecture, complete feature reference / user training guide); updated Section 7 (D365 directory decision, Teams log persistence, similar case suggestions, global search, KB queue, contact/asset account scoping); added BR-15 through BR-20; updated pain points P9–P10; updated process stages and CSFs to reflect all current features.*
