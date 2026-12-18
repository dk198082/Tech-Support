---
name: Directory email validation fix
description: Why the Microsoft Graph directory endpoint was returning 503s with Zod email errors, and how emailOrNull() fixes it.
---

## The problem
`ListDirectoryUsersResponseItem` uses `zod.string().email().nullable()` for the email field. Microsoft Graph returns Azure AD guest accounts whose `userPrincipalName` looks like `name_domain.com#EXT#@tenant.onmicrosoft.com`. Zod's `.email()` rejects these, causing `ListDirectoryUsersResponse.parse()` to throw a `ZodError`. The route's catch block serialises the ZodError as the 503 body, which TanStack Query logs to the browser console.

## The fix
`emailOrNull()` in `directory-store.ts` normalises any non-RFC-5321 string (no `#`, must have exactly one `@`, domain must contain `.`) to `null` **before** calling `.parse()`. The field is `nullable()` so `null` passes cleanly.

**Why:** Zod v3's `.email()` is stricter than what Azure AD allows as a UPN; we normalise at ingestion rather than widening the Zod schema, keeping the schema faithful to real email addresses.

**How to apply:** Any other endpoint that validates Azure AD user data with `.email()` needs the same `emailOrNull()` guard before the Zod parse.

## What it is NOT
The session analysis originally believed the error came from CRM contacts (path index 20,000+), but that is impossible:
- `ListCrmContactsResponseItem` has **no email field** → Zod v3 strips unknown keys → no email validation → no error.
- The only `.email()` validators in the entire codebase are in `ListDirectoryUsersResponseItem` (≤500 users) and `GetCurrentAuthUserResponse.user` (single user).
- The path index seen in the browser was misinterpreted; it came from the directory, not from CRM contacts.

## Related structural gap
The cockpit's own `lib/types.ts` CrmContact has `email?: string` and uses it in recipient suggestions (`c.email ?? ""`), but the OpenAPI `CrmContact` schema has no email field. The server therefore strips contact emails before responding, so recipient suggestions always fall back to empty string. This is a latent UI gap but **not** a runtime error.
