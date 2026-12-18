---
name: Knowledge Base query ownership
description: Rules for deriving and preserving SharePoint Knowledge Base search terms.
---

When Knowledge Base search opens without an explicit query, derive a compact set of meaningful issue terms from the case AI summary, falling back to the case description. Once the query is visible, do not silently replace it with category, title, or description fallbacks.

**Why:** Automatic fallback rewrites made the search field appear unstable and could replace precise agent-entered terms with broad categories. Case titles and workflow narration also produce weaker SharePoint matches than issue terms.

**How to apply:** Treat explicit agent input as authoritative. Remove generic support-process language from automatic seeds, and match multi-word queries by their component terms across Knowledge Base article text.