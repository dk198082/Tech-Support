import { describe, expect, it } from "vitest";
import { buildEmailPreview } from "./email-preview.js";

describe("buildEmailPreview", () => {
  it("decodes HTML and persists the first two readable sentences", () => {
    expect(buildEmailPreview(
      "<p>The printer&nbsp;will not start.</p><p>It displays error &gt; 42 after the update.</p><p>Please advise.</p>",
    )).toBe("The printer will not start. It displays error > 42 after the update.");
  });

  it("omits forwarding headers and quoted message history", () => {
    expect(buildEmailPreview(`
      <p>Make case to: support@example.com</p>
      <p>From: Customer &lt;customer@example.com&gt;</p>
      <p>Sent: Tuesday, August 19, 2026 9:00 AM</p>
      <p>To: Cases &lt;cases@example.com&gt;</p>
      <p>Subject: FW: Printer issue</p>
      <p>The printer will not start this morning. We already tried a power cycle.</p>
      <p>-----Original Message-----</p>
      <p>From: Previous Sender &lt;previous@example.com&gt;</p>
    `)).toBe("The printer will not start this morning. We already tried a power cycle.");
  });

  it("keeps a long unpunctuated preview readable without retaining the full body", () => {
    const body = `The device fails to boot ${"after the update ".repeat(40)}`;
    const preview = buildEmailPreview(body);

    expect(preview).toMatch(/…$/);
    expect(preview.length).toBeLessThanOrEqual(321);
  });
});