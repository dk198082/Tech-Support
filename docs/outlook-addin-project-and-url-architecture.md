# Outlook Add-in: Project Structure and URLs

**Status:** Proposed architecture for the initial prototype; this document does not mean the add-in has been built, published, or installed.

**Audience:** Tech Support stakeholders and the IT technical lead.

## 1. Same project, separate app/frontend

The Outlook add-in would be a **separate frontend within the existing Tech Support Replit project**, alongside the current TechDesk web app.

Both would use:

- The **same TechDesk backend and database**.
- The same case rules, account/contact/asset searches, and AI services.
- Shared UI components where practical.

We would **not clone the whole application or create another case database**. The current web app would remain available for detailed case work, reporting, and administration.

The Outlook panel would call authenticated backend APIs; it would not connect directly to the database.

## 2. Links in development and production

Within each environment, the web app and Outlook panel would share a domain but use different page addresses. Development and production would have separate domains.

The following are **proposed paths**, not links already created or registered:

| Surface | Development | Published production |
| --- | --- | --- |
| Existing TechDesk app | Development domain `/` | Published domain `/` |
| Outlook panel | Development domain `/outlook-addin/` | Published domain `/outlook-addin/` |
| Shared backend | Development domain `/api/…` | Published domain `/api/…` |

The panel would therefore have a **distinct URL**, but would not require a separate production domain or a separate Replit project. Replit publishes the project's apps together.

For example, the existing homepage and the panel would share the published domain, but the panel's full address would include `/outlook-addin/`. Actual published URLs would be confirmed during implementation rather than inferred from development addresses.

## 3. What IT would install in Outlook

IT would deploy an **Outlook add-in manifest**: a configuration file identifying the add-in, its buttons, permissions, and hosted panel URL.

The manifest would tell Outlook to load the **published `/outlook-addin/` address** when the agent opens TechDesk. IT would not simply enter the existing TechDesk homepage as the add-in.

Microsoft identity configuration, required permissions/consent, and administrator deployment would be coordinated with IT. Publishing the Replit application would not itself install the add-in in Outlook or grant Microsoft permissions.

## 4. Development testing versus the agent pilot

For development, a separate test manifest could point to the development panel.

For the agent pilot, the recommendation is to use a **stable published HTTPS address**, rather than relying on a temporary development address. The pilot manifest would point to that published panel.

The pilot would verify the team's actual Outlook clients and personal/shared-mailbox configurations before claiming support for those workflows.

## Summary

**One project, one backend/database, two frontends—and Outlook loads its dedicated frontend inside the right panel.**

The existing TechDesk web application remains available at its normal address. The Outlook add-in uses a dedicated path on the same published domain, with its location and integration settings supplied through the administrator-deployed manifest.
