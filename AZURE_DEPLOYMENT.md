# Azure deployment notes

This file (and `Dockerfile` / `.dockerignore`) is **local to this
delivered copy only** — not present in the upstream Replit git history
— so expect it to be stripped by the next export, same as the rest of
this app family; re-apply it again next time, or have your team commit
it upstream.

## What changed since the previous package

**Nothing.** This export is at the exact same commit as last round
(`be02bd1`, zero new commits) — confirmed via `git diff` that this
export's working tree matches its own `HEAD` exactly, so it's a pure
re-export, not a fresh round of work. Everything below is identical to
last time; only the scaffolding (stripped by every export, as always)
is re-applied fresh.

## ⚠️ Flagged issues — unchanged, re-confirmed this round

### 1. `QueryClientContext` mock gap — still causes 61 frontend tests to fail

Same root cause as last round: `MicrosoftConnectionBanner`
(`src/components/MicrosoftAccountStatus.tsx:258`) calls
`useContext(QueryClientContext)` directly, but the 4 large App-level
test suites (`App.crm-invalidation.test.tsx`, `App.kb-queue.test.tsx`,
`App.loop-invalidation.test.tsx`, `App.triage-invalidation.test.tsx`)
each fully replace `@tanstack/react-query` with a `vi.mock(...)` that
doesn't export `QueryClientContext`, so every test that renders
`<App />` crashes at mount. Re-ran this round: identical 61 failures,
same error. Not fixed here (test logic, not Azure scaffolding) — see
last round's notes for the suggested fix (add `QueryClientContext` via
`importOriginal` in all 4 mock factories).

### 2. Timezone-dependent timestamp parsing — still present, same 2 backend test failures

Same root cause as last round:
`parseCanonicalEmailTimestamp()`/`canonicalEmailTimestamp()` call
`Date.parse()` on timezone-naive strings like `"Aug 14, 2026 12:10
AM"`, which resolves using the server process's local system timezone.
Re-ran this round: identical 2 failures (`cases.test.ts`'s "lets a
newer AI-generated update replace an earlier manual Latest Update",
`email.test.ts`'s attachment-recovery-after-folder-move test), both
still only failing because this disposable container's system
timezone is IST, not UTC — both pass with `TZ=UTC`. The delivered
`Dockerfile` still pins `ENV TZ=UTC` in the runtime stage as a
mitigation; the underlying code still parses display strings instead
of real timestamps, so I'd still recommend your team address this at
the source if it hasn't been already.

## What's re-applied this round (scaffolding, stripped again by the export)

Identical to last round — `artifacts/api-server/src/app.ts` (trust
proxy, `/api` 404 catch-all, dual-SPA `STATIC_DIR` block for
support-cockpit at `/` and outlook-addin at `/outlook-addin`),
`.gitignore` (`.config/`), `Dockerfile` / `.dockerignore` (unchanged —
package set confirmed identical via `find . -maxdepth 3 -name package.json`).

See last round's `AZURE_DEPLOYMENT.md` (now overwritten by this file)
for the full required-environment-variables list (Azure Postgres,
D365CRM connection, Entra/Graph credentials, `SESSION_SECRET`, Blob
storage, outlook-addin build-time `PUBLIC_APP_ORIGIN`/`GRAPH_CLIENT_ID`)
— none of that changed this round.

## Test suite results this round

**api-server**: **954/957 passing** (10 skipped) — identical to last
round. The only 2 real failures are the timezone issue above,
confirmed not to reproduce with `TZ=UTC`.

**support-cockpit**: **562/623 passing** — identical to last round.
All 61 remaining failures are the single `QueryClientContext` mock gap
above.

## Builds and boot test

All three builds pass (identical output to last round, just
different content hashes in the filenames):
- `PORT=24980 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/support-cockpit run build`
- `PORT=24981 BASE_PATH=/outlook-addin/ NODE_ENV=production pnpm --filter @workspace/outlook-addin run build`
- `NODE_ENV=production pnpm --filter @workspace/api-server run build`

Live boot test — identical results to last round:

| Check | Result |
|---|---|
| `GET /` | `200` |
| `GET /cases/CASE-1042` (deep cockpit route) | `200` |
| `GET /outlook-addin/` | `200` |
| `GET /outlook-addin/some/deep/path` | `200` |
| `GET /api/healthz` | `200` |
| `GET /api/cases` (unauthenticated) | `401` |
| `GET /api/this-does-not-exist` (unknown, unauthenticated) | `401` (expected — `authMiddleware` runs before the router/404 catch-all) |

## Files changed/added this round

- `artifacts/api-server/src/app.ts` — modified (trust proxy, `/api`
  404 catch-all, `STATIC_DIR` dual-SPA block)
- `.gitignore` — modified (`.config/` re-added)
- `Dockerfile` — added (regenerated, not committed upstream)
- `.dockerignore` — added (regenerated, not committed upstream)
- `AZURE_DEPLOYMENT.md` — this file (regenerated, not committed upstream)
