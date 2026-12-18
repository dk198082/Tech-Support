---
name: Knowledge Base document delivery
description: Security and ownership boundary for opening or emailing SharePoint Knowledge Base files.
---

Knowledge Base document actions must send only an opaque document reference from the browser. The server resolves the current SharePoint metadata and bytes using app-only access before opening or attaching the file.

**Why:** SharePoint remains authoritative, and trusting browser-provided URLs, MIME types, names, or file bytes would bypass authorization and allow arbitrary attachment content.

**How to apply:** Keep PDF rendering and Word downloads behind authenticated TechDesk endpoints. Resolve email attachments server-side, validate supported types, and set safe content-disposition and nosniff headers.