# Existing-Case Outlook Replies & Case-Number Assistance

## Overview

Case creation and customer replies are independent workflows in TechDesk. Creating a case saves and links the email without opening a reply or modifying any email subject. Any authorized responding agent (whether or not they created the case) can reply to a linked case email through two entry points:

1. **Case-first entry (`Reply in Outlook`)** — From an existing linked case inside the Outlook add-in, click **Reply in Outlook**.
   - When the case has a single linked email matching the currently highlighted message, Outlook opens a genuine native reply (`item.displayReplyForm`) preserving its original reply headers and quoted thread.
   - When the case has multiple linked emails, TechDesk displays a source-message picker so the agent explicitly chooses which email to reply to rather than silently assuming the latest message.
   - If a linked email resides in another agent's personal mailbox, TechDesk explains why it cannot be opened natively from the responding agent's account and never reads another agent's mailbox or substitutes a new email disguised as a reply.
2. **Email-first entry (Native Outlook Reply + Compose Pane)** — Start a normal reply in Outlook to any case-linked email and open **TechDesk case tools** in the reply's compose window.
   - TechDesk verifies the current draft, From address, and reply identity (`inReplyTo` / `conversationId`) via delegated Microsoft Graph access.
   - When a single authorized case is verified and the subject has no existing case tag, TechDesk automatically inserts `[CASE-XXXXX]` once and confirms the write.
   - If the subject already has a conflicting or duplicate case reference, or the thread matches multiple cases, TechDesk never silently overwrites; it shows the proposed subject and requires an explicit **Apply Case Number** click.
   - For new messages, forwards, or any draft where automatic verification is unavailable, the compose pane offers authorized case selection, a subject preview, and the manual **Apply Case Number** button.

## Deployment & Send-Safety Guarantees

- **No new IT or admin setup:** Uses the existing production manifest (`manifest/techdesk-outlook.production.xml`), `ReadWriteMailbox` permission, and `MessageReadCommandSurface` + `MessageComposeCommandSurface` task panes. No XML redeployment, Exchange transport rules, Office SSO registration, or admin-consent changes are required.
- **No send interception:** `public/send-check.js` remains in emergency allow-send bypass mode (`event.completed({ allowEvent: true })`). Skipping TechDesk, closing the pane, editing/removing the case number, or a TechDesk outage never blocks sending in Outlook.
- **No silent side effects:** Applying a subject updates only the current unsent draft's subject. It never modifies received or previously sent emails, never auto-sends, and never counts as sent case correspondence.

## Client-by-Client Compose Activation & Compatibility Assessment

> Note: `item.displayReplyForm` in Office.js opens a native Outlook reply window, but **does not set the reply subject and does not guarantee automatic compose task-pane activation**. Pinning the task pane is optional.

| Outlook Client | Compose-Panel Activation for Automatic Numbering | Manual `Apply Case Number` | Verification Status |
| --- | --- | --- | --- |
| **Outlook on the web (OWA)** | If the TechDesk pane is **pinned** and the reply opens inline in the reading pane, `TaskPane` detects the read-to-compose transition (`typeof item.subject === "object"`) and runs verified automatic numbering once. If unpinned or popped out, the agent clicks **TechDesk case tools** in the compose toolbar to open the pane. | Available whenever the agent opens **TechDesk case tools** in the compose window (pinning not required). | Office.js contract & `TaskPane`/`ComposeSubjectPanel` flows verified by automated tests; live tenant OWA confirmation required on native client. |
| **New Outlook (Windows / Mac)** | Same WebView2 / web-backed compose model as OWA: inline replies with a pinned pane transition into `ComposeSubjectPanel`; pop-out compose windows or unpinned panes require clicking **TechDesk case tools** in the compose ribbon. `displayMessageForm` support for jumping to a non-selected linked email varies by build — when unavailable, TechDesk instructs the agent to select the email in Outlook first. | Available whenever **TechDesk case tools** is opened in the compose window (pinning not required). | Office.js contract & fallback guidance verified by automated tests; live New Outlook client confirmation required. |
| **Classic Outlook (Windows)** | `displayReplyForm` opens a separate pop-out compose inspector window; a reading-pane task pane does **not** automatically open inside the pop-out compose window unless the agent has pinned the compose pane or clicks **TechDesk case tools** in the compose ribbon. `inReplyTo` requires Mailbox requirement set 1.13+ (`VersionOverridesV1_1` in manifest); on older builds without `inReplyTo`, TechDesk does not auto-write and falls back to manual **Apply Case Number** with preview. | Available whenever **TechDesk case tools** is opened in the compose inspector (pinning not required). | Office.js contract, Mailbox 1.13 manifest declaration, and no-`inReplyTo` manual fallback verified by automated tests; live Classic Outlook desktop confirmation required. |
