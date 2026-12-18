---
name: Outlook browser preview and Office runtime
description: Why native Office startup must stay separate from any embedded browser workspace, whether live or illustrative.
---

Never load Office.js unconditionally on a browser-only workspace, whether it uses live data or illustrative samples.

**Why:** Microsoft's hosted Office.js explicitly navigates a non-Office iframe to `about:blank` after logging “The add-in is not hosted in plain browser top window.” The Replit Preview is an iframe; a top-level screenshot can work while the user's Preview silently disappears. Working HTTP responses, port forwarding and top-level screenshots do not prove this case works.

Separating browser-demo startup from native Office startup was confirmed by nested-frame testing and by the user seeing the actual embedded Preview.

**How to apply:** Keep normal browser preview startup free of the Office SDK. Opt into native runtime startup through the installed manifest entry point, without treating that opt-in as authentication. Retain normal server authorization for all real operations. Test browser-preview regressions in a genuine nested iframe, wait past SDK startup, and inspect the child location as well as its rendered UI. Do not claim the user's Preview is fixed based only on another top-level screenshot.
