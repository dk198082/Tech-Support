---
name: Communication workspace width
description: Distinguish the approved action-first production case form from the evidence-first Proposal B mockup.
---

Proposal A is the approved production case-form direction: an action-first queue/case/right-pane layout with email context available by default. Keep the existing product workflows and data connected during UI changes. Proposal B remains a separate evidence-first mockup; if iterating on it, Decision Support, Email, Teams, and Resolution share the wider pane, with related cases grouped by customer, contact, and issue. Let conversation history scroll independently while composer and send controls remain available; on narrower screens, use an overlay rather than squeezing the case record.

**Why:** After refining Proposal B, the user explicitly chose Proposal A for the main TechDesk case form and required current functionality to remain intact. The Proposal B width refinements do not imply choosing it for production.

**How to apply:** Use Proposal A for subsequent production case-form work unless the user changes direction. Apply the wider Decision Support constraints only when working on Proposal B.

On narrow screens, default the right-hand tools closed so the case remains visible; provide an explicit way to open them. Responsive closure must not overwrite a user's saved desktop collapsed/expanded preference.

**Why:** The right pane becomes an overlay at narrower widths, so opening it automatically obscures the case. A responsive default is not a new desktop preference.

**How to apply:** When changing right-pane responsive behavior or persistence, keep mobile presentation state separate from the desktop preference.

On desktop, the case header is the primary place for Email, Teams, KB, and Resolve actions; the right pane displays the selected context without its own tool switcher. Files belongs as a primary center tab immediately after Related Cases, not as a header action or More item. Keep compact navigation's case actions as a narrow-screen fallback.

**Why:** The user explicitly removed duplicate Action and right-pane button strips to simplify the case form, while preserving access to the workflows. The narrow-screen navigation serves a separate accessibility purpose.

**How to apply:** When adding a case workflow or modifying tabs, avoid recreating duplicate desktop button rows or moving Files back into secondary actions. Check that center actions still open their corresponding panes.

The user later superseded the 840px width trial and requested a consistent 640px width for the Email, Teams, KB, and Resolve popouts, capped by the available viewport on narrow screens.

**Why:** The user explicitly changed the target width to 640px across all four case-workflow popouts.

**How to apply:** Keep Email, Teams, and KB on the shared pane width and keep Resolve at the same maximum width. Preserve viewport caps on narrow screens.

Within the KB right pane, order the views as Related Cases, Articles, and Suggested Resolution, with Related Cases selected whenever the KB pane opens or resets.

**Why:** The user explicitly chose the first view as the default after reordering the KB workflow around related-case evidence.

**How to apply:** Preserve both the order and Related Cases default when changing KB pane navigation or case-switch reset behavior.

Moving email work to the right pane must retain the whole case conversation: independently expandable/collapsible messages, full body loading, attachments, and per-message Reply, Reply All, and Forward. Keep conversation history visible while the composer is open.

**Why:** The user explicitly reiterated that the move must preserve the middle Email tab's functionality; a compact summary replaced by a composer did not meet that requirement. The user subsequently confirmed the restored thread-and-composer presentation looked better.

**How to apply:** Reuse the existing authorized body/attachment paths and draft/send handlers. Treat the center tab as an additional view, never as the only place to read the full discussion or act on a specific email.

The boundary between the email conversation and composer must be movable vertically, while both regions remain independently scrollable and resizing preserves the current draft and expanded messages.

**Why:** The user explicitly requested control over the space allotted to reading the conversation versus composing an email.

**How to apply:** Retain the adjustable split when changing the email layout. This controls vertical allocation only, not the shared right-pane width.