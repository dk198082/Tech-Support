# Email-to-Case Automated Suggestions

**Updated: 16 November 2026 — based on the latest merged project code.**

This guide describes the current implementation, not confirmation that the latest changes have been published. Outlook users receive changes when the corresponding application version is deployed.

## 1. The business process

**Select an email → analyze → review suggestions → submit → confirm the case and email link.**

TechDesk helps prepare a case; the agent approves the information. Analysis alone does not create a case, create contacts or assets, accept a triage item, or permanently link the email.

If the email belongs to an existing case, open or link that case rather than creating a duplicate.

### Two clicks, only one save

1. **Start new-case review:** select **Create Case** in the Outlook panel to analyze the email and open the prefilled form. Nothing is saved yet.
2. **Submit reviewed form — create and link case:** after reviewing the details, select **Create Case** at the bottom of the form. This submits the reviewed information to save the case and link the email.

The diagram uses different labels for these two stages even though both buttons in the application are labeled Create Case.

![Email-to-case process: start review first, then submit the reviewed form to create and link the case.](generated-artifacts/intake/email-to-case-process-flow.png){width=5.8in}

## 2. Is the Outlook form the same as the TechDesk form?

Yes: Outlook uses the same reusable New Case form, including its field controls, account/contact/asset searches and conditional required fields.

The complete workflows are not identical. Manual case creation has no source email. Outlook email intake additionally verifies mailbox access, reads the selected message, checks case associations, saves the reviewed records and associates the source email.

In the Outlook route, the selected supported case owner is now honored rather than replaced by the signed-in agent. The person performing the action remains separate from the chosen owner. Next Action By is also separate from case ownership.

## 3. Read the selected message

TechDesk retrieves the message from Microsoft 365 using its message identity and mailbox context.

- **Personal email in the Outlook add-in:** the signed-in agent's delegated Microsoft connection.
- **Shared Tech Support email in the Outlook add-in:** the signed-in agent's delegated connection, with access to the configured support mailbox. This route does not silently switch to an application-only connection if access fails.
- Received and sent messages are supported; unsent drafts are not accepted as case evidence.
- The selected message supplies subject, body, sender information, quoted/forwarded history and attachment metadata.

The customer account shown on the form does not identify the mailbox from which the email was selected.

## 4. Extract clues without mixing people

The system creates a plain-text representation of the email for analysis. This does not change the original email or its rich-text display.

It identifies the originating subject, possible machine serial numbers, customer identity clues and issue content.

### Customer contact identity

The current rules keep the suggested name, email and phone tied to one authored message section:

- For a direct reply from an external sender, use that sender and the current message section, not an earlier correspondent in the thread.
- For an actual forward or an internal sender, look for an identifiable external author in the quoted **From:** headers.
- A bare address in a recipient list, disclaimer or “contact this person” sentence is not sufficient to identify the customer.
- Phone information is taken only from a signature that agrees with the selected author. Conflicting or unsupported evidence leaves fields blank instead of combining different people's information.
- Some forwarded-header formats, especially localized headers, may not be recognized. The agent must complete missing details.

Suggestions remain unverified. A coherent suggestion is not proof that the person is the correct customer contact.

### Machine serial clues

The subject and full email history are searched for candidate serials, including examples such as:

- ST-AF-00527GB
- ST-AFR-03426GB
- 332340
- 232675-4

Recognizing a number's format does not prove it is an asset. It must match an existing asset record.

## 5. Customer matching — in priority order

Customer matching uses programmed rules, not AI selection of CRM records.

### First: machine serial → asset → customer account

Compare extracted serial candidates with existing asset serials using normalized exact matching.

- There must be exactly one matching asset across the candidates.
- Its customer account takes priority over other customer clues.
- If multiple assets match, the system does not automatically choose one.
- If the asset has no usable account, it is not carried into an unrelated customer selection.
- For the asset's account, select an existing contact only when its email exactly matches the identified customer email. Otherwise leave the contact unselected.

The effective asset snapshot includes TechDesk-created assets and TechDesk account-reassignment overrides.

### Second: customer email → existing contact → account

