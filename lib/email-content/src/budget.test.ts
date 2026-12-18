// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMAIL_CONTENT_LIMITS, OVERSIZED_EMAIL_HTML, sanitizeEmailHtml } from "./index";
import { longOutlookThread, nestedUnsupportedWrappers } from "./stress-fixtures";

afterEach(() => vi.unstubAllGlobals());

describe("email resource measurements", () => {
  it.each([
    ["100 Outlook replies", longOutlookThread()],
    ["4000 unsupported wrappers", nestedUnsupportedWrappers(4000)],
  ])("%s", (name, input) => {
    const start = performance.now();
    let result = "";
    try {
      result = sanitizeEmailHtml(input);
    } finally {
      console.info(`${name}: ${input.length} characters, ${(performance.now() - start).toFixed(1)} ms`);
    }
    expect(result).toBeTruthy();
    if (name.startsWith("100")) {
      expect(result).toContain("Oldest supported history ends here.");
      expect(result.match(/email-quote-header/g)).toHaveLength(100);
      expect(result).not.toMatch(/tracker|<img|onclick|<script/);
    } else {
      expect(result).toBe(OVERSIZED_EMAIL_HTML);
    }
  }, 30000);

  it("cleans supported nested wrappers rather than letting descendants bypass sanitation", () => {
    expect(sanitizeEmailHtml(nestedUnsupportedWrappers(100)))
      .toBe("<div><b>Keep history</b></div>");
  });

  it("preserves a supported 100-level quoted conversation", () => {
    const body = "<blockquote>".repeat(100) + "<b>Oldest reply</b>" + "</blockquote>".repeat(100);
    const result = sanitizeEmailHtml(body);
    expect(result).toContain("<b>Oldest reply</b>");
    expect(result.match(/email-quoted-message/g)).toHaveLength(100);
  });

  it("counts nesting inside quoted attributes correctly before parsing", () => {
    const parse = vi.fn(() => { throw new Error("must not parse"); });
    vi.stubGlobal("DOMParser", class { parseFromString = parse; });
    expect(sanitizeEmailHtml('<div title="> <">'.repeat(4000))).toBe(OVERSIZED_EMAIL_HTML);
    expect(parse).not.toHaveBeenCalled();
  });

  it("does not treat a long plain-text address history as nested markup", () => {
    const text = "From: Sender <sender@example.test>\nSent: Monday\n".repeat(200);
    expect(sanitizeEmailHtml(text)).not.toBe(OVERSIZED_EMAIL_HTML);
    expect(sanitizeEmailHtml(text)).toContain("&lt;sender@example.test&gt;");
  });

  it.each([
    "x".repeat(EMAIL_CONTENT_LIMITS.sourceCharacters + 1),
    "<p>" + "x".repeat(EMAIL_CONTENT_LIMITS.sourceCharacters) + "</p>",
    "<p>x</p>".repeat(EMAIL_CONTENT_LIMITS.sourceTokens),
    "\n".repeat(EMAIL_CONTENT_LIMITS.sourceTokens + 1),
    nestedUnsupportedWrappers(4000),
  ])("rejects excessive input before invoking DOMParser", value => {
    const parse = vi.fn(() => { throw new Error("must not parse"); });
    vi.stubGlobal("DOMParser", class { parseFromString = parse; });
    expect(sanitizeEmailHtml(value)).toBe(OVERSIZED_EMAIL_HTML);
    expect(parse).not.toHaveBeenCalled();
  });

  it("applies source limits even without DOMParser", () => {
    vi.stubGlobal("DOMParser", undefined);
    expect(sanitizeEmailHtml("x".repeat(EMAIL_CONTENT_LIMITS.sourceCharacters + 1))).toBe(OVERSIZED_EMAIL_HTML);
  });

  it("bounds entity expansion and plain-text link output without clipping a partial message", () => {
    expect(sanitizeEmailHtml("&".repeat(500_000))).toBe(OVERSIZED_EMAIL_HTML);
    const text = "Full supported plain history.\n".repeat(1000);
    expect(sanitizeEmailHtml(text)).toContain("Full supported plain history.");
    expect(sanitizeEmailHtml(text)).not.toBe(OVERSIZED_EMAIL_HTML);
  });

  it("checks the actual parsed tree even if lexical nesting appears shallow", () => {
    const body = document.createElement("body");
    let parent: Element = body;
    for (let i = 0; i < 140; i++) parent = parent.appendChild(document.createElement("div"));
    vi.stubGlobal("DOMParser", class { parseFromString() { return { body }; } });
    expect(sanitizeEmailHtml("<p>shallow source</p>")).toBe(OVERSIZED_EMAIL_HTML);
  });

  it("bounds actual node count including comments and text", () => {
    const body = document.createElement("body");
    for (let i = 0; i <= EMAIL_CONTENT_LIMITS.nodes; i++) body.appendChild(document.createComment("x"));
    vi.stubGlobal("DOMParser", class { parseFromString() { return { body }; } });
    expect(sanitizeEmailHtml("<p>small source</p>")).toBe(OVERSIZED_EMAIL_HTML);
  });
});
