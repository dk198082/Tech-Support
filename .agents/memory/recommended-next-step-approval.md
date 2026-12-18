---
name: Recommended next step approval
description: Automatic Suggested Resolution-based proposals with explicit human approval.
---

Recommended Next Step is AI-assisted and agent-approved, but does not require searching or pinning KB articles. When an open case has no approved next step, automatically propose the first actionable step from its existing Suggested Resolution. Reuse that workflow's case information, similar-case research, SharePoint context, and cache instead of running a separate AI/pinning workflow. Regenerate with AI explicitly refreshes Suggested Resolution.

**Why:** The user requested an initial recommendation from Suggested Resolution rather than the additional work of selecting and pinning articles, while keeping an explicit regeneration option.

**How to apply:** The proposal remains editable and unsaved until Approve & save; do not overwrite an existing approved recommendation automatically. Retain server-owned evidence identities/titles (including prior cases, not just articles) and approval attribution. Case-only evidence is valid. Capture the saved revision and evidence when drafting starts. Confirm before replacing an unsaved edited draft, and protect newer edits from late AI responses. Reject stale approvals and Closed-case writes server-side. No generation or approval should send email, publish KB content, change assignments, or advance case stage.
