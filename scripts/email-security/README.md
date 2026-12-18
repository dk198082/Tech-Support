# Real-browser email safety regression

Run from the workspace root:

```sh
pnpm --filter @workspace/scripts exec playwright install chromium
pnpm --filter @workspace/scripts test:email-security
pnpm --filter @workspace/scripts typecheck:email-security
```

When Chromium is already supplied by the environment (including Replit), use:

```sh
EMAIL_SECURITY_CHROMIUM_PATH="$(command -v chromium)" pnpm --filter @workspace/scripts test:email-security
```

Playwright starts and stops a **loopback-only, test-only** Vite fixture on port
5198. No application workflow, API, credentials, seeded case, login bypass or
production route is needed. This fixture is not part of either artifact build.
It imports the production `EmailHtmlContent` and `SafeEmailBody` components,
not copies of their implementations. The host has no CSP that could conceal a
cockpit sanitizer regression; the companion keeps its production CSP and opaque
script-less sandbox unchanged.

The tests intercept all HTTP requests **after fixture bootstrap**, including
requests from child frames and popups. Every attempted request is recorded and
fails the test before being aborted for containment. Service workers are disabled
so they cannot hide a request. A separate unsanitized positive control proves both
request interception and the script-execution probe work.

Each renderer is exercised with remote images/tracking pixels, CSS imports/fonts/
URLs, active HTML and embedded documents, and malformed namespace/reparsing
payloads. Assertions also cover preserved formatting, table structure, quoted
history and safe links, removed event handlers, active-link clicks, no script
execution/dialogs/popups, and unchanged iframe sandbox/CSP. Safe external links
are inspected, not followed; intentional user navigation is not tracking.

Failure traces are written under `generated-artifacts/email-security/` (ignored
by Git and deployment). This suite complements, rather than replaces, the shared
sanitizer and component jsdom tests. It is a focused Chromium regression, not a
claim of exhaustive browser-engine or Outlook-host coverage.