If the asset path has not established the customer, search CRM contacts for a case-insensitive exact email match and use the contact's parent account.

This lookup is not a guarantee of uniqueness when the CRM contains duplicate email addresses; the agent must still verify the selected record.

### Third: customer name → account name

If there is still no account, use the identified external customer's name as an account-name search clue. The first returned account may be suggested.

**Partial-name matching is no longer used to automatically select a contact.** An account-name suggestion does not establish the identity of a contact.

### Fourth: customer email domain → account name

If there is still no account, use the company portion of the external email domain as an account-name clue. For example, an address ending in `example.com` can produce a search for `example`.

The first returned account may be suggested. This is a weaker clue requiring review; it does not automatically select a contact.

### Fifth: Technical Support holding account

If no account is found, suggest:

- **Customer Account:** Technical Support (TO), the configured holding account.
- **Contact:** unselected.
- **Next Action By:** the configured support default.

The holding account is not confirmation of customer identity. If that account itself cannot be found, analysis fails before the normal review form opens; a blank manual form is not automatically substituted.

### Lookup limitations

Automatic contact/account searches and manual customer lookups do not yet have identical coverage. Some automatic paths query CRM tables directly, while the effective asset snapshot includes TechDesk-owned records and overrides. A record visible in manual search is not guaranteed to be found automatically.

The system no longer chooses an account's first contact simply because the account was matched. There is no separate second account-scoped serial-matching pass in the current analysis sequence.

## 6. What is placed on the form?

| Field | Current suggestion or behavior |
|---|---|
| Title | Originating email subject, with recognized reply/forward/case prefixes removed |
| Customer Account | Asset-first matching, then contact email, account-name/domain clues, then holding account |
| Existing Contact | Exact email match where available; not a partial-name or first-contact default |
| New Contact fields | Unverified name/email/phone from one identifiable author section; missing or conflicting values remain blank |
| Asset | Unique normalized exact serial match |
| Phone and Email for an existing contact | That selected CRM contact's values only; missing fields are not filled from an unrelated email suggestion |
| Serial Number | Matched asset serial, or an extracted serial clue for review |
| Priority | Medium initially; agent may change it |
| Category | Keyword-based suggestion |
| Case Summary | AI-assisted issue content, editable by the agent |
| Assigned to User / owner | Form selection; Outlook accepts a supported agent or Unassigned |
| Next Action By | Separate responsibility choice; may follow the assigned agent or the support fallback |

Email analysis produces a prose summary and structured issue extraction where available, with a local extracted-summary fallback. The shared form can request another AI draft. The reviewed summary is saved into both the case summary and legacy description fields.

AI does not approve the customer, choose a CRM record, or save the case without the agent's submission.

### Category rules

Rules are evaluated in order against the subject and cleaned body:

| Example terms | Analyzer suggestion |
|---|---|
| Network, Wi-Fi, Ethernet, connectivity, VPN, internet | Network |
| Software, application, install, crash, error, bug, update | Software |
| Hardware, device, machine, power, printer, scanner, sensor, serial | Hardware |
| Login, password, access, SSO, authentication, locked account | Software |
| Email, Outlook, calendar, Teams, Office 365 | Software |
| No matching rule | General |

The form's separate empty-category submission fallback is Other. Priority is not inferred from urgency in the email; agents must review it.

## 7. What the agent should do

### If the customer appears correct

1. Confirm the account owns the machine or is the customer requiring support.
2. Verify the selected contact, or choose an existing contact for that account.
3. If using New Contact, review every proposed field. A suggested email does not prove the proposed name and phone are correct.
4. Confirm the asset and serial number.
5. Review title, summary, priority, owner and next-action responsibility.

### If the customer is wrong or missing

1. Clear or replace the customer account and search by company name.
2. With no account selected, search Existing Contact across accounts using name, email or phone. Selecting a contact can supply its account. With an account selected, contact search is scoped to that account.
3. For asset lookup, choose **Search all accounts** and search the machine serial or asset name. The search-scope controls apply to assets.
4. When a manually selected asset belongs to another account, **Yes** to “change customer to match chosen asset?” changes the account; **No** leaves the case selection unchanged.
5. Recheck dependent fields after changing the account: incompatible contact and asset selections are cleared.
6. If the company does not exist, ask the CRM account-maintenance owner to create or correct it. There is no New Account action in this form.

