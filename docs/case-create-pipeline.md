# Case Creation Pipeline

> **Source file:** `artifacts/api-server/src/lib/email-case-intake.ts`
>
> This document describes the end-to-end logic that runs when an agent clicks
> **Create Case** on a triage inbox email in the Support Cockpit.

---

## Overview

The pipeline converts a raw inbound email into a fully formed CRM case in five
stages:

1. Parse the email
2. Identify the real customer sender
3. Match a CRM account and contact
4. Apply a fallback if nothing matches
5. Build and insert the case record

---

## Stage 1 — Email Parsing

The raw email body and headers are processed by `email-parser.ts` to extract:

| Signal | Notes |
|---|---|
| **Subject** | Stripped of `Re:`, `Fwd:` prefixes to recover the originating subject |
| **Sender name / email** | Pulled from the `From` header |
| **Serial number** | Pattern-matched from the body (`SN-XXXXX`, `S/N: XXXXX`, etc.) |
| **Clean body** | HTML removed, quoted reply chains stripped |
| **Forward flag** | Set when the email is a forward; triggers special sender extraction |

---

## Stage 2 — Internal Sender Handling

If the `From` address belongs to a Tinius Olsen staff member
(`@tiniusolsen.com` or `@tiniusolsen.co.uk`), the system treats the email as
a **staff forward**, not a customer contact. It then:

1. Scans quoted `From:` lines in the body (Outlook-style reply chains such as
   `From: John Smith <john@customer.com>`)
2. Falls back to the first non-internal email address found anywhere in the
   body
3. Discards the staff member's name — it is never used for CRM matching

---

## Stage 3 — CRM Matching

Four strategies are attempted in priority order. The pipeline stops as soon as
an **account + contact pair** is found.

| Priority | Signal used | How it matches |
|---|---|---|
| **1 — Serial number** | Serial extracted from body | Exact match on `cf_serialnumber` on the asset table → asset's parent account → first contact under that account |
| **2 — Customer email** | Sender (or forward-resolved) email | Case-insensitive exact match on `contact.emailaddress1` → contact's parent account |
| **3 — Sender display name** | Sender name string | `ILIKE '%name%'` fuzzy search on `contact.fullname` → contact's parent account |
| **4a — Account name (display name)** | Sender name | `searchAccounts()` fuzzy name match on `account.name` → first contact under that account |
| **4b — Account name (email domain)** | Domain prefix of sender email (e.g. `gisstech` from `gisstech.com.tw`) | Account name ILIKE search |

**Bonus asset link:** If an account was found via email or name and a serial
number was *also* extracted, the pipeline does a second pass — it checks that
account's assets for a matching serial and links the asset if found.

---

## Stage 4 — Fallback When Nothing Matches

If all five strategies fail, the case is **still created** — it is not
rejected. It is placed under an internal fallback bucket:

| Field | Value |
|---|---|
| **Account** | `Technical Support (TO)` (matched by account name, with a `LIKE` fallback) |
| **Contact** | First contact under that account, or `null` if none exists |
| **Assigned to** | Display name for `TechnicalSupport@tiniusolsen.com` (resolved from `crm.systemuser`) |

A **warning note** is automatically embedded in the case log:

> ⚠️ No CRM match found for `"<sender name / email>"`. Case assigned to
> fallback account `"Technical Support (TO)"` — please update the customer
> account and contact.

This warning is visible to the agent when they open the case.

### Only Hard Failure

A **422 error** (no case created) is returned only when the
`Technical Support (TO)` fallback account itself cannot be found in D365. If
that account is missing or renamed in CRM, the email stays in the Inbox tab
for manual handling.

---

## Stage 5 — Case Record Construction

Once the account/contact are resolved, the following fields are populated:

| Case field | Source |
|---|---|
| **Title** | Originating subject (Fwd/Re stripped) |
| **Account** | Matched account, or `Technical Support (TO)` |
| **Contact** | Matched contact, fallback contact, or `null` |
| **Asset** | Matched by serial number, or `null` |
| **Category** | Keyword inference on subject + body: `Hardware`, `Software`, `Network`, `General` |
| **Priority** | Always `MEDIUM` — agents escalate manually after reviewing |
| **Description (Key Fields)** | LLM-extracted entities: customer, serial, model, issue type — or plain parsed summary if AI is not configured |
| **AI Summary** | LLM narrative prose — blank if AI is not configured |
| **Assigned to** | Fallback account owner, or `null` (inherits queue default) |

### What gets written to the database

1. **Case row** — the main record described above
2. **System provenance log entry** — embeds the Graph message ID for
   deduplication (prevents the same email creating two cases)
3. **Email body log entry** — the clean email text, attributed to the sender
4. **Email attachment snapshot** — captures the source email so it appears
   under the *Attach Email* tab on the case

---

## Decision Flow (Summary)

```
Inbound email
│
├─► Is From address an internal TO address?
│       YES → resolve real customer from quoted chain / body
│       NO  → use From address directly
│
├─► Serial number found in body?
│       YES → lookup asset → account → contact   ✓ done
│
├─► Email matches a CRM contact?
│       YES → contact → account                  ✓ done
│
├─► Display name matches a CRM contact?
│       YES → contact → account                  ✓ done
│
├─► Display name or email domain matches an account name?
│       YES → account → first contact             ✓ done
│
└─► Nothing matched
        → fallback to "Technical Support (TO)"
        → embed ⚠️ warning in case log
        → agent updates customer fields manually
```

---

## Key Operational Notes

- **Priority is always MEDIUM** — the pipeline never escalates automatically.
  Agents set urgency after reviewing.
- **Category is keyword-inferred** — a quick regex; agents should correct it
  if wrong.
- **AI Summary is non-blocking** — if the LLM is unavailable or unconfigured,
  the case is still created with a null AI summary.
- **Serial number is the strongest signal** — if a serial is present it will
  always win over a name or email match.
- **Contact can be null** — D365 schema allows this; the pipeline handles it
  gracefully at all lookup stages.
- **Deduplication guard** — the Graph message ID stored in the provenance log
  prevents the same email from generating two cases even if the webhook fires
  twice.
