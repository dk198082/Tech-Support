---
name: Quick Steps shortcuts
description: Durable rules for personal Quick Steps, reserved app bindings, and action execution.
---

## Approved retirement boundary

The user chose removal of **all TechDesk Quick Steps**, not just email-related actions, from both the standalone app and the TechDesk interface inside Outlook. This includes settings, recording and Quick Steps-specific shortcuts. Microsoft's native Outlook Quick Steps remain untouched.

**Why:** Outlook should own email shortcuts and automation; useful TechDesk case operations should remain available through ordinary case controls rather than a second Quick Steps system.

**How to apply:** Stage retirement after native pilot acceptance and explicit cutover approval. Preserve saved definitions for rollback without leaving old Quick Steps executable. Preserve independent core application shortcuts and case-management controls. The implementation guidance below remains applicable until cutover or when restoring the feature.

Personal Quick Steps are authenticated, per-agent server preferences. Shortcut and action payloads must be normalized and validated by the server; browser storage is not authoritative.

**Why:** Agents use shared devices and multiple sessions, and local-only configuration or mutations can leak across identities or disappear on refresh.

**How to apply:** Scope persistence to the immutable authenticated user ID. Keep core create-case and inbox-delete bindings reserved and dispatch them before personal steps. Block app shortcuts in dialogs and editable controls. Execute case-changing actions through the same durable handlers as visible controls, and confirm consequential operations.

Create Case uses Ctrl+Alt+C, including in the Personal and Tech Support inboxes. Use Control, not Command, for this chord.

**Why:** The user explicitly replaced Ctrl/Cmd+N because those combinations conflict with browser functions.

**How to apply:** Keep the displayed hint and keyboard handler consistent; leave Ctrl+N and Cmd+N to the browser. Personal Quick Steps must not override the core chord.

App-action recording captures one supported semantic action, not a sequence of actions or raw click replay. Keyboard-combination recording is a separate operation.

**Why:** The user explicitly chose “One app action” and requires access to the rest of the app while choosing it.

**How to apply:** Temporarily dismiss settings without discarding the draft, then return for review and saving. Capture supported case changes without applying them. Save reusable action descriptors, never a particular case's ID or fragile DOM selectors.