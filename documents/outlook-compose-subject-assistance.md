# Native Outlook reply subject assistance

## What this pilot does
Agents click Outlook's ordinary **Reply** or **Reply All**, write in Outlook, and use Outlook's Send button. While TechDesk is open in that compose window, it checks the reply's case association and applies exactly one verified case number to the actual subject.

This is not the optional strict send-check implementation. It uses the existing TechDesk session and connected Microsoft account, without enabling a new send event or requesting new Office SSO consent. Existing mailbox access and organizational security policies still apply.

## Agent workflow
1. Reply or Reply All in Outlook as usual.
2. Open TechDesk from the reply's Apps/Add-ins controls if it is not already open. The reading pane and compose window have separate pin states; pinning the reading pane alone does not activate the compose panel.
3. The panel displays **Case number in subject**. For a verifiable linked reply it automatically applies the case number, or reports that it is already present.
4. **Apply Case Number** is available to retry. **Recheck linked case** reruns automatic lookup.
5. If no case association can be verified, search/select the intended case and click **Apply Case Number**. This explicitly changes the draft's subject only; it does not link or admit an unsent message to case history.
6. Verify the subject, recipients and From address in Outlook, then send normally.

Example: `RE: Service question` becomes `RE: [CASE-01069] Service question`. Existing duplicate numeric case references are replaced by the one verified or explicitly selected case number.

## Scope and safeguards
- The compose panel must be open and running. It cannot update subjects while it is closed, and it does not intercept or block Send.
- Automatic application happens when a draft/context is first recognized. This is not continuous enforcement: an agent can subsequently edit the subject.
- The helper uses the active draft's mailbox and reply identity, never the last email or case selected in the reading pane.
- Classic and New Outlook are both target clients. Available reply metadata depends on client/version. Where neither original SMTP reply identity nor a conversation ID is available, choose the case explicitly.
- Mailbox metadata is read using the agent's existing delegated Microsoft connection. Only the connected personal mailbox and configured Technical Support mailbox are supported. Inaccessible mailboxes, conflicting links or stale reply identities stop the automatic update.
- Draft changes, From-address changes, subject edits during lookup, native write failures and subject-length limits are checked before reporting success.
- A compose draft's conversation ID can differ from the original reply's conversation. When Outlook supplies the original SMTP reply identity, server-verified metadata for that original takes precedence. Received and sent copies of self-addressed mail are deduplicated, not treated as different cases merely because they are separate messages.
- If verified evidence identifies several linked cases, the panel requires an explicit choice among those cases. It never automatically chooses the first one, and the optional strict send checker still rejects ambiguous conversations.
- Conflict responses leave the draft unchanged and explicitly say **Case number not applied**. Outlook's Send button is not blocked by this assistance.
- After a successful native update/read-back, **Verified Outlook draft subject** shows the exact checked subject. Outlook's conversation heading and quoted subject lines inside old emails are not the draft's subject and are not rewritten.
- Subjects over Outlook's 255-character write limit require the agent to shorten the subject. TechDesk does not silently truncate it.
- No body, signature, recipients, attachments, draft storage, case stage or Next Action By is changed by this helper.
- Actually sent/received emails continue through the existing case-tracking process. Prepared or abandoned drafts are not admitted as sent correspondence.

## Rollout and verification
Publish the updated add-in and API together, then reopen the compose add-in to load the new version. This workflow does not require installation of the separate `techdesk-outlook-send.xml` manifest. The existing installed manifest must already expose TechDesk in Message Compose mode, as the current production manifest does.

Automated checks exercise the Office API boundary, active-draft guards, visible panel behavior, authenticated request contract and delegated case matching. Actual Classic and New Outlook native behavior must be confirmed in the pilot; a browser preview cannot execute Outlook's native compose APIs.

For each Outlook client, test:
- Reply and Reply All from a linked email, including an email just linked to a newly created case.
- Personal and Technical Support sending identities, inline and separate compose windows.
- Missing, already correct and duplicated case numbers.
- An unlinked conversation and explicit case choice.
- Switching/closing drafts or editing the subject/From field during a slow lookup.
- Closed compose panel: verify that no automatic subject guarantee is implied.

## Microsoft references
- https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/get-or-set-the-subject
- https://learn.microsoft.com/en-us/javascript/api/outlook/office.messagecompose#outlook-office-messagecompose-inreplyto-member
- https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/pinnable-taskpane
