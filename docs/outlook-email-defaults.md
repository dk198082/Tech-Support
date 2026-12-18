# Outlook reference alignment

The supplied Classic Outlook package is a reference, not a settings import. It
contains cached preferences and style definitions from one installation; the
collector did not verify the Outlook Options dialog. TechDesk keeps its approved
layout and Microsoft 365 remains the authority for communications.

## Reference mapping

| Area | Evidence | TechDesk behavior |
| --- | --- | --- |
| New/reply font | Captured style definitions: Aptos 12 pt | Per-user composition default, with locally available font fallbacks. No global app font replacement. |
| Plain-text font | Captured style definitions: Calibri 11 pt | Separate configurable plain-text composition font and size. |
| Reply/forward behavior | Numeric cached values unresolved | Safe rich history and explicit From/Sent/To/Subject dividers; no guessed enum interpretation. |
| Signatures | Personal content deliberately excluded | Empty library and None defaults for new users; separate new-message and reply/forward choices. |
| Autosave | Interval captured; enablement not verified | Approved application default: enabled every 60 seconds, plus explicit Save. This is not a claim about Outlook's effective setting. |
| Reading state | Selection-change behavior captured; five-second timer inactive | Configurable mark-previous-selection-read behavior and explicit Read/Unread. Deletion alone never marks read. |
| Attachment reminder | Captured preference | Nonblocking reminder based on newly authored text, with Cancel and Send anyway. |
| Spelling and receipts | No required pre-send gate | No compulsory spellcheck or default read/delivery receipts. |
| Search | Captured 250-result value and scope not verified | Retain native Microsoft search and current folder/date scope; do not impose the cached cap. |
| Theme, timezone and language | Source-installation values only | Do not copy into TechDesk or change its layout/theme. |

## Ownership and recovery

- Email settings are reached through the inbox or composer settings gear.
- Signatures belong to the signed-in agent and verified sender. Support-mailbox
  signatures are agent-owned, not a shared organization library.
- Signature images currently use hosted HTTPS URLs. Windows-local paths and
  pasted image-file bytes are rejected with an explanation.
- Draft bodies and recipients are stored in Microsoft 365. TechDesk retains
  ownership, source, version, signature selection and attachment references.
- Reopening a composer resumes its saved version. Leaving dirty content offers
  Save, Discard or Keep editing; failed saves keep the editor open.
- Outlook-side changes are checked before overwriting, sending or discarding.
  Attachments added directly in Outlook are preserved there; the app asks the
  agent to continue editing that copy in Outlook rather than silently dropping
  files it cannot yet transfer through the canonical send path.
- Delivery uses the existing case/inbox send handlers. Working drafts are never
  admitted as sent case evidence. Uncertain delivery is blocked from automatic
  retry and asks the agent to check Sent Items.
- Read/unread updates do not accept triage, assign cases or reset inactivity
  timers.

Microsoft mail operations require the existing Microsoft connection and
appropriate Mail.ReadWrite/Mail.Send permissions. No new sender identity or
mailbox authorization is introduced.
