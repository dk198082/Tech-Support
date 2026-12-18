import { describe, expect, it } from "vitest";
import { emailPreview, formatEmailContent, isEmailHtml } from "./email-content";

describe("email-content", () => {
  it("keeps address headers and line breaks in text-only messages", () => {
    const body = "From: Colleague <colleague@example.com>\nFirst line\nSecond line";
    expect(isEmailHtml(body)).toBe(false);
    expect(formatEmailContent(body)).toBe(body);
    expect(isEmailHtml('<p style="font-weight:bold">Rich message</p>')).toBe(true);
  });
  it("decodes entities and keeps email paragraphs readable without rendering markup", () => {
    expect(formatEmailContent("<p>Hello&nbsp;team &gt; status update</p><p>Thanks,<br>Casey</p>"))
      .toBe("Hello team > status update\nThanks,\nCasey");
  });

  it("removes presentation and script content while preserving readable text", () => {
    expect(formatEmailContent("<style>.hidden { display: none; }</style><p>Visible&nbsp;text</p><script>alert('no')</script>"))
      .toBe("Visible text");
  });

  it("uses a compact single-line preview", () => {
    expect(emailPreview("First line&nbsp;\n\nSecond &gt; line", 80)).toBe("First line Second > line");
  });
});