import { describe, it, expect } from "vitest";
import { DEFAULT_EMAIL_PREFERENCES, sanitizeEmailHtml, emailHtmlText, validateDraft, validatePreferences } from "./email-workspace-model.js";

describe("Outlook-compatible email content and preferences", () => {
  it("starts with portable composition fonts, autosave and no personal signatures", () => {
    expect(DEFAULT_EMAIL_PREFERENCES).toMatchObject({ fontFamily: "Aptos", fontSize: 12, plainFontFamily: "Calibri", plainFontSize: 11, autosave: true, defaultNewSignatureId: null, defaultReplySignatureId: null });
  });
  it("retains rich text, safe links, tables, managed blocks and native quote characters", () => {
    const html = sanitizeEmailHtml('<div style="font-family:Aptos;font-size:12pt"><b>Hi</b><i>there</i><u>yes</u><a href="https://example.com">Help</a><table><tr><td>Cell</td></tr></table><section data-techdesk-signature="own">Agent</section><blockquote data-techdesk-quote="true">&gt; threshold</blockquote></div>');
    expect(html).toContain("font-size:12pt");
    expect(html).toContain('data-techdesk-signature="own"');
    expect(html).toContain("<table>");
    expect(emailHtmlText(html)).toContain("> threshold");
  });
  it("removes scripts, active elements, event handlers, unsafe links and CSS image requests", () => {
    const clean = sanitizeEmailHtml('<script>bad()</script><iframe src="https://evil.test"></iframe><p onclick="steal()" style="background-image:url(https://evil.test);color:red"><a href="javascript:alert(1)">Click</a><svg onload="bad()"></svg>Text</p>');
    expect(clean).not.toMatch(/script|iframe|onclick|javascript|background-image|svg|steal/);
    expect(clean).toContain("color:red");
  });
  it.each(["file:///C:/signature/logo.png", "data:image/png;base64,ABCD", "javascript:alert(1)", "blob:local"])("rejects unsupported image bytes/paths: %s", src => {
    expect(() => sanitizeEmailHtml(`<img src="${src}">`, true)).toThrow(/hosted HTTPS/);
  });
  it("allows a hosted signature logo and retains CID references only in quoted messages", () => {
    expect(sanitizeEmailHtml('<img src="https://example.com/logo.png" alt="Logo">', true)).toContain('src="https://example.com/logo.png"');
    expect(sanitizeEmailHtml('<img src="cid:logo">')).toContain("cid:logo");
    expect(sanitizeEmailHtml('<img src="cid:logo">', true)).not.toContain("cid:logo");
  });
  it("derives readable text rather than trusting a supplied text fallback", () => {
    const draft = validateDraft({ contextKey: "reply:1", action: "reply", subject: "Reply", to: ["customer@example.com"], html: "<p>Real <b>content</b></p><p>Second paragraph</p>", text: "fake fallback" });
    expect(draft.text).toBe("Real content\nSecond paragraph");
  });
  it.each([{ timezone: "source-machine" }, { format: "rtf" }, { fontSize: 0 }, { autosave: "yes" }, { defaultNewSignatureId: "../other-user" }])("rejects unsupported or invalid preference %j", input => expect(() => validatePreferences(input)).toThrow());
  it("accepts explicit None without silently restoring a default signature", () => {
    expect(validatePreferences({ defaultNewSignatureId: null, defaultReplySignatureId: null, markReadOnSelectionChange: false })).toEqual({ defaultNewSignatureId: null, defaultReplySignatureId: null, markReadOnSelectionChange: false });
  });
  it("rejects file bytes in draft attachment metadata", () => {
    expect(() => validateDraft({ contextKey: "new", action: "new", subject: "", html: "", attachmentRefs: [{ contentBytes: "AAAA" }] })).toThrow(/references/);
  });
});
