---
name: Outlook hosting access
description: Hosting-level privacy can block the add-in before application authentication loads.
---

An Outlook task pane cannot rely on Replit's hosting-level collaborator sign-in to load its frontend. Check deployment visibility and the unauthenticated SourceLocation redirect chain before changing the manifest or Office code.

**Why:** A private deployment redirected the production task-pane URL to replit.com/__replshield; Outlook displayed “replit.com refused to connect” before TechDesk could run.

**How to apply:** Keep application-level Entra authentication and API authorization intact. Any change to hosting visibility requires the owner's informed approval and a review of unauthenticated routes; never embed a hosting bypass token in a distributed manifest.
