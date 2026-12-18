import { describe, expect, it } from "vitest";
import {
  applySignature, authoredText, buildQuoteHtml, htmlToText, isHttpsUrl, mentionsAttachment, plainToHtml, sanitizeComposeHtml, wrapQuoteHtml,
} from "./rich-html";

describe("sanitizeComposeHtml", () => {
  it("drops scripts, handlers and unsafe links", () => {
    const out = sanitizeComposeHtml('<p onclick="x()">Hi<script>alert(1)</script><a href="javascript:alert(1)">bad</a><a href="https://ok.test">ok</a></p>');
    expect(out).not.toMatch(/script|onclick|javascript/i);
    expect(out).toContain('href="https://ok.test"');
  });
  it("never keeps data or file images, keeps https signature images", () => {
    expect(sanitizeComposeHtml('<img src="data:image/png;base64,AAA">', { images: "https" })).toBe("");
    expect(sanitizeComposeHtml('<img src="file:///C:/a.png">', { images: "https" })).toBe("");
    expect(sanitizeComposeHtml('<img src="https://cdn.test/a.png">', { images: "https" })).toContain("https://cdn.test/a.png");
    expect(sanitizeComposeHtml('<img src="https://cdn.test/a.png">')).toBe("");
  });
  it("does not let pasted content forge managed markers", () => {
    expect(sanitizeComposeHtml('<div data-techdesk-signature="x">a</div>')).not.toContain("data-techdesk");
  });
});

describe("signature block", () => {
  it("preserves owned logo references while replacing only the managed signature", () => {
    const src = "/api/email-workspace/signature-images/11111111-1111-4111-8111-111111111111?mode=support";
    const html = applySignature("<p>Authored</p>", `<img src="${src}">`, "logo");
    expect(html).toContain(src);
    expect(sanitizeComposeHtml(html, { images: "quote", keepMarkers: true })).toContain(src);
    expect(applySignature(html, "<p>Replacement</p>", "other")).not.toContain(src);
    expect(applySignature(html, null)).toContain("Authored");
    expect(applySignature(html, null)).not.toContain(src);
    expect(sanitizeComposeHtml('<img src="/api/private-other">', { images: "https" })).toBe("");
    expect(sanitizeComposeHtml(`<img src="${src}">`, { images: "none" })).toBe("");
  });
  it("replaces only the managed block and keeps authored text", () => {
    const first = applySignature("<div>Hello</div>", "<p>Sig A</p>", "a");
    const second = applySignature(first, "<p>Sig B</p>", "b");
    expect(second).toContain("Hello");
    expect(second).toContain("Sig B");
    expect(second).not.toContain("Sig A");
    expect((second.match(/data-techdesk-signature/g) ?? []).length).toBe(1);
    expect(applySignature(second, null)).not.toContain("Sig B");
  });
  it("places the signature before quoted history", () => {
    const html = applySignature(`<div>Hi</div>${wrapQuoteHtml("<div>old</div>")}`, "<p>Sig</p>", "a");
    expect(html.indexOf("Sig")).toBeLessThan(html.indexOf("old"));
  });
});

describe("text conversion and quoting", () => {
  it("keeps legitimate greater-than characters", () => {
    expect(htmlToText(plainToHtml("a > b\n> quoted"))).toBe("a > b\n> quoted");
  });
  it("quote has From/Sent/To/Subject and authoredText excludes it", () => {
    const quote = wrapQuoteHtml(buildQuoteHtml({
      from: "Ann", fromEmail: "ann@x.test", sent: "Mon", to: [{ address: "me@x.test" }], subject: "Pump", body: "<p>Please attach the log</p>",
    }));
    expect(quote).toMatch(/From:.*Sent:.*To:.*Subject:/s);
    const html = `<div>Thanks</div>${quote}`;
    expect(authoredText(html)).toBe("Thanks");
    expect(mentionsAttachment(authoredText(html))).toBe(false);
    expect(mentionsAttachment("See attached report")).toBe(true);
  });
  it("accepts only https image hosts", () => {
    expect(isHttpsUrl("https://a.test/x.png")).toBe(true);
    expect(isHttpsUrl("http://a.test/x.png")).toBe(false);
    expect(isHttpsUrl("javascript:alert(1)")).toBe(false);
  });
});
