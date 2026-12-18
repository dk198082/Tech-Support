# API Reference — Tech Support Agent Cockpit

All routes are served by the API Server artifact (`artifacts/api-server`) and prefixed with `/api`.  
Every live integration falls back silently to an in-memory mock when its credentials are absent — no configuration is required for local development.

---

## Table of contents

1. [Shared Graph credentials](#1-shared-graph-credentials)
2. [Graph status](#2-graph-status)
3. [Email — Microsoft Graph](#3-email--microsoft-graph)
4. [Teams — Microsoft Graph](#4-teams--microsoft-graph)
5. [Knowledge Base — SharePoint via Microsoft Graph](#5-knowledge-base--sharepoint-via-microsoft-graph)
6. [CRM — Dynamics 365 / pluggable](#6-crm--dynamics-365--pluggable)
7. [Health](#7-health)
8. [Provider architecture](#8-provider-architecture)

---

## 1. Shared Graph credentials

All three Graph-backed surfaces (Email, Teams, SharePoint KB) share one Azure AD app registration and one token cache.

| Environment variable | Required | Description |
|---|---|---|
| `GRAPH_TENANT_ID` | Yes (live) | Azure AD tenant ID |
| `GRAPH_CLIENT_ID` | Yes (live) | App registration client ID |
| `GRAPH_CLIENT_SECRET` | Yes (live) | App registration client secret |
| `GRAPH_MAILBOX_USER` | No | Optional shared-mailbox override. The retired `cases@tiniusolsen.com` value resolves to `technicalsupport@tiniusolsen.com`. |

Tokens are fetched via **MSAL client-credentials** (`https://graph.microsoft.com/.default` scope) and cached in memory until expiry.

Source: `artifacts/api-server/src/lib/graph-client.ts`

---

## 2. Graph status

### `GET /api/graph/status`

Returns live connectivity status for all three Graph-backed providers. The cockpit NavBar polls this endpoint and shows a DEMO / LIVE / LIVE ⚠ badge for each service.

**Response**

```json
{
  "email": {
    "status": "connected" | "error" | "missing_credentials",
    "error": null | "string"
  },
  "teams": {
    "status": "connected" | "error" | "missing_credentials",
    "error": null | "string"
  },
  "sharepoint": {
    "status": "connected" | "error" | "missing_credentials",
    "error": null | "string"
  }
}
```

- `connected` — token round-trip succeeded (or provider is live and health check passed)
- `error` — credentials present but Graph returned an error; `error` contains the message
- `missing_credentials` — one or more required env vars are absent; mock provider is active

Source: `artifacts/api-server/src/routes/graph.ts`

---

## 3. Email — Microsoft Graph

Reads and sends email through a shared Microsoft 365 mailbox.

**Additional env vars:** none beyond the shared credentials above.

**Required Azure AD application permissions:**

| Permission | Purpose |
|---|---|
| `Mail.Read` | Read messages from the shared mailbox |
| `Mail.Send` | Send replies via the shared mailbox |

**Live toggle:** `activateGraphEmailIfConfigured()` called at startup in `app.ts`.  
Source: `artifacts/api-server/src/lib/email-store.ts`, `artifacts/api-server/src/routes/email.ts`

### Endpoints

#### `GET /api/email/:caseId`

Lists all email messages associated with a case.

**Path params**

| Param | Description |
|---|---|
| `caseId` | Case identifier (e.g. `CASE-1042`) |

**Response** — array of message objects:

```json
[
  {
    "id": "string",
    "from": "string",
    "subject": "string",
    "body": "string",
    "receivedAt": "ISO 8601 string",
    "isRead": true | false,
    "attachments": [{ "name": "string", "url": "string" }]
  }
]
```

**Graph call:** `GET /users/{mailboxUser}/messages?$filter=subject contains '{caseId}'`

---

#### `POST /api/email/:caseId/send`

Sends a reply from the shared mailbox.

**Request body**

```json
{
  "to": "recipient@example.com",
  "subject": "RE: [CASE-1042] …",
  "body": "HTML or plain-text string"
}
```

**Response** — `200 OK` with `{ "ok": true }`, or `400` / `503` on failure.

**Graph call:** `POST /users/{mailboxUser}/sendMail`

---

#### `POST /api/email/:caseId/read`

Marks all messages for the case as read.

**Request body** — empty `{}`

**Response** — `200 OK` with `{ "marked": number }`

**Graph call:** `PATCH /users/{mailboxUser}/messages/{id}` for each unread message.

---

## 4. Teams — Microsoft Graph

Posts and reads messages in a pre-configured Microsoft Teams channel.

**Additional env vars:**

| Environment variable | Required | Description |
|---|---|---|
| `GRAPH_TEAMS_TEAM_ID` | Yes (live) | GUID of the Teams team |
| `GRAPH_TEAMS_CHANNEL_ID` | Yes (live) | GUID of the support channel within the team |

**Required Azure AD application permissions:**

| Permission | Purpose |
|---|---|
| `ChannelMessage.Read.All` | Read channel messages |
| `ChannelMessage.Send` | Post messages to the channel |

**Live toggle:** `activateGraphTeamsIfConfigured()` called at startup in `app.ts`.  
Source: `artifacts/api-server/src/lib/teams-store.ts`, `artifacts/api-server/src/routes/teams.ts`

### Endpoints

#### `GET /api/teams/:caseId`

Lists all Teams messages for a case (filtered by case ID in message content).

**Path params**

| Param | Description |
|---|---|
| `caseId` | Case identifier |

**Response** — array of message objects:

```json
[
  {
    "id": "string",
    "from": "string",
    "body": "string",
    "sentAt": "ISO 8601 string",
    "isFromAgent": true | false
  }
]
```

**Graph call:** `GET /teams/{teamId}/channels/{channelId}/messages`

---

#### `POST /api/teams/:caseId/message`

Posts a new message to the Teams channel.

**Request body**

```json
{
  "body": "Message text (plain or HTML)"
}
```

**Response** — `200 OK` with the posted message object, or `503` on failure.

**Graph call:** `POST /teams/{teamId}/channels/{channelId}/messages`

---

## 5. Knowledge Base — SharePoint via Microsoft Graph

Persists resolution articles in a SharePoint list. Supports full pagination (`@odata.nextLink` followed until exhausted, bounded at 50 pages ≈ 10 000 items).

**Additional env vars:**

| Environment variable | Required | Description |
|---|---|---|
| `GRAPH_KB_SITE_ID` | Yes (live) | SharePoint site ID — format `{host},{site-guid},{web-guid}`, visible in the Graph `/sites` response |
| `GRAPH_KB_LIST_ID` | Yes (live) | GUID of the SharePoint list used as the KB store |

**Required Azure AD application permissions:**

| Permission | Purpose |
|---|---|
| `Sites.Read.All` | Read SharePoint list items |
| `Sites.ReadWrite.All` | Create SharePoint list items |

**SharePoint list column schema** (columns to create in addition to the built-in `Title` and `Created`):

| Column name | Type | Maps to |
|---|---|---|
| `Title` (built-in) | Single line of text | `caseTitle` |
| `CaseId` | Single line of text | `caseId` |
| `CockpitId` | Single line of text | `id` (cockpit-generated, e.g. `kb-1234567890`) |
| `RootCause` | Single line of text | `rootCause` |
| `Category` | Single line of text | `category` |
| `Summary` | Multiple lines of text | `summary` |
| `Steps` | Multiple lines of text (plain) | `steps[]` — JSON-encoded array |

**Live toggle:** `activateGraphSharePointIfConfigured()` called at startup in `app.ts`.  
Source: `artifacts/api-server/src/lib/kb-store.ts`, `artifacts/api-server/src/routes/kb.ts`

### Endpoints

#### `GET /api/kb`

Lists all KB articles. Follows `@odata.nextLink` until all SharePoint pages are consumed.

**Response** — array of article objects:

```json
[
  {
    "id": "kb-1234567890",
    "caseId": "CASE-0981",
    "caseTitle": "Secondary unit red light after firmware update",
    "rootCause": "Hardware",
    "category": "Hardware",
    "summary": "string",
    "steps": [{ "id": "s1", "text": "Run onboard diagnostics…" }],
    "createdAt": "May 14, 2024"
  }
]
```

**Graph call:** `GET /sites/{siteId}/lists/{listId}/items?$expand=fields&$top=200` (paginated)

---

#### `GET /api/kb/search?q={query}`

Full-text keyword search across **all** article text fields: `caseId`, `caseTitle`, `rootCause`, `category`, `summary`, and each step's `text`. Both the server-side provider and the cockpit's client-side filter use the same field set.

**Query params**

| Param | Required | Description |
|---|---|---|
| `q` | Yes | Search term (case-insensitive substring match) |

**Response** — filtered array in the same shape as `GET /api/kb`. Returns `400` when `q` is absent.

---

#### `GET /api/kb/:id`

Retrieves a single KB article by its cockpit-assigned ID (e.g. `kb-001`).

**Response** — single article object, or `404` when not found.

---

#### `POST /api/kb`

Saves a new KB article. Called automatically when an agent resolves a case with "Save to KB" checked.

**Request body**

```json
{
  "caseId": "CASE-1042",
  "caseTitle": "Machine not powering on after firmware update",
  "rootCause": "Hardware",
  "category": "Hardware",
  "summary": "Root cause was a B-rail PSU fault…",
  "steps": [
    { "id": "s1", "text": "Run diagnostics." },
    { "id": "s2", "text": "Order replacement PSU." }
  ]
}
```

**Response** — the saved article object (including generated `id` and `createdAt`).  
Returns `400` for missing required fields, `503` if the SharePoint write fails.

**Graph call:** `POST /sites/{siteId}/lists/{listId}/items`

---

## 6. CRM — Dynamics 365 / pluggable

The CRM layer is built around a `CrmProvider` interface. Two implementations ship by default (`seed` and `csv`); a third `live` slot is ready to accept a Dynamics 365 connector without any route or UI changes.

Source: `artifacts/api-server/src/lib/crm-store.ts`, `artifacts/api-server/src/routes/crm.ts`

### Provider sources

| Source | Description |
|---|---|
| `seed` | Default — static demo dataset of accounts, contacts, and assets |
| `csv` | Loaded from an imported CSV snapshot; persists for the session |
| `live` | A live CRM connector (e.g. Dynamics 365); plugged in via `activateLiveProvider()` |

**Dynamics 365 live connector (extension point):** A Dynamics 365 adapter would call the standard OData v4 endpoints on `https://{org}.api.crm.dynamics.com/api/data/v9.2/` (accounts, contacts, assets) and return normalised records conforming to `CrmProvider`. Call `activateLiveProvider(provider)` in `crm-store.ts` to activate it — the routes, status badge, and cockpit UI all work without modification.

**Additional env vars for a live connector (implementation-defined):** `CRM_ORG_URL`, `CRM_CLIENT_ID`, `CRM_CLIENT_SECRET` (or OAuth user-delegate token).

### Endpoints

#### `GET /api/crm/accounts`
Returns all accounts. Response is an array of account objects `{ id, name, phone, industry, tier, … }`.

#### `GET /api/crm/contacts`
Returns all contacts. Response is an array of contact objects `{ id, name, email, accountId, … }`.

#### `GET /api/crm/assets`
Returns all assets. Response is an array of asset objects `{ id, name, accountId, serialNumber, … }`.

#### `GET /api/crm/source`

Returns the current provider state and record counts.

```json
{
  "source": "seed" | "csv" | "live",
  "counts": { "accounts": 12, "contacts": 34, "assets": 56 },
  "liveStatus": "ok" | "error" | null,
  "liveError": null | "string",
  "liveProvider": null | "dynamics365"
}
```

#### `POST /api/crm/connect`

Activates a named live CRM provider. Body: `{ "provider": "dynamics365" }`. Returns `200` on success, `400` for unknown provider name, `503` if the provider fails its initial health check.

#### `POST /api/crm/import`

Imports a CSV snapshot. Body: `multipart/form-data` with a `file` field containing the CSV. Validates structure and rejects the entire import if mandatory columns are missing; reports per-row failures without rolling back valid rows.

**Response:**
```json
{
  "accounts": 12,
  "contacts": 34,
  "assets": 0,
  "rejected": 2,
  "errors": ["Row 4: missing accountId", "…"]
}
```

#### `POST /api/crm/refresh`

Forces the live provider to re-fetch data from upstream. Returns `501` when the active provider is `seed` or `csv`.

#### `POST /api/crm/reset`

Reverts the CRM to the seed dataset. Useful after a bad import.

---

## 7. Health

#### `GET /api/healthz`

Basic liveness probe. Returns `200 OK` with `{ "ok": true }`. No auth required.

---

## 8. Provider architecture

Each integration (Email, Teams, KB, CRM) follows the same **provider seam** pattern:

```
Route handler
    │
    ▼
getXxxProvider()   ← returns the currently active provider
    │
    ├── MockXxxProvider   (default; no credentials needed)
    └── GraphXxxProvider  (live; activated at startup if all env vars present)
```

- Routes depend only on the interface — they never inspect which implementation is active.
- `activateXxxIfConfigured()` is called once in `app.ts` at startup. It reads env vars, validates them, and swaps the active provider; on any missing var it logs the gap and leaves the mock in place.
- Provider swaps are also possible at runtime via `setXxxProvider()` (used by tests to inject fakes).
- `GET /api/graph/status` reads `.source` from each provider to determine whether to report `connected`, `error`, or `missing_credentials` without redundant token calls.