New Contact and New Asset create TechDesk-owned records under the selected account, not native Dynamics records.

The software permits use of the support holding account. Whether agents may save unresolved customers there, who must correct them and by when are business-policy decisions—not currently enforced identification rules.

## 8. When does Create Case become enabled?

All applicable conditions must be satisfied:

- Title contains text.
- An actual Customer Account is selected.
- No asset/account confirmation is awaiting an answer.
- If Next Action By is Customer, a customer next-action name is present.
- If New Contact is open, First Name and Last Name are present.
- If New Asset is open, Asset Name and Serial Number are present.
- The form is not currently submitting or generating an AI summary.

Contact, asset, phone, email, summary and category are not universally required just to enable the button. Opening a new-record section introduces its conditional required fields.

The server performs additional checks, including supported Outlook owner, valid supplied new-contact email, field length limits and matching account IDs for new records. A blue button is not proof that every server check will pass, or that Microsoft and the database are available.

Read/unread state does not determine eligibility. A pending triage record is not required for Outlook intake. A message already linked to another case should be opened in that case, not used to create another one.

## 9. What happens when Create Case is selected?

For Outlook intake:

1. Validate the submitted request and selected owner.
2. Authorize the mailbox and read the selected received/sent message.
3. Coordinate create/link activity for that message and recheck its durable case association.
4. Reject an unrelated duplicate creation if the email already belongs to a case. A retry of the same source-created case can resume.
5. Save the reviewed case and any new contact/asset records using the common transactional creation service. Asset-account priority is enforced.
6. Save the source-email association and email evidence.
7. Archive available attachments after releasing the message lock.
8. Return the case result so the add-in can display the created or linked case.

Retries for the same source message reuse the saved case instead of creating another case/contact/asset. This does not mean every distinct reply in a conversation has the same source identity.

The recent database fix reuses the connection held for coordinated creation rather than requiring nested pool connections. Slow attachment archiving is kept outside that lock. These changes reduce avoidable contention; they do not guarantee that external services can never fail.

## 10. Errors and safe recovery

| Result | What it means / what to do |
|---|---|
| Case and email link confirmed | Continue work in the displayed case |
| Case number reported but email linking incomplete | The case already exists. Retry the same intake to resume it, or open the named case. Do not start a separate manual case |
| Case database temporarily unavailable | Retry when the database is available; reconnecting Microsoft is not the remedy for a database failure |
| Connect/reconnect Microsoft and approve mailbox access | The agent's mailbox authorization needs attention |
| Microsoft mail temporarily unavailable | Retry later; this is a mail-service issue |
| Required service temporarily unavailable | The operation failed without a more specific public classification; preserve the context and ask support to investigate |
| Review details / supported owner / invalid new-record data | Correct the specified fields and resubmit |
| Email already linked to a case | Open that case instead |

The earlier screenshots' generic Microsoft-connection message could also appear for database failures. The updated implementation distinguishes recognized database failures from mailbox authorization and Microsoft mail availability errors.

If an error or timeout leaves the outcome unclear, check for the created case and retry the same intake rather than starting an unrelated record. Never assume a visible error proves that nothing was saved.

## 11. Manager checklist

- Confirm agents understand that all proposed values require review.
- Prefer the original customer message when available.
- Check name, phone and email identify the same person.
- Treat asset ownership as the strongest customer-account evidence.
- Decide the policy for temporary use of the holding account.
- Define responsibility for missing CRM accounts and unresolved customer identity.
- Confirm the case number and source email after saving.
- Report errors with the time, mailbox context and whether a case number was returned—without sharing credentials.

## Implementation reference

This guide was checked against the current email intake analyzer, contact-identity parser, shared New Case form, Outlook creation route and companion services. It describes the merged implementation as of the date above. Deployment and tenant access remain separate operational checks.
