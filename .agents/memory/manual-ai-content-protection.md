---
name: Manual AI content protection
description: Concurrency rule for agent-edited AI case content and background AI generation.
---

Outlook email-switch warnings should protect actual manual edits, not untouched AI suggestions or merely opening an editor. Successful transfer of a reply into Outlook clears that draft's protection; failed or cancelled transfer does not.

**Why:** The manager explicitly approved uninterrupted email browsing when no entries have been made. Automatically prepared suggestions are not user edits.

**How to apply:** Compare editable text with its original/generated or successfully transferred baseline, protect manual guidance and pending saves, and do not mount hidden alternative editors behind the shared case view.

Manual AI Summary and Latest Update edits must be protected by server-side conditional writes, not only by cockpit state. AI Summary generation must not replace a manually saved value. A manual Latest Update may be replaced only by a distinct email with a later, canonicalized timestamp.

**Why:** Background AI work can finish after an agent saves an edit, and browser-only checks cannot protect against retries, stale requests, or concurrent sessions.

**How to apply:** Keep manual provenance alongside the stored content, normalize display timestamps before persistence, and use the provenance in the SQL write predicate for every AI-generated update. Any source email ID and timestamp supplied by the browser must also be verified against the server's case-owned email records before it can participate in that write.

Automatic client-side AI drafts must also capture the field's edit revision when generation starts and discard the response if the agent changes the field before it returns.

**Why:** Email intake starts Case Summary drafting automatically, but the agent must remain able to edit immediately without a delayed AI response replacing newer text.

**How to apply:** Use automatic drafting only for email-created case review, run it once per opened form, and keep manual drafting available as an explicit action that applies its requested result.

Resolution drafts are shared, durable per-case working copies as soon as AI generation completes, but they are not confirmed resolutions. Agent edits must survive leaving the panel. Refreshing an existing draft requires an explicit replace choice and revision check; Closed cases reject edits. Confirmation must persist the agent-reviewed summary and steps. Missing source coverage must be visible, and automatic drafts must not enable outbound KB/email publication by default.

**Why:** The agent approved drafting on opening Resolve but needs the initial suggestion and later edits retained when the popout closes. AI can finish while the agent edits, optional sources may fail independently, and a suggestion is not approval to publish or close the case.

**How to apply:** Persist generation once without overwriting an existing draft, use conditional writes for manual saves and refreshes, flush edits before closing or confirming, retain field-specific late-AI guards, report partial-context sources, require explicit publication opt-in, and enforce Closed immutability on the server.

Latest Update edits, AI generation, and startup backfills are not Case Log events. Case Summary edits remain auditable, but no Latest Update path should insert or synthesize a Case Log entry.

**Why:** Latest Update refreshes can run repeatedly in the background and at server startup; logging them creates noisy duplicate entries such as “Latest Update drafted by AI.”

**How to apply:** Audit every Latest Update writer—including maintenance and backfill paths—for Case Log side effects. Persist only the Latest Update field and its provenance metadata.

Latest Update provenance is verified on demand for the selected case, not by fetching mail for every case in a queue. A source response must remain bound to the saved summary text it verified; do not apply it to a newer local or optimistic edit.

**Why:** Queue-wide mailbox lookups add unnecessary Microsoft requests, and independently refreshed summary text and provenance can otherwise display an unrelated email as the source.

**How to apply:** Keep provenance lookups case-scoped, match the returned saved text to the displayed update, and show uncertainty rather than infer a source or claim freshness when dates or mailbox evidence are unavailable.

Freshness verification must require a complete mailbox read, even if the source email survives as an attached snapshot. Best-effort mailbox lists are not proof that no newer email exists.

**Why:** Some normal email-list paths intentionally turn folder failures into empty results. Combining those results with a durable source snapshot can falsely imply the update covers the latest correspondence.

**How to apply:** Opt into failure-reporting reads for provenance checks, propagate folder and identity-recovery failures to an unavailable state, and hide saved provenance while a different unsaved update draft is being edited.