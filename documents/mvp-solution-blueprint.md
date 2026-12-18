# MVP Solution Blueprint — Tech Support Agent Cockpit

---

## 1. Problem Statement (one sentence)

Support agents waste time and make errors because they work across four or more disconnected tools during a single case; this cockpit collapses that into one workspace without replacing any system of record.

---

## 2. Primary Users

| User | MVP role | Priority |
|---|---|---|
| **Tier 1 / Tier 2 Support Agent** | Works the case end-to-end | P0 — the entire cockpit is designed around this user |
| **Support Team Lead / Supervisor** | Monitors queue health, reassigns cases | P1 — needs a queue-health view; not yet built |
| **SME / Internal Dept** | Receives hand-off requests | Indirect — tracked as a dependency on the case; no separate screen needed in MVP |
| **Customer** | Receives emails | Indirect — no cockpit UI for them in MVP |

---

## 3. Core Screens

| Screen | Status | Notes |
|---|---|---|
| **Agent Cockpit** (three-panel: Queue → Workspace → Context) | ✅ Built | The primary surface; all investigation, comms, and resolution happen here |
| **Login / Identity** | ❌ Not built | User is hard-coded as "J. Martinez"; no auth gate, no role enforcement |
| **Supervisor Queue Dashboard** | ❌ Not built | No team-level view, no KPIs, no cross-agent visibility |

The cockpit itself is substantially complete. The two missing screens are the clearest MVP gaps.

---

## 4. Core Data Objects

| Object | Status | Key fields |
|---|---|---|
| **Case** | ✅ Built | id, title, priority, status, SLA, description, category, assignedTo, CRM refs, log, AI summary |
| **CrmAccount / Contact / Asset** | ✅ Built | Opaque IDs; name, phone, serialNumber surfaced read-only |
| **LogEntry** | ✅ Built | Append-only; type (note / call / email / status change / created), actor, timestamp, description |
| **ResolutionData** | ✅ Built | type (confirmed / no_response), rootCause (enum), summary (≥50 chars), steps[], saveToKB, sendEmail |
| **KBArticle** | ✅ Built | id, caseId, caseTitle, rootCause, category, summary, steps[], createdAt |
| **EmailMessage** | ✅ Built | id, from, subject, body, receivedAt, isRead, attachments[] |
| **TeamsMessage** | ✅ Built | id, from, body, sentAt, isFromAgent |
| **InternalDependency** | ✅ Built | department, reason, loggedAt — tracks an internal hand-off without changing case stage |
| **Agent / User identity** | ❌ Not built | No persistent user object; name is hard-coded |
| **QueueMetrics** | ❌ Not built | Needed for supervisor dashboard (case counts by status, SLA breach rate, MTTR) |

---

## 5. Workflow Stages

Every stage maps to a built feature:

```
Case Arrives       → Queue card appears (seed or CRM import), SLA timer starts        ✅
Triage & Assign    → Agent sets priority, assigns to self; status → Assigned          ✅
Investigate        → CRM panel (account/contact/asset), email thread, KB search       ✅
Communicate        → Reply email (Graph), Teams chat (Graph), loop in dept (hand-off) ✅
Work & Update      → Edit description/category, log calls/notes, advance status       ✅
Resolve            → Structured resolution form (type, root cause, summary, steps)    ✅
Knowledge Capture  → "Save to KB" toggle → POST /api/kb → SharePoint list             ✅
```

No workflow stage is missing from the agent cockpit. The gap is observability of these stages across all agents for a supervisor.

---

## 6. Key Decisions (locked in the codebase)

| Decision | Why it matters for MVP |
|---|---|
| **CRM is read-only reference data** | Cockpit stores only opaque IDs — never display strings — preventing drift. No write-back to CRM in MVP. |
| **CSV import as anti-corruption layer** | Decouples the cockpit from any CRM schema; Dynamics 365 live connector is a seam, not a hard dependency. |
| **All integrations default to mocks** | The cockpit is fully functional in development without any Microsoft credentials. |
| **Append-only case log** | No log entry is ever edited. Every agent action is auditable. |
| **Resolution is a structured form** | Root cause is a controlled enum; summary and steps are required. This makes KB article creation one click. |
| **Three-column layout** | Queue → Workspace → Context reflects the natural agent mental model and is non-negotiable for MVP. |
| **BR-06: no Close without Resolution** | Enforced in UI; case cannot reach Closed status without a confirmed resolution record. |

---

## 7. Required Notifications

