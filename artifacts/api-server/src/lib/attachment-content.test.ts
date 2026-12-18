import { describe, expect, it } from "vitest";
import { canRenderAttachmentInline } from "./attachment-content.js";

describe("canRenderAttachmentInline", () => {
  it("allows passive browser-preview formats", () => {
    expect(canRenderAttachmentInline("application/pdf")).toBe(true);
    expect(canRenderAttachmentInline("image/png")).toBe(true);
    expect(canRenderAttachmentInline("text/plain; charset=utf-8")).toBe(true);
    expect(canRenderAttachmentInline("text/csv")).toBe(true);
  });

  it("keeps active and unsupported formats as downloads", () => {
    expect(canRenderAttachmentInline("text/html")).toBe(false);
    expect(canRenderAttachmentInline("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(false);
    expect(canRenderAttachmentInline("application/octet-stream")).toBe(false);
  });
});