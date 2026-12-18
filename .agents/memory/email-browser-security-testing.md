---
name: Email browser security testing
description: Why hostile-email browser regressions are isolated from authenticated application routes.
---

Mount the real email renderers in a test-only browser fixture instead of adding an application route for arbitrary hostile email or bypassing authentication.

**Why:** Security regression setup must not create a new content-injection endpoint or alter who can access real email data. The cockpit also needs to be tested without an extra host CSP concealing a sanitizer failure, while the companion must retain its production sandbox and CSP.

**How to apply:** Keep hostile fixtures outside application builds. Observe attempted requests before aborting them, and include a positive control proving the request and execution probes work. Do not loosen iframe restrictions to make browser inspection easier.

Use a complete HTML shell with an explicit head for isolated Vite component fixtures, including the outer iframe host.

**Why:** This project's injected development scripts can produce malformed inline script parsing when the host HTML omits its head, showing a runtime overlay unrelated to the component being tested.

**How to apply:** Check the fixture document structure before debugging component logic if a temporary preview shows minified script text and an unexpected-token error.
