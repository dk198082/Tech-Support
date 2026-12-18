---
name: Microsoft Graph employee directory
description: Design and permission expectations for internal employee suggestions
---

## The rule
Internal employee suggestions must come from a server-side Microsoft Graph directory lookup, normalized to minimal employee fields and cached briefly; never expose Graph credentials or raw Graph responses to the browser.

**Why:** Email and Teams recipient pickers need real company employees while preserving the existing CRM boundary and avoiding hard-coded internal agent identities.

**How to apply:** Keep the directory endpoint protected and treat missing Graph configuration or insufficient directory permissions as an explicit unavailable state. The Graph app needs permission to read directory users (typically `User.Read.All` application permission with admin consent).

Email recipient pickers must offer only real customer contacts from CRM and employees whose directory email is on the `tiniusolsen.com` domain. Never manufacture an email address from a display name, account name, or other seed data, and keep each recipient in exactly one of To, CC, or BCC.

**Why:** Synthetic addresses and recipient duplication create misdelivery risk, while blur/click races can make a legitimate directory selection appear to fail.

**How to apply:** Treat suggestion selection as one atomic field-scoped action, normalize addresses case-insensitively, and prevent input blur from committing or clearing text before a clicked suggestion is applied.