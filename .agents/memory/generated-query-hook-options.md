---
name: Generated query hook options
description: Constraint on passing custom TanStack Query options to generated API hooks in this workspace.
---

When passing custom `query` options to a generated API hook, include the endpoint query key explicitly; the generated type requires it even though the hook can derive one internally.

**Why:** The generated client types make `queryKey` required once custom options are supplied, and omitting it causes TypeScript failure. Query endpoints with required parameters should also be disabled until their input is non-empty.

**How to apply:** Use the same endpoint path and parameter object as the generated query key, and set `enabled` based on the required input before the first request.