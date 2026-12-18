---
name: Authentication identity and sessions
description: Durable security decisions for protected routes, Entra primary login, identity migration, cookie handling, cockpit storage scoping, and tests.
---

## Route guard placement decision
Health (`/healthz`) and auth-flow routes (`/login`, `/callback`, `/logout`, `/auth/user`, `/mobile-auth/*`) are public. All other routers sit behind a single `router.use(requireAuth)` call in `routes/index.ts` — after mounting the public routers. This means any new router added after that line is automatically protected.

**Why:** A single guard applied to the whole remaining router eliminates per-route decoration mistakes; new routes are secure by default.

## BR-10 contract: agent-scoped localStorage
- Key pattern: `cockpit:fieldEdits:<userId>` — different agents on the same device use isolated keys.
- Clearing on logout: App.tsx removes the key from localStorage *before* calling the OIDC logout redirect.
- Agent change within same session: `useEffect` on `agentId` change resets `fieldEdits` from the new agent's key.

**Why:** Scoping by `userId` alone prevents cross-agent read-through; explicit removal on logout satisfies "not persist across logout" in BR-10.

## Test fixture pattern
- `artifacts/api-server/vitest.config.ts` sets `setupFiles: ["./src/test/setup.ts"]`.
- `src/test/setup.ts` mocks `authMiddleware` to inject a test user on every request, so the 180+ existing route tests exercise their real assertions without touching 401 guards.
- Tests that need to assert 401 behaviour build their own mini Express app with `requireAuth` directly (see `auth.test.ts`).

**Why:** Changing every test call site would be brittle; a global setup mock keeps existing tests green while new auth-specific tests cover the guard directly.

## replit-auth-web lib build requirement
tsconfig needs `"composite": true` and `"types": ["vite/client"]` plus `"vite": "catalog:"` in devDependencies, otherwise `import.meta.env.BASE_URL` fails to build.

## Azure Entra-only login
- Azure Entra is the only application login provider. The protected-route boundary rejects and clears every session not marked as Entra, so retired-provider sessions cannot retain API access.
- Graph mailbox/Teams consent remains a separate delegated connection after application login.
- Bind an Entra account by the immutable tenant ID plus object ID, never by email or UPN. Email is allowed only in an administrator-reviewed, one-time migration from legacy accounts.
- Preserve a migrated legacy user ID so agent ownership and existing delegated Microsoft tokens remain attached deliberately.

**Why:** Email and UPN are mutable and may be reassigned. Linking browser logins by either can grant a new person access to the prior agent's cases or delegated mailbox token.

**How to apply:** New identity providers must persist and validate their stable provider subject before creating a session. Disabling a provider means disabling its public sign-in/token-exchange entry points and invalidating its sessions at the shared guard. Legacy accounts require an explicit migration that reports unresolved or conflicting records before applying bindings.

## Outlook session recovery and mailbox errors

Folder changes must not imply TechDesk logout. Unsupported draft operations and Microsoft mailbox authorization failures are separate from application session expiry. Confirm expiry against the session endpoint before discarding an agent's login.

**Why:** Draft selection was presented as a connection error, with a reconnect action that opened application sign-in even though the agent was already authenticated. Outlook can also recreate a pinned pane, losing memory-only state.

**How to apply:** Preserve the distinction between restoring an already-approved TechDesk session and authenticating directly through Office SSO. Recovery credentials must stay HttpOnly, narrowly scoped and partitioned where supported; only canonical-origin requests for the matching account may recover them. Never extend server expiry merely because the pane reloads, and never report a completed disconnect if server revocation failed.

## Cockpit display-name resolution
- Use the canonical login email to resolve a known employee display name before trusting partial Entra first/last-name claims. Full directory labels should remain consistent across the logged-in header, case fields, and recipient pickers.

**Why:** Entra can return an account alias or incomplete name claims even when the CRM directory has the employee's full name. Email is not the authority for authentication, but it is the stable UI lookup key after identity is securely bound.

## OIDC callback and logout safety
- Use a configured canonical HTTPS public origin for authorization callbacks and post-logout redirects; never build those URLs from request Host or forwarding headers.
- Validate return targets by resolving them against that canonical origin and requiring an exact origin match. Reject literal and percent-encoded backslashes before redirecting.
- Keep state, nonce, and PKCE verifier in `HttpOnly`, `Secure`, `SameSite=Lax` cookies. Reject the callback if any expected binding is absent.

**Why:** Request headers can be spoofed or misconfigured, and a leading slash does not guarantee a local redirect because URL parsers can interpret backslash network paths as external origins. State alone does not provide the intended ID-token binding without nonce and PKCE.

**How to apply:** Production must set one fixed public origin and register the corresponding callback URI at the provider. Replit's managed HTTPS development domain is an acceptable development-only fallback.
