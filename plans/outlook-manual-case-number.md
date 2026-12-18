# Existing Case Outlook Replies

## What & Why
Separate case creation from customer replies. The manager says around 50% of cases are not created by the person who replies. Support two entry points for any authorized responding agent: Reply in Outlook from an existing linked case, or opening TechDesk within a native reply draft to a case-linked email. Apply the verified case number to the outgoing draft where supported, with Apply Case Number as the manual fallback. Never rewrite the received email or introduce send enforcement.

This is a planning replacement, not authorization to re-enable subject changes before the user accepts this task.

## Done looks like
- Case creation stays independent: Create Case saves and links the case without opening a reply or changing any email subject. Creating and responding agents may be different people; replying requires authorized case and mailbox access, not being the case creator.
- Case-first entry: Reply in Outlook is available within an existing linked case in the Outlook add-in. Clearly identify the source email; when several messages are available, let the agent choose the message to reply to rather than silently assuming the latest message. Open a genuine native reply preserving its original reply relationship and quoted conversation.
- If the selected message is not accessible in the responding agent's authorized mailbox, explain the limitation without reading another agent's personal mailbox or substituting a new message disguised as a reply. Failed reply opening preserves the case and permits a safe retry.
- Email-first entry: an agent starts a normal Outlook reply and opens TechDesk in that draft's compose window. Resolve its case from verified reply identity and automatically add a missing case number only when the current draft, sender and single authorized case association are established. This must work independently of who created the case or how recently it was created.
- The case-first flow can automatically apply the number when a reliable, verified compose handoff is available; otherwise explain that the agent must open TechDesk in the compose window. Opening TechDesk on a received email only displays case tools and never changes that email's subject.
- If compose activation or draft identity cannot be verified, leave the draft unchanged, explain that the number was not applied and offer the manual compose-panel action. Do not claim that Outlook's reading-pane reply-opening API itself sets the subject or guarantees compose activation.
- The compose task pane retains Apply Case Number for manual recovery and for new messages or forwards where supported. No verified reply association means no automatic write; show manual authorized case selection and a subject preview instead.
- Manual application shows the authorized case and proposed subject before applying. Ambiguous replies require an explicit choice among verified candidates, never an automatic guess. Never silently reuse the last reading-pane case or infer authority from a subject tag.
- Only the intended current draft subject is updated, with the case number exactly once. Preserve meaningful subject text, recipients, sender, body, signatures and native reply relationships. Already-correct subjects remain unchanged; conflicting or duplicate case references require a visible reviewed replacement, not silent cleanup. Never modify received or previously sent email subjects.
- Recheck the current draft, sender and subject before writing; switching drafts or editing the subject during a lookup cancels the stale operation. Missing callbacks and failures leave a recoverable, truthful status rather than an indefinite spinner or false success.
- Skipping the helper, closing the pane, changing/removing the number afterward, or a TechDesk outage does not prevent normal Outlook sending. No automatic sending, draft admission, case assignment or lifecycle change occurs from applying a subject.
- Existing reading-pane Create Case, Link Case and case tools remain available. The separate TechDesk application's own email workflows stay unchanged.
- Use the existing task-pane deployment and permissions: no new XML deployment, send events, Exchange rules, Office SSO registration or tenant/admin-consent changes. If a supported-client limitation would require such changes, report it rather than expanding scope.
- Document the actual compose-panel activation requirements for automatic application in each supported client. The manual button requires opening the compose pane, but pinning is optional; do not force pinning or promise universal one-click numbering.
- Focused automated checks cover both entry points, different creating/responding agents, existing cases, source-message choice, mailbox access denial, no side effects from case creation, verified automatic handoff, unsupported handoff fallback, manual writes, authorized selection, ambiguity, duplicate/conflicting references, subject limits, rapid draft changes, repeated pane opening, failure/timeout recovery and untouched send bypass. Assess Classic Outlook, New Outlook and Outlook on the web separately; document actual native-client evidence and any unverified compatibility.

## Out of scope
- A combined Create Case & Reply primary workflow, automatic reply opening on case creation, automatic numbering of unrelated/unverified drafts, background mailbox rewriting and universal case-number enforcement.
- Intercepting Outlook Send, Smart Alerts, OnMessageSend, new event-based activation or tenant configuration.
- Re-enabling the strict send-check runtime or removing its emergency allow-send bypass.
- Rewriting received/sent mail, automatic attachments, AI body insertion, signature changes or a replacement email composer.
- Guaranteeing one-click reading-to-compose subject changes or claiming this task resolves stale Microsoft 365 send-event registrations.

## Steps
1. Review the existing-case workspace, native reply opening and disabled subject assistance. Establish compose activation and mailbox access capabilities for each client using the existing deployment and permissions.
2. Add Reply in Outlook within the existing linked case, with clear source-message choice and authorized native reply opening. Keep case creation independent and support responding agents other than the creator.
3. Restore verified automatic draft numbering for both the case-first compose handoff and the email-first action of opening TechDesk inside an existing linked reply draft. Provide manual Apply Case Number with authorized case selection and preview whenever automatic resolution is unavailable; share current-draft/sender/subject guards, bounded waits, conflict review and verified outcome messages.
4. Preserve the emergency send bypass and case delivery boundaries, with regression checks showing unsupported handoffs, lookup failures and unrelated drafts cannot trigger writes, duplicate cases, automatic sending or send blocking.
5. Run focused tests and builds, review the UI, and document native-client activation steps and verified limitations without claiming Office behavior from browser mocks alone.

Critical constraints: creation and replying are independent; automatic numbering only in an active authenticated compose context with verified draft/case identity; manual fallback otherwise; no additional IT/admin setup; native Outlook owns composition and sending; subject changes must not count as sent case correspondence.

## Relevant files
- `artifacts/outlook-addin/src/components/TaskPane.tsx`
- `artifacts/outlook-addin/src/components/ComposeSubjectPanel.tsx`
- `artifacts/outlook-addin/src/components/ComposeSubjectPanel.test.tsx`
- `artifacts/outlook-addin/src/lib/office-host.ts`
- `artifacts/outlook-addin/src/lib/office-host.test.ts`
- `artifacts/outlook-addin/src/lib/companion-api.ts`
- `artifacts/outlook-addin/manifest/techdesk-outlook.production.xml`
- `artifacts/api-server/src/lib/outlook-compose-subject.ts`
- `artifacts/api-server/src/lib/outlook-compose-subject.test.ts`
- `artifacts/api-server/src/lib/email-subject.ts`