| Notification | Mechanism | Status |
|---|---|---|
| Email sent / failed | Sonner toast | ✅ Built |
| KB article saved / queued / retry | Sonner toast | ✅ Built |
| Internal dependency logged | Inline banner on workspace | ✅ Built |
| Pending resolution reminder | Inline banner on workspace | ✅ Built |
| Graph connectivity status (Email / Teams / KB) | NavBar DEMO/LIVE badges | ✅ Built |
| CRM source status (seed / imported / live) | NavBar badge | ✅ Built |
| Unread email count | Tab badge on Context panel | ✅ Built |
| **SLA breach alert (proactive)** | Bell / push — static badge only | ❌ Not built |
| **Notification centre** | Bell icon shows "3" (hard-coded) | ❌ Not built |

For MVP the toasts and inline banners cover the critical in-session feedback loop. A real notification centre is Phase 2.

---

## 8. Required Dashboards / KPIs

### Agent-level (built)

- Queue with SLA countdown on every card ✅
- "SLA Risk" filter tab surfaces high-urgency cases ✅
- "Mine" filter tab shows personal workload ✅

### Team-level (not built — Phase 1 gap)

| KPI | Why it matters |
|---|---|
| Cases open / by status | Supervisor sees queue health at a glance |
| Cases breaching SLA in next 30 / 60 min | Early warning before breach |
| Average resolution time (MTTR) by category | Quality signal, identifies training gaps |
| KB articles created this week | Measures knowledge-capture adoption |
| Cases by assignee | Load-balancing visibility |

A supervisor dashboard surfacing these five KPIs is the second core MVP screen. Without it, a team lead cannot manage the queue without opening every case individually.

---

## 9. Integrations Required for MVP

| Integration | Purpose | Status |
|---|---|---|
| **Microsoft Graph — Email** | Read / send customer email via shared mailbox | ✅ Built (mock fallback) |
| **Microsoft Graph — Teams** | Post / read internal channel messages | ✅ Built (mock fallback) |
| **Microsoft Graph — SharePoint KB** | Persist and search resolution articles | ✅ Built (mock fallback, full pagination) |
| **CRM — Dynamics 365 / CSV import** | Account, contact, asset reference data | ✅ Seam built; live connector UI not yet built |
| **Authentication provider** | Agent identity, role enforcement, per-agent state isolation | ❌ Not built — currently hard-coded single user |

All Graph integrations are production-ready behind env var gates. Authentication is the only integration genuinely missing and blocks multi-agent use.

---

## 10. Features Explicitly Deferred to Phase 2

| Feature | Reason for deferral |
|---|---|
| **Authentication / login** | Required before going multi-user or multi-team; no value until then |
| **Supervisor queue dashboard** | Adds observability for team leads; agents work fine without it |
| **Real notification centre** | Toast + inline banners cover all in-session alerts adequately |
| **Proactive SLA breach push alerts** | Countdowns are visible; push is a quality-of-life improvement |
| **Dynamics 365 live connector UI** | Env var activation works; a settings screen is polish |
| **Teams LIVE badge in NavBar** | Graph status endpoint already reports it; badge is cosmetic |
| **Mobile companion app** | Agents work at desks; mobile is not the primary context |
| **Customer portal / self-service** | Out of scope — cockpit is an internal agent tool |
| **Advanced analytics / reporting** | Beyond the five supervisor KPIs above |
| **AI-powered case routing / auto-assignment** | AI summary is already generated; auto-routing is future |
| **SLA breach email alerts to supervisors** | Bell notification centre should come first |
| **Multi-language / i18n** | Single-language team assumed for MVP |

---

## 11. MVP Completion Gap Assessment

The agent cockpit is substantially complete. Two genuine gaps remain before this can be called an MVP for a real team:

| Gap | Impact | Suggested next phase |
|---|---|---|
| **No authentication** | Cockpit is single-user only; "Mine" filter, per-agent case isolation (BR-10), and multi-team use are all broken | Add Replit Auth or Clerk — login screen, agent identity, scoped session storage |
| **No supervisor dashboard** | Team leads have no visibility; SLA breaches are invisible until an agent notices | Build a team queue health view with the five KPIs above |

Everything else in the current task list is hardening, test coverage, or polish on top of a working core.

---

## 12. Summary

The cockpit solves the core problem — a single workspace for the full support case lifecycle — and is production-capable for a single agent today. The two features that would make it usable for a real team are authentication (so multiple agents can use it without stepping on each other) and a supervisor dashboard (so a team lead can manage the queue). Everything else is Phase 2.

---

*Generated from `documents/business-process-brief.md`, `documents/api-reference.md`, `documents/data-model.md`, and full codebase analysis. Update when scope changes.*
