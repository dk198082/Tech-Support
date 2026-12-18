# Email rendering resource budget

The shared sanitizer is used by the cockpit's `EmailHtmlContent` and the
Outlook companion's `SafeEmailBody`. No consumer may fall back to raw HTML
when a message exceeds a budget.

## Measurements

Synthetic Outlook-style fixtures contain quote headers, Calibri paragraphs,
tables, lists, links and tracking images. The fixture includes 100 replies
(142,002 source characters), with a marker at the end to verify that all
supported history survives. The adversarial fixture has 4,000 nested unsupported
wrappers around a rejected link, active content and a remote image.

Measured in this workspace with Vitest/jsdom (not live Outlook or browser paint):

| Fixture | Shared sanitizer | Cockpit render | Companion render + frame document parse |
| --- | ---: | ---: | ---: |
| 100 Outlook replies | 210 ms | 409 ms | 720 ms |
| 4,000 nested wrappers | 0.6 ms | 2.2 ms | 12.9 ms |

Before the guard, the nested-wrapper fixture took approximately 1,349 ms and
threw a stack overflow in the shared recursive sanitizer. Timings vary with
hardware and test load; regression assertions use deterministic budgets and
content/security checks rather than fragile wall-clock thresholds.

## Policy

`EMAIL_CONTENT_LIMITS` documents the enforced limits: one million UTF-16 source
characters, 12,000 source markup/line/link tokens, 20,000 parsed nodes, 128
levels of nesting, and two million output characters.

Source size/token checks bound both HTML and plain text. A linear,
quote-aware lexical nesting scan protects the synchronous browser parser.
It is deliberately conservative for malformed or implicitly closed HTML, not
a replacement for parsing or sanitization. An iterative walk checks actual
node count and depth before the existing bounded recursive cleanup runs.
The parser-generated tree is authoritative for sanitation. Links are captured
directly before attribute removal, never from source-controlled staging data.

Above any limit, the entire display becomes a fixed status paragraph explaining
that the original should be read in Outlook. No partial history is presented as
complete, no source prefix or raw HTML is inserted, and saved correspondence
is not modified. Supported messages retain the existing formatting/quote policy.
The companion sandbox and content-security policy remain unchanged.

Regression tests cover both consumers, supported long and nested history,
deep unsupported wrappers, source rejection before parsing, parsed-tree limits,
plain text expansion, absent DOMParser, and recovery when switching messages.
