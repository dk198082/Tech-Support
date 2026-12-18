# TechDesk — Database & Data-Store Reference

> **Audience:** developers and administrators who need to understand where data lives,
> what shape it takes, and how the layers relate to each other.

---

## Overview

TechDesk uses **three distinct data stores**:

| Store | Technology | Managed by | Survives restart? |
|---|---|---|---|
| [Replit local PostgreSQL](#1-replit-local-postgresql) | PostgreSQL + Drizzle ORM | Replit (built-in) | ✅ Yes |
| [In-memory case store](#2-in-memory-case-store) | Node.js heap | API server | ❌ No (seed on boot) |
| [External CRM database](#3-external-crm-database-azure-postgresql) | Azure PostgreSQL | Microsoft D365 | ✅ Yes (read-only) |

A fourth ephemeral store — the **[browser KB retry queue](#4-browser-kb-retry-queue)** — lives in
`localStorage` on the agent's device and is not server-side at all.

---

## 1. Replit Local PostgreSQL

**Purpose:** Authentication only — session management and agent identity.  
**ORM:** Drizzle ORM (`lib/db/src/schema/auth.ts`)  
**Connection:** injected by Replit via the built-in PostgreSQL add-on.

### Table: `sessions`

Stores Express session data for authenticated agents (managed by `connect-pg-simple`).

| Column | Type | Constraints | Description |
|---|---|---|---|
| `sid` | `varchar` | PRIMARY KEY | Session ID token (opaque string) |
| `sess` | `jsonb` | NOT NULL | Full session payload (user identity, expiry, etc.) |
| `expire` | `timestamp` | NOT NULL | When the session expires |

**Index:** `IDX_session_expire` on `expire` — used by the session store for efficient cleanup.

> ⚠️ Do not drop or alter this table. It is required by Replit Auth.

---

### Table: `users`

One row per authenticated agent. Populated on first login via OpenID Connect.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `varchar` | PRIMARY KEY, default `gen_random_uuid()` | Agent UUID |
| `email` | `varchar` | UNIQUE | Agent email address |
| `first_name` | `varchar` | — | Given name (from identity provider) |
| `last_name` | `varchar` | — | Family name (from identity provider) |
| `profile_image_url` | `varchar` | — | Avatar URL from identity provider |
| `created_at` | `timestamptz` | NOT NULL, default now() | Row creation time |
| `updated_at` | `timestamptz` | NOT NULL, default now(), auto-updated | Last upsert time |

**Relationships:**  
- `users.id` is the authoritative agent identifier across the cockpit.  
- The `sess.sess` JSONB blob in `sessions` contains the resolved `users` row (denormalized for speed; no FK enforced).

> ⚠️ Do not drop or alter this table. It is required by Replit Auth.

---

## 2. In-Memory Case Store

**Purpose:** Holds the live support queue — the cases agents work on.  
**Location:** `artifacts/api-server/src/lib/case-store.ts`  
**Persistence:** none — the store is seeded from `case-seed.ts` every time the API server starts.

Cases are purely in-memory by design: they are ephemeral work items, not a system of record.
The authoritative record lives in D365 CRM; TechDesk is a working surface on top of it.

### Shape: `StoredCase` (server-side)

The canonical shape held in the API server's memory and returned by `GET /api/cases`.

| Field | Type | Description |
|---|---|---|
| `id` | `string` | Case identifier, e.g. `"CASE-01042"` |
| `title` | `string` | Short summary of the issue |
| `status` | `string` | One of the `Status` values (see below) |
| `priority` | `string` | One of the `Priority` values (see below) |
| `slaSecondsRemaining` | `number` | Countdown to SLA breach, in seconds |
| `category` | `string` | Support category, e.g. `"Software"` |
| `assignedTo` | `string` | Agent name or ID currently owning the case |
| `resolvedAt` | `string` *(optional)* | ISO-8601 timestamp set when the cockpit records resolution |
| `resolvedInMinutes` | `number` *(optional)* | Minutes from creation to resolution (reported by cockpit) |

### Shape: `CaseRecord` (cockpit, pre-resolution)

Extended record used inside the cockpit before CRM data is joined. Stored in React state.

| Field | Type | Description |
|---|---|---|
| `id` | `string` | Case identifier |
| `title` | `string` | Case title |
| `accountId` | `string` | Foreign key → CRM `account.id` |
| `contactId` | `string` | Foreign key → CRM `contact.id` |
| `assetId` | `string \| null` | Foreign key → CRM `customerasset.id` (optional) |
| `priority` | `Priority` | `"CRITICAL"` \| `"HIGH"` \| `"MEDIUM"` \| `"LOW"` |
| `status` | `Status` | See status enum below |
| `slaSecondsRemaining` | `number` | SLA countdown in seconds |
| `description` | `string` | Full problem description |
| `category` | `string` | Support category |
| `owner` | `string` | Team or queue that owns the case |
| `assignedTo` | `string` | Individual agent assigned |
| `nextActionBy` | `string` | Who needs to act next |
| `createdAt` | `string` | ISO-8601 creation timestamp |
| `modifiedAt` | `string` | ISO-8601 last-modified timestamp |
| `aiSummary` | `string` | Auto-generated AI summary of the case |
| `log` | `LogEntry[]` | Ordered activity log (see below) |

### Shape: `Case` (cockpit, post-CRM join)

`Case` extends `CaseRecord` with display-friendly strings resolved from the CRM.
This is what the UI renders.

| Additional field | Type | Source |
|---|---|---|
| `customer` | `string` | `CrmAccount.name` resolved from `accountId` |
| `contact` | `string` | `CrmContact.name` resolved from `contactId` |
| `phone` | `string` | `CrmContact.phone` resolved from `contactId` |
| `asset` | `string` | `CrmAsset.name` resolved from `assetId` |
| `serialNumber` | `string` | `CrmAsset.serialNumber` resolved from `assetId` |

### Enum: `Status`

```
"New/Unassigned" | "Assigned" | "In Progress" |
"Solution Identified" | "Pending Resolution" | "Closed"
```

### Enum: `Priority`

```
"CRITICAL" | "HIGH" | "MEDIUM" | "LOW"
```

### Shape: `LogEntry`

Activity log entries attached to each case.

| Field | Type | Description |
|---|---|---|
| `id` | `string` | Unique entry ID |
| `type` | `string` | `"note"` \| `"call"` \| `"email"` \| `"system"` \| `"status_change"` \| `"created"` |
| `actor` | `string` | Agent name or system label that produced the entry |
| `timestamp` | `string` | ISO-8601 |
| `description` | `string` | Human-readable description of the event |

### Shape: `ResolutionData`

Payload submitted when an agent closes a case.

| Field | Type | Description |
|---|---|---|
| `type` | `string` | `"confirmed"` \| `"no_response"` |
| `rootCause` | `RootCause` | `"Hardware"` \| `"Software"` \| `"Configuration"` \| `"User Error"` \| `"Unknown"` |
| `summary` | `string` | Agent's written resolution summary |
| `steps` | `ResolutionStep[]` | Ordered list of steps taken (`{ id, text }`) |
| `saveToKB` | `boolean` | Whether to push to the Knowledge Base |
| `sendEmail` | `boolean` | Whether to send a resolution email to the customer |
| `confirmedAt` | `string` | ISO-8601 timestamp of confirmation |

---

## 3. External CRM Database (Azure PostgreSQL)

**Purpose:** Customer master data — accounts, contacts, and assets.  
**Host:** `fs-postgresql-prod.postgres.database.azure.com`  
**Database:** `D365crm`  
**Schema:** `crm`  
**Access:** read-only snapshot loaded into memory on API server startup.  
**Secret:** `D365CRM_DATABASE_URL` (Replit secret, never committed).

The API server fetches all rows once at boot via a paginated `LIMIT/OFFSET` scan and holds
them in-memory. This snapshot is the live source of truth for all CRM dropdowns and joins.

> TechDesk does **not** write to this database. All mutations happen inside D365.

### Table: `crm.account`

| Logical field | Notes |
|---|---|
| Account ID | Opaque string primary key |
| Account name | Trading name of the customer organisation |

CRM column names are mapped with a `col()` helper that tries multiple D365 name variants
(`accountid`, `account_id`, etc.) because the shadow schema may differ from documentation.

### Table: `crm.contact`

| Logical field | Notes |
|---|---|
| Contact ID | Opaque string primary key |
| Account ID | FK → `crm.account` |
| Full name | Concatenated from D365 first/last name columns |
| Phone number | Normalised to E.164 format on load |

### Table: `crm.customerasset`

| Logical field | Notes |
|---|---|
| Asset ID | Opaque string primary key |
| Account ID | FK → `crm.account` |
| Asset name | Product or device name |
| Serial number | Hardware serial number |

### Table: `crm.cf_servicelocation`

Custom entity capturing the physical service locations associated with accounts (field service addresses).

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `cf_servicelocationid` | `uuid` | NOT NULL | **Primary key** |
| `cf_name` | `text` | YES | Display name of the service location |
| `cf_servicelocid` | `text` | YES | Internal service location reference ID |
| `cf_fsa_servicelocid` | `text` | YES | Field Service Automation location ID |
| `cf_addressname` | `text` | YES | Human-readable address label |
| `cf_street1` | `text` | YES | Street line 1 |
| `cf_street2` | `text` | YES | Street line 2 |
| `cf_street3` | `text` | YES | Street line 3 |
| `cf_city` | `text` | YES | City |
| `cf_state` | `text` | YES | State / province |
| `cf_zippostalcode` | `text` | YES | Postal / ZIP code |
| `cf_countryregion` | `text` | YES | Country or region |
| `cf_customeraddressguid` | `uuid` | YES | Reference to the parent customer address record |
| `cf_specialinstructions` | `text` | YES | Free-text site access or dispatch notes |
| `cf_dontsendreminder` | `boolean` | YES | Suppress appointment reminder emails |
| `cf_account` | `uuid` | YES | FK → `crm.account.accountid` |
| `cf_serviceterritory` | `uuid` | YES | FK → service territory lookup |
| `cf_servicecontact` | `uuid` | YES | FK → `crm.contact.contactid` (on-site contact) |
| `ownerid` | `uuid` | YES | Owning user or team |
| `owninguser` | `uuid` | YES | FK → `crm.systemuser.systemuserid` |
| `owningbusinessunit` | `uuid` | YES | Owning business unit |
| `createdby` | `uuid` | YES | FK → `crm.systemuser.systemuserid` |
| `modifiedby` | `uuid` | YES | FK → `crm.systemuser.systemuserid` |
| `createdon` | `timestamp` | YES | Record creation timestamp (UTC) |
| `modifiedon` | `timestamp` | YES | Last modified timestamp (UTC) |
| `statecode` | `integer` | YES | `0` = Active, `1` = Inactive |
| `statuscode` | `integer` | YES | Sub-status within `statecode` |
| `utcconversiontimezonecode` | `integer` | YES | UTC offset code for local time display |
| `timezoneruleversionnumber` | `integer` | YES | DST rule version |
| `is_deleted` | `boolean` | YES | Soft-delete flag (sync layer) |
| `deleted_on` | `timestamp` | YES | Soft-delete timestamp |
| `raw_json` | `jsonb` | YES | Full D365 API payload (source of truth for unmapped fields) |
| `synced_on` | `timestamp` | YES | When this row was last synced from D365 |

---

### Table: `crm.systemuser`

D365 system users — includes support agents, supervisors, integration accounts, and bot identities. Used to resolve `ownerid`, `createdby`, `modifiedby`, and `assignedTo` references across all CRM tables.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `systemuserid` | `uuid` | NOT NULL | **Primary key** |
| `fullname` | `text` | YES | Display name (first + last) |
| `firstname` | `text` | YES | Given name |
| `middlename` | `text` | YES | Middle name |
| `lastname` | `text` | YES | Family name |
| `title` | `text` | YES | Formal title (e.g. "Ms.", "Dr.") |
| `jobtitle` | `text` | YES | Job title |
| `domainname` | `text` | YES | Active Directory / Entra domain login |
| `internalemailaddress` | `text` | YES | Corporate email address |
| `windowsliveid` | `text` | YES | Microsoft Account / Live ID |
| `personalemailaddress` | `text` | YES | Personal email |
| `sharepointemailaddress` | `text` | YES | SharePoint email |
| `mobilephone` | `text` | YES | Mobile phone number |
| `homephone` | `text` | YES | Home phone number |
| `address1_telephone1` | `text` | YES | Primary address phone |
| `address1_fax` | `text` | YES | Fax number |
| `address1_city` | `text` | YES | City |
| `address1_stateorprovince` | `text` | YES | State or province |
| `address1_postalcode` | `text` | YES | Postal / ZIP code |
| `address1_country` | `text` | YES | Country |
| `address1_line1` | `text` | YES | Street line 1 |
| `address1_line2` | `text` | YES | Street line 2 |
| `address1_line3` | `text` | YES | Street line 3 |
| `address1_composite` | `text` | YES | Full address as a single formatted string |
| `address1_addressid` | `uuid` | YES | Address record ID |
| `address1_addresstypecode` | `integer` | YES | Address type lookup code |
| `businessunitid` | `uuid` | YES | FK → business unit |
| `organizationid` | `uuid` | YES | FK → D365 organisation |
| `siteid` | `uuid` | YES | FK → site/office |
| `queueid` | `uuid` | YES | Default queue for work item routing |
| `territoryid` | `uuid` | YES | Sales/service territory |
| `defaultmailbox` | `uuid` | YES | Default mailbox record |
| `mobileofflineprofileid` | `uuid` | YES | Mobile offline profile |
| `parentsystemuserid` | `uuid` | YES | Manager / parent user FK (self-referential) |
| `calendarid` | `uuid` | YES | User calendar |
| `cf_companystructure` | `uuid` | YES | Custom: company structure node |
| `cf_maptoax` | `boolean` | YES | Custom: map user to AX/finance system |
| `cf_axemployeepersonnelnumber` | `text` | YES | Custom: AX employee personnel number |
| `cf_warehouse` | `uuid` | YES | Custom: default warehouse FK |
| `cf_warehouseid` | `text` | YES | Custom: warehouse identifier string |
| `cf_warehousename` | `text` | YES | Custom: warehouse display name |
| `transactioncurrencyid` | `uuid` | YES | Default currency |
| `exchangerate` | `numeric` | YES | Exchange rate relative to base currency |
| `ownerid` | `uuid` | YES | Record owner |
| `createdby` | `uuid` | YES | FK → `crm.systemuser.systemuserid` |
| `modifiedby` | `uuid` | YES | FK → `crm.systemuser.systemuserid` |
| `createdonbehalfby` | `uuid` | YES | Delegate who created the record on behalf of another |
| `isdisabled` | `boolean` | YES | `true` = account disabled / inactive |
| `disabledreason` | `text` | YES | Reason the account was disabled |
| `islicensed` | `boolean` | YES | Has an active D365 licence |
| `isintegrationuser` | `boolean` | YES | Service / integration account (not a human) |
| `issyncwithdirectory` | `boolean` | YES | Synced from Azure Active Directory |
| `displayinserviceviews` | `boolean` | YES | Appears in service scheduling views |
| `setupuser` | `boolean` | YES | Has setup/admin privileges |
| `accessmode` | `integer` | YES | `0`=Read-Write, `1`=Admin, `2`=Read, `3`=Support, `4`=Non-interactive, `5`=Delegated Admin |
| `caltype` | `integer` | YES | Licence / CAL type code |
| `invitestatuscode` | `integer` | YES | Invitation status |
| `incomingemaildeliverymethod` | `integer` | YES | How inbound email is delivered |
| `outgoingemaildeliverymethod` | `integer` | YES | How outbound email is sent |
| `preferredemailcode` | `integer` | YES | Preferred email address type |
| `preferredphonecode` | `integer` | YES | Preferred phone type |
| `preferredaddresscode` | `integer` | YES | Preferred address type |
| `emailrouteraccessapproval` | `integer` | YES | Email router access approval status |
| `userlicensetype` | `integer` | YES | Licence type |
| `systemmanagedusertype` | `integer` | YES | System-managed user type (e.g. bot) |
| `azureactivedirectoryobjectid` | `uuid` | YES | Entra ID (Azure AD) object ID |
| `azurestate` | `integer` | YES | Azure sync state |
| `azuredeletedon` | `timestamp` | YES | When deleted from Entra ID |
| `userpuid` | `text` | YES | Microsoft Passport Unique ID |
| `identityid` | `integer` | YES | Internal identity record ID |
| `msdyn_botprovider` | `integer` | YES | Bot provider type |
| `msdyn_bothandle` | `text` | YES | Bot handle / name |
| `msdyn_botapplicationid` | `text` | YES | Bot application (App Registration) ID |
| `msdyn_botdescription` | `text` | YES | Bot description |
| `msdyn_botendpoint` | `text` | YES | Bot messaging endpoint URL |
| `msdyn_usertype` | `integer` | YES | Omnichannel user type |
| `msdyn_agenttype` | `integer` | YES | `0`=Human, `1`=Bot |
| `msdyn_capacity` | `integer` | YES | Max concurrent conversations |
| `msdyn_activeconversationlimit` | `integer` | YES | Hard cap on active conversations |
| `msdyn_gdproptout` | `boolean` | YES | GDPR analytics opt-out |
| `createdon` | `timestamp` | YES | Record creation timestamp (UTC) |
| `modifiedon` | `timestamp` | YES | Last modified timestamp (UTC) |
| `versionnumber` | `bigint` | YES | Optimistic concurrency version |
| `timezoneruleversionnumber` | `integer` | YES | DST rule version |
| `is_deleted` | `boolean` | YES | Soft-delete flag (sync layer) |
| `deleted_on` | `timestamp` | YES | Soft-delete timestamp |
| `raw_json` | `jsonb` | YES | Full D365 API payload |
| `synced_on` | `timestamp` | YES | When this row was last synced from D365 |

---

### Row counts (as of last load)

| Table | Rows |
|---|---|
| `crm.account` | ~11,802 |
| `crm.contact` | ~36,200 |
| `crm.customerasset` | ~44,053 |
| `crm.cf_servicelocation` | (read-only reference — not currently loaded into memory cache) |
| `crm.systemuser` | (read-only reference — not currently loaded into memory cache) |

### Relationships

```
crm.account  1──┬──* crm.contact
                ├──* crm.customerasset
                └──* crm.cf_servicelocation (cf_account)

crm.systemuser  1──* crm.cf_servicelocation (owninguser, createdby, modifiedby)
crm.systemuser  1──* crm.contact            (ownerid, createdby, modifiedby)
crm.systemuser  1──* crm.customerasset      (ownerid, createdby, modifiedby)
crm.systemuser  (self-referential via parentsystemuserid for manager hierarchy)
```

A `CaseRecord` holds `accountId`, `contactId`, and `assetId` as opaque strings.
The cockpit's CRM layer resolves them to display names at render time — no foreign-key
constraints exist in the local in-memory store.

---

## 4. Browser KB Retry Queue

**Purpose:** Ensures Knowledge Base articles that fail to save (e.g. SharePoint outage)
are not lost — they are queued locally and retried automatically on the next session.  
**Storage:** `localStorage`, key `cockpit:kbQueue`  
**Location:** `artifacts/support-cockpit/src/lib/kbQueue.ts`  
**Survives:** tab close, page refresh, and browser restart (not device wipe).

### Shape: `QueuedKBArticle`

| Field | Type | Description |
|---|---|---|
| `caseId` | `string` | Case this article belongs to |
| `caseTitle` | `string` | Case title at the time of failure |
| `rootCause` | `string` | Resolution root cause category |
| `category` | `string` | Support category |
| `summary` | `string` | Agent's resolution summary |
| `steps` | `{ id, text }[]` | Ordered resolution steps |
| `queuedAt` | `number` | Unix timestamp (ms) when the article was first queued |

Articles older than **7 days** (`KB_QUEUE_STALE_MS`) show a persistent warning toast
on mount instead of being silently retried, prompting the agent to discard or manually resubmit.

---

## Relationship Map

```
┌─────────────────────────────────────────┐
│  Replit local PostgreSQL                │
│  ┌──────────┐   ┌─────────────────────┐ │
│  │ sessions │   │ users               │ │
│  │ sid (PK) │   │ id (PK, UUID)       │ │
│  │ sess     │   │ email               │ │
│  │ expire   │   │ first_name          │ │
│  └──────────┘   │ last_name           │ │
│                 │ profile_image_url   │ │
│                 │ created_at          │ │
│                 │ updated_at          │ │
│                 └─────────────────────┘ │
└─────────────────────────────────────────┘
           (users.id = case.assignedTo logically,
            no DB-level FK)
                        │
                        ▼
┌─────────────────────────────────────────┐
│  In-memory case store (API server)      │
│  StoredCase / CaseRecord                │
│  id, title, status, priority,           │
│  slaSecondsRemaining, category,         │
│  assignedTo, log[], resolvedAt …        │
│                                         │
│  accountId ─────┐                       │
│  contactId ─────┼──► CRM join layer     │
│  assetId ───────┘                       │
└─────────────────────────────────────────┘
                        │
                        ▼
┌─────────────────────────────────────────┐
│  External CRM — Azure PostgreSQL        │
│  (read-only snapshot, schema: crm)      │
│                                         │
│  crm.account  ──┬──* crm.contact        │
│                 └──* crm.customerasset  │
└─────────────────────────────────────────┘

┌─────────────────────────────────────────┐
│  Browser localStorage (per agent)       │
│  key: cockpit:kbQueue                   │
│  QueuedKBArticle[] (retry queue)        │
└─────────────────────────────────────────┘
```

---

*Last updated: 2026-08-07*
