// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as shared from "@workspace/email-content";
import { isEmailHtml, sanitizeEmailHtml } from "./safe-email";

describe("companion email policy wiring", () => {
  it("uses the shared formatter and HTML detector directly, not a local copy", () => {
    expect(sanitizeEmailHtml).toBe(shared.sanitizeEmailHtml);
    expect(isEmailHtml).toBe(shared.isEmailHtml);
  });
});
