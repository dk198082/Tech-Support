---
name: Case file uploads
description: Persistence and security rules for files agents add directly to a case.
---

Files added directly to a case must upload to private object storage and become visible only after the server verifies the stored object and marks its case-scoped metadata ready. Drag-and-drop and file-picker selection must call the same upload path.

**Why:** Browser-only `File` state looks successful but disappears on refresh or case switching. Keeping bytes out of PostgreSQL avoids database bloat, while case-owned metadata and authenticated download routes prevent arbitrary private-object access.

**How to apply:** Request a short-lived upload URL from an authenticated case endpoint, upload bytes directly to storage, complete the pending metadata record only after verification, and reload the server list. Serve files through a case/attachment-authorized route with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.