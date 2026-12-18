# Call Integration Technical Guide
## Tech Support Agent Cockpit — Telephony Options

**Date:** August 2026  
**Audience:** Engineering leads, IT admins, Microsoft 365 / Azure administrators  
**Purpose:** Full technical reference for integrating inbound + outbound VoIP calling into the Support Cockpit, covering four provider options with step-by-step external setup, permission requirements, architecture diagrams, and environment configuration.

---

## Table of Contents

1. [Architecture Overview — All Options](#1-architecture-overview)
2. [Option A — Microsoft Teams + Direct Routing (Recommended for MS365 shops)](#2-option-a--microsoft-teams--direct-routing)
3. [Option B — Azure Communication Services (ACS)](#3-option-b--azure-communication-services)
4. [Option C — Momentum Telecom Native SIP/WebRTC](#4-option-c--momentum-telecom-native-sipwebrtc)
5. [Option D — Twilio Programmable Voice](#5-option-d--twilio-programmable-voice)
6. [Side-by-Side Comparison](#6-side-by-side-comparison)
7. [Environment Variables Reference](#7-environment-variables-reference)
8. [In-App Features Built for All Options](#8-in-app-features-built-for-all-options)

---

## 1. Architecture Overview

### Call Flow — Inbound (all options)

```
Customer dials support number
        │
        ▼
[Telephony Provider]  ← Momentum DID / Azure ACS number / Twilio number / Teams DDI
        │
        │  Webhook / SIP INVITE / Graph event
        ▼
[API Server]  ──►  /api/calls/incoming
        │             • Identify caller number
        │             • Search CRM contacts by number
        │             • Mint agent token / route to agent
        │
        ▼
[Cockpit Browser]
        │  Receives inbound notification (WebSocket / polling)
        │  Shows caller info + matched CRM contact
        │  Agent clicks Accept
        │
        ▼
[Audio RTP/WebRTC]  ←── Direct media (ACS / Twilio / SIP)
   OR
[Teams Desktop]    ←── Audio stays in Teams (Option A)
```

### Call Flow — Outbound (all options)

```
Agent clicks [Call] on CRM contact / case
        │
        ▼
[Cockpit Browser]
        │  POST /api/calls/outbound  { to: "+12025551234", agentId }
        │
        ▼
[API Server]  ──►  Initiates call via provider SDK/API
        │
        ▼
[Telephony Provider]  ──►  Dials customer
        │
        ▼
[Audio RTP/WebRTC] ←── Bridges agent browser + customer PSTN
   OR
[Teams]           ←── Teams app rings on agent's device (Option A)
```

### Post-Call Flow (all options)

```
Call ends (hang-up or disconnect)
        │
        ▼
Provider fires call-end webhook  ──►  POST /api/calls/completed
        │                               • Duration, recording URL, transcript
        │
        ▼
[Cockpit Browser]
        │  Shows "Add call summary" modal
        │  Agent selects / creates case
        │  Enters summary notes
        │
        ▼
POST /api/cases/:caseId/log
        │  type: "call"
        │  description: agent summary + duration + caller number
        │
        ▼
D365 CRM  techdesk_case_log table  (already implemented)
```

---

## 2. Option A — Microsoft Teams + Direct Routing

### What This Option Provides

- Audio lives in Teams (desktop app, mobile, or Teams web)
- Cockpit shows caller identity, CRM match, and call controls (hold, transfer, hang up) via Graph API
- Inbound calls ring the agent's Teams app; cockpit shows a notification panel
- Outbound calls are initiated from cockpit, audio bridges through Teams
- No additional phone number required if Momentum is already the SBC

---

### 2.1 How It Works — Technical Flow

```
┌─────────────────────────────────────────────────────────────┐
│                    Microsoft 365 Tenant                     │
│                                                             │
│   Customer calls DID  ──►  Teams Phone System              │
│                                │                           │
│                    Direct Routing (SBC)                     │
│                                │                           │
│                    Momentum Telecom SBC ◄──── PSTN          │
│                                │                           │
│   Teams routes call ──►  Agent's Teams client               │
│                                │                           │
│   Graph API fires  ──►  /communications/calls webhook       │
└─────────────────────────────────────────────────────────────┘
                                 │
                    POST to your API Server
                    (call event: callerNumber, callId, state)
                                 │
                    Cockpit browser receives notification
                    Shows caller info, CRM match
                    Agent answers in Teams (audio)
                    Cockpit shows: Hold / Transfer / Hang Up buttons
```

---

### 2.2 External Setup — Step by Step

#### Step 1 — Microsoft 365 Tenant Prerequisites

Confirm these are in place before starting:

- [ ] Microsoft 365 tenant with global admin access
- [ ] Teams admin center access (`https://admin.teams.microsoft.com`)
- [ ] Azure Active Directory admin access (`https://portal.azure.com`)
- [ ] At least one agent has **Teams Phone Standard** or **Teams Phone with Calling Plan** license

> **License cost:** Teams Phone Standard is ~$8 USD/user/month (add-on to M365 Business/Enterprise).  
> Without it, Graph call control APIs will return 403.

---

#### Step 2 — Enable Teams Phone System

1. Go to [Microsoft 365 admin center](https://admin.microsoft.com)
2. Navigate to **Billing → Licenses**
3. Assign **Microsoft Teams Phone Standard** to each support agent
4. Wait up to 24 hours for license propagation

---

#### Step 3 — Configure Direct Routing (Momentum as SBC)

> Skip this if agents will use Teams Calling Plans (Microsoft-hosted PSTN). Direct Routing is for bringing your existing Momentum numbers into Teams.

**3a. Ask Momentum Telecom to configure their SBC for Direct Routing:**

Tell your Momentum account manager:
- You need Momentum's SBC (Session Border Controller) configured as a Microsoft Teams Direct Routing SBC
- You need the SBC FQDN (e.g. `sbc.momentumtelecom.com`)
- Ask for the SBC TLS certificate (must be from a trusted CA, not self-signed)
- Confirm SBC supports SIP over TLS port 5067 (Teams requirement)

**3b. Add SBC in Teams Admin Center:**

1. Open [Teams Admin Center](https://admin.teams.microsoft.com)
2. Navigate to **Voice → Direct Routing**
3. Click **+ Add SBC**
4. Enter the SBC FQDN provided by Momentum (e.g. `sbc.momentumtelecom.com`)
5. Toggle **Enabled** → ON
6. Set SIP signaling port: **5067**
7. Enable **Send SIP options** → ON
8. Save and wait for SBC status to show **Active** (up to 1 hour)

**3c. Create a Voice Routing Policy:**

1. In Teams Admin Center → **Voice → Voice routing policies**
2. Click **+ Add**
3. Name it: `MomentumSupportPolicy`
4. Add a PSTN usage record (create one named `SupportCalls`)
5. Link a voice route: pattern `.*` → SBC FQDN
6. Save

**3d. Assign numbers to agents:**

1. Teams Admin Center → **Voice → Phone numbers**
2. Click **+ Add** (or port existing Momentum numbers via **Port order**)
3. Assign each DID to the relevant agent's M365 account

---

#### Step 4 — Register an Azure AD App for Graph API

This app gives your API server permission to control calls via Graph.

1. Go to [Azure Portal → App registrations](https://portal.azure.com/#view/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/~/RegisteredApps)
2. Click **+ New registration**
3. Name: `SupportCockpit-CallControl`
4. Supported account types: **Accounts in this organizational directory only**
5. Redirect URI: leave blank (this is a daemon/service app, no user login)
6. Click **Register**

7. Copy and save:
   - **Application (client) ID**
   - **Directory (tenant) ID**

8. Go to **Certificates & secrets → + New client secret**
   - Description: `cockpit-call-control`
   - Expiry: 24 months
   - Click **Add** → copy the **Value** immediately (shown once)

---

#### Step 5 — Grant Graph API Permissions

Still in the App registration:

1. Go to **API permissions → + Add a permission → Microsoft Graph → Application permissions**
2. Add ALL of these:

| Permission | Purpose |
|---|---|
| `Calls.Initiate.All` | Start outbound calls on behalf of agents |
| `Calls.InitiateGroupCall.All` | Start conference / transfer calls |
| `Calls.JoinGroupCall.All` | Join existing calls (transfer, barge) |
| `Calls.JoinGroupCallAsGuest.All` | Join as observer (supervisor listen-in) |
| `Calls.AccessMedia.All` | Access real-time audio media (needed for recording/transcription) |
| `OnlineMeetings.ReadWrite.All` | Create/manage online meetings (optional — for scheduled callbacks) |

3. Click **Grant admin consent for [your tenant]** → Confirm
4. All permissions should show a green ✅ checkmark under **Status**

> **Important:** These are **Application** permissions (daemon), not delegated. They require admin consent. Without admin consent the app will get 403 on all call APIs.

---

#### Step 6 — Register a Call Notification Webhook (Bot Endpoint)

Graph delivers call events (incoming call, call state changes, call ended) to a webhook you host.

1. Your API server must be publicly reachable (Replit deployment URL or ngrok for local dev)
2. The webhook endpoint will be: `https://your-domain.com/api/calls/notifications`
3. This endpoint must respond to Graph's validation challenge (a `validationToken` query param GET request) — this is implemented in the app

**Register the bot application:**

Graph call notifications use the Bot Framework registration. You need to register a bot:

1. Go to [Azure Portal → Bot Services](https://portal.azure.com/#view/Microsoft_Azure_Marketplace/GalleryItemDetailsBladeNopdl/id/Microsoft.BotService)
2. Click **Create → Azure Bot**
3. Bot handle: `SupportCockpitBot`
4. Subscription: your Azure subscription
5. Resource group: create or use existing
6. **Microsoft App ID**: use the **same App ID** from Step 4
7. Click **Review + Create → Create**

After creation:
1. In the Bot resource → **Configuration**
2. Set **Messaging endpoint**: `https://your-domain.com/api/calls/notifications`
3. Note the **Bot ID** (same as App ID from Step 4)

---

#### Step 7 — Configure the Application in Teams

To enable call functionality in Teams for the bot:

1. Go to [Teams Admin Center → Teams apps → Manage apps](https://admin.teams.microsoft.com/policies/manage-apps)
2. Upload a custom Teams app manifest (we generate this — it declares the bot's call capabilities)
3. Approve the app for your organization

The manifest declares:
```json
{
  "bots": [{
    "botId": "<your-app-id>",
    "supportsFiles": false,
    "isNotificationOnly": false,
    "supportsCalling": true,
    "supportsVideo": false
  }]
}
```

---

#### Step 8 — Verify the Setup

Run these checks before starting development:

```bash
# 1. Get an access token
curl -X POST https://login.microsoftonline.com/{TENANT_ID}/oauth2/v2.0/token \
  -d "grant_type=client_credentials" \
  -d "client_id={CLIENT_ID}" \
  -d "client_secret={CLIENT_SECRET}" \
  -d "scope=https://graph.microsoft.com/.default"

# 2. Verify call permissions — list communications calls
curl -H "Authorization: Bearer {access_token}" \
  https://graph.microsoft.com/v1.0/communications/calls

# Expected: empty list or 200 OK (not 403)
```

---

### 2.3 Required Graph Permissions Summary (Option A)

| Permission | Type | Why Needed |
|---|---|---|
| `Calls.Initiate.All` | Application | Outbound calls |
| `Calls.InitiateGroupCall.All` | Application | Conference / transfer |
| `Calls.JoinGroupCall.All` | Application | Supervisor barge-in |
| `Calls.JoinGroupCallAsGuest.All` | Application | Supervisor listen-in |
| `Calls.AccessMedia.All` | Application | Recording, real-time audio access |
| `OnlineMeetings.ReadWrite.All` | Application | Scheduled callbacks (optional) |

> All require **Admin Consent** from a Global Admin or Privileged Role Administrator.

---

### 2.4 Environment Variables (Option A)

```env
# Already in use for Graph email/Teams messaging:
GRAPH_TENANT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
GRAPH_CLIENT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
GRAPH_CLIENT_SECRET=your-secret-value

# New for call control:
TEAMS_BOT_APP_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx   # same as CLIENT_ID
TEAMS_BOT_APP_PASSWORD=your-secret-value                 # same as CLIENT_SECRET
CALLS_WEBHOOK_SECRET=random-32-char-string               # validates Graph webhook payloads
SUPPORT_DID=+12025551234                                 # inbound support number
```

---

## 3. Option B — Azure Communication Services

### 3.1 How It Works

```
┌──────────────────────────────────────────────────────────────┐
│                    Azure                                     │
│                                                             │
│   ACS Resource  ←── Phone number purchased/ported in Azure  │
│        │                                                     │
│        │  Event Grid                                         │
│        ▼                                                     │
│   Event subscription  ──►  POST /api/calls/acs-events       │
└─────────────────────────────────────────────────────────────┘
         │
         │  ACS JavaScript SDK (browser)
         ▼
Cockpit Browser  ←──WebRTC──►  ACS media servers  ←──►  PSTN customer
         │
         ▼
Agent accepts call, audio plays in browser
```

---

### 3.2 External Setup — Step by Step

#### Step 1 — Create Azure Communication Services Resource

1. Go to [Azure Portal](https://portal.azure.com)
2. Search **"Communication Services"** → Click **+ Create**
3. Fill in:
   - Subscription: your subscription
   - Resource group: create or use existing (e.g. `support-cockpit-rg`)
   - Resource name: `support-cockpit-acs`
   - Data location: `United States` (or your region)
4. Click **Review + Create → Create**
5. Wait ~2 minutes for deployment

#### Step 2 — Get Connection String

1. Open the ACS resource → **Keys**
2. Copy **Connection string** (Primary) — format:  
   `endpoint=https://support-cockpit-acs.communication.azure.com/;accesskey=XXXXXX==`

#### Step 3 — Acquire or Port a Phone Number

1. ACS resource → **Phone numbers → + Get**
2. Choose:
   - **Number type:** Toll-free or Local
   - **Features:** Inbound calls + Outbound calls
   - **Country:** United States (or your country)
3. Choose a number → **Buy**

> **To port Momentum numbers into ACS:** ACS resource → **Phone numbers → Port →** follow the porting wizard. Porting takes 2–4 weeks.

#### Step 4 — Configure Event Grid for Inbound Call Events

1. ACS resource → **Events → + Event subscription**
2. Name: `IncomingCallHandler`
3. Event types: select **Incoming Call**
4. Endpoint type: **Webhook**
5. Endpoint URL: `https://your-domain.com/api/calls/acs-events`
6. Azure will send a validation request — your endpoint must respond with `validationResponse` (handled in app code)

#### Step 5 — Register an Azure AD App (for server-side token generation)

Agents get short-lived ACS identity tokens minted by your server. This requires a service principal:

1. Azure Portal → **App registrations → + New registration**
2. Name: `SupportCockpit-ACS`
3. Supported account types: **Single tenant**
4. No redirect URI needed
5. Register → copy **Application ID** and **Tenant ID**
6. **Certificates & secrets → + New client secret** → copy value

#### Step 6 — Assign ACS RBAC Role

1. ACS resource → **Access control (IAM) → + Add role assignment**
2. Role: **Contributor** (or **Communication Services Contributor** if available)
3. Members: select the app registered in Step 5
4. Save

#### Step 7 — Enable PSTN Calling (Calling Plan)

ACS requires a calling plan to make/receive PSTN calls:

1. ACS resource → **Calling → Calling Plan**
2. Select **Direct Offer** (Microsoft-billed PSTN) and choose your country
3. Accept terms → Enable

> Alternatively configure **Direct Routing** to bring Momentum's SIP trunk into ACS (similar to Teams Direct Routing setup).

---

### 3.3 Required Permissions (Option B)

| What | Where | Role / Permission |
|---|---|---|
| ACS Connection String | ACS resource → Keys | Resource Owner or Contributor |
| Mint user tokens | ACS SDK (server) | Connection string with full access |
| Event Grid webhook | ACS Events | Azure subscription Contributor |
| Azure AD App | App Registrations | Global Admin or Application Admin |
| PSTN calling plan | ACS Calling | ACS Owner + billing admin |

---

### 3.4 Environment Variables (Option B)

```env
ACS_CONNECTION_STRING=endpoint=https://....communication.azure.com/;accesskey=XXXX==
ACS_PHONE_NUMBER=+12025551234
AZURE_TENANT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_CLIENT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
AZURE_CLIENT_SECRET=your-secret-value
ACS_EVENT_GRID_SECRET=random-32-char-string
```

---

## 4. Option C — Momentum Telecom Native SIP/WebRTC

### 4.1 How It Works

```
Cockpit Browser
└── SIP.js library
    └── WebSocket connection  ──►  Momentum SIP WSS server
                                   (wss://sip.momentumtelecom.com:7443)
                                         │
                                   SIP registration (per agent)
                                         │
                          Inbound: INVITE arrives from Momentum
                          Outbound: INVITE sent to Momentum → PSTN
                                         │
                             WebRTC audio (SRTP/DTLS)
```

---

### 4.2 External Setup — Step by Step

#### Step 1 — Confirm WebRTC/WebSocket Support with Momentum

Contact your Momentum account manager and ask:

> "Can our agents register a browser-based WebRTC SIP softphone using SIP over WebSocket (WSS)? We need the WSS server URI and port, and confirmation that WebRTC media (SRTP/DTLS) is supported for browser clients."

Get in writing:
- [ ] WSS server URI (e.g. `wss://sip.momentumtelecom.com:7443`)
- [ ] SIP domain/realm (e.g. `yourdomain.momentumtelecom.com`)
- [ ] Confirmation that agents can have SIP credentials for browser registration

#### Step 2 — Get Per-Agent SIP Credentials

Ask Momentum to provision a SIP user for each support agent:

| Field | Example |
|---|---|
| SIP username | `agent1@yourdomain.momentumtelecom.com` |
| SIP password | `SecurePassword123!` |
| SIP display name | `Jane Smith` |
| Inbound DID routed to this user | `+12025551001` |

> **Security note:** These SIP credentials must be stored as server-side secrets (never exposed to the browser). Your API server mints a short-lived session token for the browser that proxies SIP registration.

#### Step 3 — STUN/TURN Configuration

WebRTC requires ICE (Interactive Connectivity Establishment) for NAT traversal:

- **STUN server** (free): `stun:stun.l.google.com:19302` — sufficient for most home/office networks
- **TURN server** (required for strict corporate firewalls/symmetric NAT):
  - Ask Momentum if they provide a TURN server
  - OR deploy Coturn on a small Azure/AWS VM
  - OR use a managed TURN service (Twilio's Network Traversal Service: ~$0.40/GB)

#### Step 4 — Firewall Requirements

Work with your network/IT team to open:

| Port / Protocol | Direction | Purpose |
|---|---|---|
| TCP 443 / WSS | Outbound | SIP signaling to Momentum |
| TCP 7443 / WSS | Outbound | SIP signaling (alternate port) |
| UDP 10000-60000 | Outbound | WebRTC RTP media |
| UDP 3478 | Outbound | STUN |
| TCP/UDP 5349 | Outbound | TURNS (TURN over TLS) |

#### Step 5 — Test SIP Registration

Before building, test with a SIP client (e.g. [Zoiper](https://www.zoiper.com) or [Linphone](https://www.linphone.org)):

1. Open Zoiper → Accounts → + Add account
2. SIP: `username@momentumtelecom.com`
3. Password: your SIP password
4. Transport: TLS → Server: Momentum WSS host
5. Should register as **Online** within 10 seconds

---

### 4.3 Required Permissions / Credentials (Option C)

| What | Who Provides It |
|---|---|
| WebSocket SIP server URI | Momentum account manager |
| SIP domain | Momentum account manager |
| Per-agent SIP username + password | Momentum admin portal or account manager |
| Inbound DID routing | Momentum admin portal |
| STUN/TURN server | Google (STUN free) / Momentum / self-hosted |

No Azure AD permissions required.

---

### 4.4 Environment Variables (Option C)

```env
MOMENTUM_WSS_URI=wss://sip.momentumtelecom.com:7443
MOMENTUM_SIP_DOMAIN=yourdomain.momentumtelecom.com
MOMENTUM_STUN_SERVER=stun:stun.l.google.com:19302
MOMENTUM_TURN_SERVER=turn:turn.yourdomain.com:5349
MOMENTUM_TURN_USERNAME=turnuser
MOMENTUM_TURN_PASSWORD=turnpassword

# Per-agent credentials stored per user in DB, not env vars
# (API server fetches agent's SIP creds from DB on login)
```

---

## 5. Option D — Twilio Programmable Voice

### 5.1 How It Works

```
Cockpit Browser
└── @twilio/voice-sdk
    └── Connects to Twilio Edge network via WebRTC
              │
    GET /api/calls/token  ──►  API server mints Twilio Access Token
              │                 (valid 1 hour, scoped to agent identity)
              │
    Inbound: Twilio phone number receives call
             ──►  POST /api/calls/twiml-incoming  (TwiML webhook)
             ──►  API server returns TwiML: <Dial><Client>agent1</Client></Dial>
             ──►  Twilio connects customer to agent's browser
              │
    Outbound: Browser SDK calls Twilio edge
              ──►  POST /api/calls/twiml-outbound
              ──►  API server returns TwiML: <Dial><Number>+1...</Number></Dial>
```

---

### 5.2 External Setup — Step by Step

#### Step 1 — Create Twilio Account

1. Go to [twilio.com](https://www.twilio.com) → **Sign up** (or use existing account)
2. Verify email and phone number
3. From the [Twilio Console](https://console.twilio.com), copy:
   - **Account SID** (starts with `AC...`)
   - **Auth Token** (shown under Account SID)

#### Step 2 — Buy a Phone Number

1. Console → **Phone Numbers → Manage → Buy a number**
2. Filters: Country = US, Capabilities = Voice (inbound + outbound)
3. Select a number → **Buy** (~$1.15/month)

> To port Momentum numbers to Twilio: Console → **Phone Numbers → Port & Host → Port a number** → 2–4 week process.

#### Step 3 — Create a TwiML Application

A TwiML App defines the webhooks Twilio calls when a call event occurs:

1. Console → **Voice → TwiML Apps → + Create new app**
2. Name: `SupportCockpit`
3. **Voice Request URL:** `https://your-domain.com/api/calls/twiml-incoming` (POST)
4. **Status Callback URL:** `https://your-domain.com/api/calls/status` (POST)
5. Save → copy the **TwiML App SID** (starts with `AP...`)

#### Step 4 — Create an API Key

Never use the master Auth Token in application code. Create a scoped API key:

1. Console → **Account → API keys & tokens → Create API key**
2. Key type: **Standard**
3. Name: `support-cockpit-voice`
4. Create → copy:
   - **API Key SID** (starts with `SK...`)
   - **API Key Secret** (shown once)

#### Step 5 — Configure Inbound Number

1. Console → **Phone Numbers → Manage → Active numbers** → click your number
2. Under **Voice Configuration**:
   - Configure with: **TwiML App**
   - TwiML App: select `SupportCockpit`
3. Save

#### Step 6 — Enable Geographic Permissions (for outbound)

1. Console → **Voice → Settings → Geo permissions**
2. Enable the countries your agents will call
3. At minimum: enable **United States** and **Canada**

---

### 5.3 Required Permissions (Option D)

| What | Where | Level |
|---|---|---|
| Account SID | Twilio Console dashboard | Account owner |
| Auth Token | Twilio Console dashboard | Account owner |
| API Key + Secret | Console → API keys | Account owner or Administrator |
| TwiML App SID | Console → Voice → TwiML Apps | Account admin |
| Phone number | Console → Phone numbers | Billing + Account admin |
| Geo permissions | Console → Voice → Settings | Account admin |

---

### 5.4 Environment Variables (Option D)

```env
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your-auth-token
TWILIO_API_KEY_SID=SKxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_API_KEY_SECRET=your-api-key-secret
TWILIO_TWIML_APP_SID=APxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_PHONE_NUMBER=+12025551234
```

---

## 6. Side-by-Side Comparison

| | Option A — Teams + Direct Routing | Option B — Azure ACS | Option C — Momentum SIP | Option D — Twilio |
|---|---|---|---|---|
| **Audio location** | Teams app (desktop/mobile) | Browser (WebRTC) | Browser (WebRTC) | Browser (WebRTC) |
| **Cockpit role** | Control panel + caller info | Full softphone | Full softphone | Full softphone |
| **Uses Momentum contract** | ✅ Yes (as SBC) | ❌ No (parallel cost) | ✅ Yes | ❌ No (parallel cost) |
| **New licensing cost** | Teams Phone ~$8/user/month | ACS PSTN per-minute | $0 (existing contract) | ~$1.15/number + per-minute |
| **Call recording** | ✅ Teams / Compliance recording | ✅ ACS built-in | ❌ Depends on Momentum | ✅ Built-in |
| **Transcription** | ✅ Teams + Azure AI | ✅ Azure AI Speech | ❌ No | ✅ Twilio Intelligence |
| **Supervisor barge/listen** | ✅ Graph API | ✅ ACS participant add | ❌ SIP-only | ✅ Conference API |
| **Caller ID → CRM lookup** | ✅ (webhook) | ✅ (Event Grid) | ✅ (SIP From header) | ✅ (TwiML webhook) |
| **Case log integration** | ✅ | ✅ | ✅ | ✅ |
| **Microsoft 365 ecosystem** | ⭐⭐⭐ Native | ⭐⭐ Azure native | ⭐ None | ⭐ None |
| **Developer complexity** | High | Medium | Medium | Low |
| **External setup time** | 1–2 weeks | 2–3 days | 3–5 days | 1 day |
| **Build time (in-app)** | 7–10 days | 5–6 days | 3–4 days | 3–4 days |
| **Best for** | Full M365 shops, Teams-first orgs | Azure-heavy orgs wanting one vendor | Staying on Momentum, no new contracts | Fastest go-live, most flexibility |

---

## 7. Environment Variables Reference

Complete table of all secrets needed, across all options:

```env
# ─── OPTION A: Microsoft Teams + Graph ───────────────────────
GRAPH_TENANT_ID=                   # Azure AD tenant ID (GUID)
GRAPH_CLIENT_ID=                   # App registration client ID
GRAPH_CLIENT_SECRET=               # App registration client secret
TEAMS_BOT_APP_ID=                  # Same as GRAPH_CLIENT_ID
TEAMS_BOT_APP_PASSWORD=            # Same as GRAPH_CLIENT_SECRET
CALLS_WEBHOOK_SECRET=              # Random string to validate Graph webhooks
SUPPORT_DID=                       # Inbound DID e.g. +12025551234

# ─── OPTION B: Azure Communication Services ──────────────────
ACS_CONNECTION_STRING=             # Full ACS connection string (endpoint + accesskey)
ACS_PHONE_NUMBER=                  # ACS-assigned/ported number
AZURE_TENANT_ID=                   # Same as GRAPH_TENANT_ID if same tenant
AZURE_CLIENT_ID=                   # ACS service principal app ID
AZURE_CLIENT_SECRET=               # ACS service principal secret
ACS_EVENT_GRID_SECRET=             # Validates Event Grid webhook deliveries

# ─── OPTION C: Momentum Native SIP ───────────────────────────
MOMENTUM_WSS_URI=                  # e.g. wss://sip.momentumtelecom.com:7443
MOMENTUM_SIP_DOMAIN=               # e.g. yourdomain.momentumtelecom.com
MOMENTUM_STUN_SERVER=              # e.g. stun:stun.l.google.com:19302
MOMENTUM_TURN_SERVER=              # e.g. turn:turn.yourdomain.com:5349
MOMENTUM_TURN_USERNAME=            # TURN credential username
MOMENTUM_TURN_PASSWORD=            # TURN credential password

# ─── OPTION D: Twilio ─────────────────────────────────────────
TWILIO_ACCOUNT_SID=                # ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=                 # Master auth token (server-side only)
TWILIO_API_KEY_SID=                # SKxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_API_KEY_SECRET=             # API key secret
TWILIO_TWIML_APP_SID=             # APxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_PHONE_NUMBER=               # +12025551234
```

---

## 8. In-App Features Built for All Options

Regardless of which telephony option is chosen, the following will be built inside the cockpit:

### 8.1 Call Panel Component

- Floating panel (bottom-right, collapsible)
- Status badge: `● Registered` / `● Ringing` / `● On Call 02:34` / `● Idle`
- Active call controls: **Mute**, **Hold**, **Transfer**, **Hang Up**
- Dial pad for outbound with keypad input

### 8.2 Inbound Call Notification

- Toast / banner appears when inbound call arrives
- Shows: caller number, matched CRM contact name + account (or "Unknown caller")
- Buttons: **Accept** / **Decline**
- If matched: one-click to open that contact's case history

### 8.3 Click-to-Call

- **Call** button on every CRM contact card and case detail header
- Dials the contact's `phone` field directly
- Pre-populates call panel with contact context

### 8.4 Post-Call Summary Modal

Triggers automatically when call ends:

```
┌─────────────────────────────────────┐
│  Call ended — 4m 23s                │
│  Caller: +1 (202) 555-0123         │
│  Matched: Sarah Chen — Acme Corp   │
│                                     │
│  Link to case:                      │
│  ○ CASE-1043 — Printer offline     │
│  ○ Create new case                  │
│                                     │
│  Call notes:                        │
│  ┌───────────────────────────────┐  │
│  │ Customer reported recurring   │  │
│  │ network drops after 5pm.      │  │
│  └───────────────────────────────┘  │
│                                     │
│  [Save to case log]  [Skip]         │
└─────────────────────────────────────┘
```

Saves via existing `POST /api/cases/:caseId/log` with:
```json
{
  "type": "call",
  "actor": "Agent display name",
  "description": "Outbound call — 4m 23s\nCustomer reported recurring network drops after 5pm.",
  "timestamp": "2026-08-12T14:23:00Z"
}
```

### 8.5 Call History in Case Log

All calls (with duration, direction, outcome) appear chronologically in the existing Case Journey timeline alongside Teams messages and email entries.

---

## Recommended Next Steps

1. **Choose an option** using the comparison table in Section 6
2. **Complete external setup** using the step-by-step guide for that option
3. **Collect environment variables** from Section 7 for your chosen option
4. **Share credentials** via Replit Secrets (agent will add them — never in code)
5. **Agent begins in-app build** — estimated 3–10 days depending on option

---

*Document generated: August 2026 | Tech Support Agent Cockpit | Call Integration Planning*
