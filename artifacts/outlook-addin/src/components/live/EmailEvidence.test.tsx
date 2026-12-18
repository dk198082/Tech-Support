// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { EMAIL_CONTENT_LIMITS, OVERSIZED_EMAIL_HTML, sanitizeEmailHtml } from "@workspace/email-content";
import { SafeEmailBody } from "./EmailEvidence";
import { longOutlookThread, nestedUnsupportedWrappers } from "../../../../../lib/email-content/src/stress-fixtures";

afterEach(cleanup);

describe("companion email frame protections", () => {
  it("never inserts an oversized body into the frame", () => {
    render(<SafeEmailBody body={'<p onclick="evil()">' + "x".repeat(EMAIL_CONTENT_LIMITS.sourceCharacters) + '<img src="https://tracker.test"></p>'} testId="oversized-email" />);
    const frame = screen.getByTestId("oversized-email") as HTMLIFrameElement;
    expect(new DOMParser().parseFromString(frame.srcdoc, "text/html").body.innerHTML).toBe(OVERSIZED_EMAIL_HTML);
    expect(frame.srcdoc).toContain("default-src 'none'; style-src 'unsafe-inline'");
  });

  it("keeps every reply in a long Outlook thread with remote content blocked", () => {
    const body = longOutlookThread();
    const start = performance.now();
    render(<SafeEmailBody body={body} testId="long-email" />);
    const frame = screen.getByTestId("long-email") as HTMLIFrameElement;
    const doc = new DOMParser().parseFromString(frame.srcdoc, "text/html");
    console.info(`Outlook: 100 replies (${body.length} characters), ${(performance.now() - start).toFixed(1)} ms including frame document parse`);
    expect(doc.body.textContent).toContain("Oldest supported history ends here.");
    expect(doc.querySelectorAll(".email-quote-header")).toHaveLength(100);
    expect(doc.querySelectorAll("table")).toHaveLength(100);
    expect(doc.querySelector("img, script, [onclick]")).toBeNull();
  });

  it("keeps the safe oversized notice inside the unchanged sandbox and recovers on message change", () => {
    const start = performance.now();
    const { rerender } = render(<SafeEmailBody body={nestedUnsupportedWrappers(4000)} testId="huge-email" />);
    const frame = screen.getByTestId("huge-email") as HTMLIFrameElement;
    console.info(`Outlook: 4000 wrappers, ${(performance.now() - start).toFixed(1)} ms including render`);
    expect(frame.srcdoc).toContain("too deeply nested");
    expect(frame.srcdoc).not.toMatch(/tracker|javascript:|<img|<script|Keep history/);
    expect(frame.getAttribute("sandbox")).toBe("allow-popups allow-popups-to-escape-sandbox");
    rerender(<SafeEmailBody body={nestedUnsupportedWrappers(100)} testId="huge-email" />);
    const doc = new DOMParser().parseFromString(frame.srcdoc, "text/html");
    expect(doc.body.innerHTML).toBe("<div><b>Keep history</b></div>");
  });

  it("renders the shared sanitized body without relaxing the sandbox or remote-content policy", () => {
    const body = '<p style="font-weight:bold">Latest</p><a href="javascript:evil()"><b onclick="evil()">Earlier</b><img src="https://tracker.test"><script>evil()</script></a>';
    render(<SafeEmailBody body={body} testId="safe-email" />);
    const frame = screen.getByTestId("safe-email") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-popups allow-popups-to-escape-sandbox");
    const doc = new DOMParser().parseFromString(frame.srcdoc, "text/html");
    expect(doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content"))
      .toBe("default-src 'none'; style-src 'unsafe-inline'");
    expect(doc.querySelector("base")?.target).toBe("_blank");
    expect(doc.body.innerHTML).toBe(sanitizeEmailHtml(body));
    expect(doc.body.innerHTML).not.toMatch(/script|onclick|<img|javascript:|tracker/);
    expect(doc.body.innerHTML).toContain('style="font-weight:bold"');
    expect(doc.body.textContent).toBe("LatestEarlier");
  });

  it("preserves plain-text line breaks and quoted history inside the isolated frame", () => {
    const body = "Latest\r\n\r\nOn Monday, Sender wrote:\r\nPrevious https://example.test/help.";
    render(<SafeEmailBody body={body} testId="plain-email" />);
    const frame = screen.getByTestId("plain-email") as HTMLIFrameElement;
    const doc = new DOMParser().parseFromString(frame.srcdoc, "text/html");
    expect(doc.body.innerHTML).toBe(sanitizeEmailHtml(body).replace(/<br \/>/g, "<br>"));
    expect(doc.querySelectorAll("br")).toHaveLength(3);
    expect(doc.querySelector(".email-quote-header")?.textContent).toBe("On Monday, Sender wrote:");
    expect(doc.querySelector("a")?.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
