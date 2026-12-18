import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { EmailHtmlContent, sanitizeEmailHtml } from "./EmailHtmlContent";
import * as shared from "@workspace/email-content";
import { isEmailHtml } from "../lib/email-content";
import { longOutlookThread, nestedUnsupportedWrappers } from "../../../../lib/email-content/src/stress-fixtures";

describe("EmailHtmlContent", () => {
  it("never inserts an oversized body into the page", () => {
    const { container } = render(<EmailHtmlContent html={'<p onclick="evil()">' + "x".repeat(shared.EMAIL_CONTENT_LIMITS.sourceCharacters) + '<img src="https://tracker.test"></p>'} />);
    expect(container.firstElementChild?.innerHTML).toBe(shared.OVERSIZED_EMAIL_HTML);
  });

  it("renders a complete long Outlook thread within the shared budget", () => {
    const body = longOutlookThread();
    const start = performance.now();
    const { container } = render(<EmailHtmlContent html={body} />);
    console.info(`Cockpit: 100 replies (${body.length} characters), ${(performance.now() - start).toFixed(1)} ms including render`);
    expect(container.textContent).toContain("Oldest supported history ends here.");
    expect(container.querySelectorAll(".email-quote-header")).toHaveLength(100);
    expect(container.querySelectorAll("table")).toHaveLength(100);
    expect(container.querySelector("img, script, [onclick]")).toBeNull();
  });

  it("shows a safe oversized notice for adversarial nesting and can render the next message", () => {
    const start = performance.now();
    const { container, rerender } = render(<EmailHtmlContent html={nestedUnsupportedWrappers(4000)} />);
    console.info(`Cockpit: 4000 wrappers, ${(performance.now() - start).toFixed(1)} ms including render`);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("too deeply nested");
    expect(container.innerHTML).not.toMatch(/tracker|javascript:|<img|<script|Keep history/);
    rerender(<EmailHtmlContent html={nestedUnsupportedWrappers(100)} />);
    expect(container.textContent).toBe("Keep history");
    expect(container.querySelector("img, script, a, [onclick]")).toBeNull();
  });

  it("uses the shared policy and detector without a cockpit-specific copy", () => {
    expect(sanitizeEmailHtml).toBe(shared.sanitizeEmailHtml);
    expect(isEmailHtml).toBe(shared.isEmailHtml);
  });

  it("renders rejected links with all nested active and remote content removed", () => {
    render(<EmailHtmlContent testId="safe-email" html={'<p><a href="javascript:evil()"><b onclick="evil()">Keep</b><img src="https://tracker.test"><script>evil()</script></a></p>'} />);
    expect(screen.getByTestId("safe-email").innerHTML).toBe("<p><b>Keep</b></p>");
  });

  it("clearly marks native Outlook and Gmail headers without retaining untrusted attributes", () => {
    const html = sanitizeEmailHtml('<p>Latest response.</p><div id="divRplyFwdMsg" onclick="evil()"><b>From:</b> Customer<br>Sent: Monday<br>Subject: Support</div><p>Earlier response.</p><div class="gmail_quote injected-class"><div class="gmail_attr">On Monday, Agent wrote:</div><blockquote>Oldest reply.</blockquote></div>');
    const container = document.createElement("div");
    container.innerHTML = html;
    expect(container.querySelectorAll(".email-quote-header")).toHaveLength(2);
    expect(container.querySelectorAll(".email-quoted-message")).toHaveLength(2);
    expect(container.textContent).toContain("Earlier response.");
    expect(container.textContent).toContain("Oldest reply.");
    expect(html).not.toMatch(/onclick|injected-class|id=/);
  });

  it("separates generic rich-text and plain-text forwarded headers while preserving the full body", () => {
    const html = sanitizeEmailHtml("<p>Latest email</p><p>From: Customer</p><p>Sent: Monday</p><p>To: Support</p><p>Subject: Request</p><p>Entire earlier body.</p>");
    expect(html).toContain('<p class="email-quote-header">From: Customer</p>');
    const plain = sanitizeEmailHtml("Latest email\n\nFrom: Customer <customer@example.com>\nSent: Monday\nSubject: Request\nEntire earlier body.\n\nOn Tuesday, Agent wrote:\nOldest body.");
    expect(plain).toContain('<div class="email-quote-header">From: Customer &lt;customer@example.com&gt;</div>');
    expect(plain).toContain('<div class="email-quote-header">On Tuesday, Agent wrote:</div>');
    expect(plain).toContain("Entire earlier body.");
    expect(plain).toContain("Oldest body.");
  });

  it("preserves safe Outlook typography, table cells, paragraphs, and lists", () => {
    render(<EmailHtmlContent html={'<p style="font-family:Calibri;font-size:12pt;color:#123456;font-weight:bold;position:fixed;background-image:url(https://tracker.example/pixel)">Readable introduction</p><table><tr><td colspan="2">Results</td></tr></table><ul><li>Follow-up</li></ul>'} />);
    const paragraph = screen.getByText("Readable introduction");
    expect(paragraph.getAttribute("style")).toContain("font-family:Calibri");
    expect(paragraph.getAttribute("style")).toContain("font-size:12pt");
    expect(paragraph.getAttribute("style")).toContain("font-weight:bold");
    expect(paragraph.getAttribute("style")).not.toMatch(/position|url|background-image/);
    expect(screen.getByRole("cell", { name: "Results" })).toHaveAttribute("colspan", "2");
    expect(screen.getByRole("listitem")).toHaveTextContent("Follow-up");
  });

  it("preserves plain-text address headers and line breaks instead of treating email addresses as HTML", () => {
    render(<EmailHtmlContent html={"From: Sender <sender@example.com>\n\nFirst paragraph.\nSecond line."} />);
    expect(screen.getByText(/From: Sender/)).toHaveTextContent("<sender@example.com>");
    expect(document.querySelector(".email-html-content")?.querySelectorAll("br")).toHaveLength(3);
  });

  it("renders safe HTML links as clickable links in a new tab", () => {
    render(
      <EmailHtmlContent html={'<p>Please open <a href="https://example.com/help">the guide</a>.</p>'} />,
    );

    expect(screen.getByRole("link", { name: "the guide" })).toHaveAttribute(
      "href",
      "https://example.com/help",
    );
    expect(screen.getByRole("link", { name: "the guide" })).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: "the guide" })).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
  });

  it("turns URLs in plain-text email bodies into clickable links", () => {
    render(<EmailHtmlContent html={"Details: https://example.com/ticket/123\nThank you"} />);

    expect(screen.getByRole("link", { name: "https://example.com/ticket/123" })).toHaveAttribute(
      "href",
      "https://example.com/ticket/123",
    );
  });

  it("removes active content, remote images, handlers, styles, and unsafe links", () => {
    const sanitized = sanitizeEmailHtml(`
      <div style="position:fixed" onclick="alert(1)">
        Safe text
        <script>alert(1)</script>
        <img src="https://tracker.example/pixel.gif" onerror="alert(1)">
        <a href="javascript:alert(1)">unsafe link</a>
      </div>
    `);

    expect(sanitized).toContain("Safe text");
    expect(sanitized).toContain("unsafe link");
    expect(sanitized).not.toMatch(/script|img|onclick|onerror|style=|javascript:/i);
  });
});