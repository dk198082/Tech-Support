---
name: Outlook reference scope
description: Preserve approved email visuals while using the Classic Outlook reference as evidence for configurable behavior.
---

The user/manager says the email visuals are already very close. Improvements based on the Outlook reference should preserve the established layout and focus on functional behavior and targeted composition refinements, not a broad redesign.

Reusing the full TechDesk UI inside Outlook must preserve the existing desktop and add-in design: fonts, colors, control sizes, and field layout. Do not treat reuse as permission to restyle either surface or replace production UI with a reconstruction of a mockup.

**Why:** The user explicitly repeated this requirement after a shared-workspace extraction changed both interfaces and required a rollback. The design images were approved as a comparison, not authorization for a new visual language.

**How to apply:** Keep desktop visual components and stylesheet unchanged; isolate embedded styles and verify the actual implementation, not only design images. Any unavoidable responsive changes must be explicitly identified rather than silently changing global rules.

The Outlook Home and Case Detail views should adapt from a readable single vertical stack in narrow panels to the familiar full form as space permits, without changing their established styling or dropping fields.

**Why:** The user approved responsive reflow and confirmed it looks very good and directionally correct, rather than squeezing a desktop form into the panel.

**How to apply:** Base layout on the available add-in/content width, preserve edits through resize, and keep the standalone desktop presentation unaffected. Resizing is not navigation and must not reset forms.

In the Outlook Overview, keep the main Case Summary visible and start Latest Updates, Email Chain, Recommended Next Step and Resolution Summary collapsed. Scale summary/draft text, customer/contact/phone/email/asset/serial fields, activity details and attachment information to the available narrow/medium width, preserving wide and standalone presentation.

**Why:** The user wants the summary easy to scan, with supporting email and AI drafts expanded only when needed.

**How to apply:** Start secondary sections closed for each case; folding and resizing must not discard edits. Keep Overview, Case Log / Activity and Attachments selectable together without horizontal tab scrolling or word wrapping in narrow panels; use a concise Case Activity label when needed. The user specifically clarified that Latest Updates, not the main Case Summary, should start closed.

Preserve manual panel resizing; do not offer a misleading button that changes only inner content width. A separate “Open Larger View” action is now explicitly approved for the displayed Home or Case Detail page.

**Why:** The user initially ruled out a popup as a substitute for an in-place resize toggle, but subsequently explicitly requested a popup button for Home and Case Detail. Microsoft's documented TaskPaneApi width setter supports Excel, Word and PowerPoint, not Outlook.

**How to apply:** Keep the pinned panel intact and open the currently displayed page, not necessarily the original email's case. Treat the separate-window button as distinct from resizing Outlook itself. Require documented Outlook host support before implementing an in-place resize control; recheck the [Task Pane API support table](https://learn.microsoft.com/en-us/javascript/api/requirement-sets/common/task-pane-api-requirement-sets) if support changes.

After creating or linking a case from Outlook, refresh its case display without restarting authentication. Completion belongs to the email that initiated the action, not whichever email is selected later.

**Why:** The pilot user wants the newly created or linked case rendered immediately, while pinned email selection can change during an asynchronous action.

**How to apply:** Use the durable server association, refresh both the host and embedded workspace's cached case data, and preserve the current selection when a different email was chosen while the action completed.

Routine Outlook relaunches should reuse the signed-in Office user's Entra identity, not require repeated manual TechDesk login. Pinning alone is not authentication.

**Why:** The pilot is intended as the primary agent interface, and repeated sign-in on launch undermines that workflow.

**How to apply:** Prefer Microsoft-supported Office single sign-on, with server-validated tenant/object identity and the existing access restrictions. Never put TechDesk bearer credentials in JavaScript-accessible persistent storage. Recovery of an already-approved session via a scoped HttpOnly cookie is not Office SSO; it must respect server expiry, revocation and account switching. Tenant consent and Conditional Access must still be respected.

Design and acceptance must assume a persistent pinned TechDesk work panel that follows email selection, not an add-in reopened, repinned or signed into for every email.

**Why:** The user explicitly said per-email pinning or login makes the add-in unusable as the team's primary work surface.

**How to apply:** Treat per-message sign-in as a defect, while respecting genuine session expiry and tenant security requirements. Explain Outlook-controlled limits honestly: enabling pin support is not forcing the pane to pin itself, and reading/composing can have separate pin states. Verify actual pilot-client behavior rather than promising persistence across all clients and restarts.

The employee base uses a mix of Classic Outlook and New Outlook for Windows; both are required pilot clients.

**Why:** The user explicitly confirmed the mixed employee environment when discussing repeated pinning.

**How to apply:** Assess pinned navigation and restart restoration separately in both clients. Do not assume behavior observed in one establishes compatibility in the other.

**Why:** On 2026-10-16 the user explicitly supplied that constraint while requesting a review and plan for the Outlook reference package.

**How to apply:** Keep existing case/inbox reading panes, compose locations, message boundaries, colors, and resizing behavior unless a later request explicitly changes them. Do not assume an observed dark Outlook window requires a dark TechDesk theme.

The supplied package is a Classic Outlook reference from one Windows installation, not an importable configuration or proof of effective settings for every user. It distinguishes cached values, observed behavior, and unresolved settings. The collector did not verify the Options dialog; unknown numeric reply/forward enums and absent values must not be guessed. Its font files are style definitions, not licensed webfont binaries. Personal signature contents and selections were deliberately excluded.

**Why:** Blindly copying one installation's cached values would turn uncertain evidence and personal choices into global product policy.

**How to apply:** Keep the captured/verified/unresolved distinction in implementation reviews, use portable font fallbacks, preserve per-user ownership and verified sending identity, and do not ship any source person's signature or force the source timezone/language. New functionality/defaults in a draft plan remain recommendations until approved.

Create Case should not add an Allow/Ignore prompt after the agent explicitly clicks its button.

**Why:** The pilot user identified that extra window permission step as unwanted friction.

**How to apply:** Keep dialog opening tied to the click; use Microsoft's supported prompt opt-out for this action, without changing authentication consent. Browser pop-up policy can still block it, so show actionable guidance rather than claiming creation succeeded.
