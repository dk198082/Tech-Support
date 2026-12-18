import { describe, expect, it } from "vitest";
import { renderDraftImages, restoreDraftImages } from "./draft-image-preview";

const image = { id: "file/opaque", name: "logo.png", contentType: "image/png", sizeBytes: 100, isInline: true, contentId: "logo@example" };
const context = { draftId: "draft-owned", mode: "personal" as const, files: [image] };

describe("editor-only draft image rendering", () => {
  it("resolves only matching safe inline files and restores exact encoded CID references", () => {
    const original = '<p>Images<img src="CID:logo%40example"><img src="cid:logo@example"><img src="cid:missing"><img src="https://example.test/logo.png"></p>';
    const preview = renderDraftImages(original, context);
    expect(preview.html).toContain("/api/email-workspace/drafts/draft-owned/images/file%2Fopaque?mode=personal");
    expect(preview.html).toContain("cid:missing");
    const canonical = restoreDraftImages(preview.html, preview.originals);
    expect(canonical).toContain('src="CID:logo%40example"');
    expect(canonical).toContain('src="cid:logo@example"');
    expect(canonical).toContain("https://example.test/logo.png");
    expect(canonical).not.toContain("/api/");
  });
  it("never previews SVG, non-inline files, or ambiguous CID mappings", () => {
    for (const files of [
      [{ ...image, contentType: "image/svg+xml" }], [{ ...image, isInline: false }],
      [image, { ...image, id: "other" }],
    ]) {
      const preview = renderDraftImages('<img src="cid:logo@example">', { ...context, files });
      expect(preview.originals.size).toBe(0);
      expect(preview.html).toContain("cid:logo@example");
    }
  });
  it("does not trust forged editor markers or preview URLs from external HTML", () => {
    const html = '<img src="https://app.test/api/email-workspace/drafts/foreign/images/x" data-original-cid="cid:forged" onerror="bad()">';
    expect(restoreDraftImages(html, new Map())).toBe("");
  });
});
