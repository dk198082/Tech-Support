/**
 * Unit tests for email-parser.ts
 *
 * Covers:
 *   - Basic forward detection and sender extraction
 *   - Multi-level (2-hop) forwarded HTML emails where the customer address is
 *     buried in a deep quoted From: line
 *   - fullPlainBody retains From:/Sent: header lines that cleanBody strips
 *   - Non-forward emails
 */

import { describe, it, expect } from "vitest";
import { parseEmail } from "./email-parser.js";
import { extractExternalEmailFromBody } from "./email-case-intake.js";

describe("Contact phone suggestions", () => {
  it("ignores equipment identifiers and dates rather than prefilling them as a contact phone", () => {
    const parsed = parseEmail("Help", "Machine failed.\nSerial: 1234567890\nOrder: 9876543210\nDate: 2026-10-08", "Jordan Lee", "jordan@example.com");
    expect(parsed.phone).toBeNull();
  });

  it("extracts the signature phone independently of adjacent serial numbers", () => {
    const parsed = parseEmail("Help", "Machine failed.\nRegards,\nJordan Lee\nSerial: 1234567890\nPhone: +44 1234 567890\nOrder: 9876543210", "Jordan Lee", "jordan@example.com");
    expect(parsed.senderName).toBe("Jordan Lee");
    expect(parsed.phone).toBe("+44 1234 567890");
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a realistic Outlook-style HTML body for a 2-level forwarded chain:
 *
 *   customer@external.com  →  staff1@tiniusolsen.com  →  staff2@tiniusolsen.com
 *
 * The outer email (received at cases@) is FROM staff2 (internal).
 * The first forwarded block is FROM staff1 (internal).
 * The deepest original email is FROM the external customer.
 */
function makeTwoLevelForwardHtml(options: {
  outerFromEmail: string;
  outerFromName: string;
  level1FromEmail: string;
  level1FromName: string;
  customerEmail: string;
  customerName: string;
  subject: string;
  customerBody: string;
}): string {
  return `<html><body>
<div>Please see the chain below — forwarding to cases.</div>
<div>Regards,<br>${options.outerFromName}</div>
<div>
<p>-----Original Message-----<br>
From: ${options.level1FromName} &lt;${options.level1FromEmail}&gt;<br>
Sent: Tuesday, 18 August 2026 09:20<br>
To: ${options.outerFromName} &lt;${options.outerFromEmail}&gt;<br>
Subject: FW: ${options.subject}</p>
<p>FYI — forwarding to the support mailbox.</p>
<p>-----Original Message-----<br>
From: ${options.customerName} &lt;${options.customerEmail}&gt;<br>
Sent: Tuesday, 18 August 2026 08:45<br>
To: ${options.level1FromName} &lt;${options.level1FromEmail}&gt;<br>
Subject: ${options.subject}</p>
<p>${options.customerBody}</p>
</div>
</body></html>`;
}

// ---------------------------------------------------------------------------
// Tests — non-forward (direct email)
// ---------------------------------------------------------------------------

describe("parseEmail — direct (non-forward) emails", () => {
  it("returns isForward=false for a plain customer email", () => {
    const result = parseEmail(
      "Machine overheating",
      "<p>Hi, our tensile tester is overheating. Please help.</p>",
      "BS Chen",
      "bschen@gisstech.com.tw",
    );

    expect(result.isForward).toBe(false);
    expect(result.senderEmail).toBe("bschen@gisstech.com.tw");
    expect(result.senderName).toBe("BS Chen");
  });

  it("fullPlainBody equals cleanBody for a non-forward email (no headers to strip)", () => {
    const result = parseEmail(
      "Calibration request",
      "<p>Please calibrate our machine. S/N: SN-12345.</p>",
      "Alice Nguyen",
      "alice@example-labs.com",
    );

    expect(result.fullPlainBody).toContain("calibrate");
    expect(result.cleanBody).toContain("calibrate");
  });

  it("extracts the sender name, email, and phone from a direct email signature", () => {
    const result = parseEmail(
      "Machine support",
      `<p>Please help with my tester.</p>
       <p>Best regards,<br>Bobby Tait<br>bobbytait28@gmail.com<br>+1 (267) 555-0198</p>`,
      "bobbytait28@gmail.com",
      "bobbytait28@gmail.com",
    );

    expect(result.senderName).toBe("Bobby Tait");
    expect(result.senderEmail).toBe("bobbytait28@gmail.com");
    expect(result.phone).toBe("+1 (267) 555-0198");
  });

  it("extracts an unlabelled phone at the bottom of a signature", () => {
    const result = parseEmail(
      "Machine support",
      `Please help with my tester.

Bobby Tait
bobbytait28@gmail.com
215-999-8888`,
      "bobbytait28@gmail.com",
      "bobbytait28@gmail.com",
    );

    expect(result.phone).toBe("215-999-8888");
  });
});

// ---------------------------------------------------------------------------
// Tests — single-level forward (customer → internal → cases@)
// ---------------------------------------------------------------------------

describe("parseEmail — single-level forward", () => {
  it("detects isForward=true and extracts customer email from forward block", () => {
    const body = `<html><body>
<div>Please handle this.</div>
<p>-----Original Message-----<br>
From: BS Chen &lt;bschen@gisstech.com.tw&gt;<br>
Sent: Tuesday, 18 August 2026 08:30<br>
To: Mike Jones &lt;mike.jones@tiniusolsen.com&gt;<br>
Subject: Tensile machine fault</p>
<p>Our tensile machine keeps stopping mid-test. Serial: SN-55555.</p>
</body></html>`;

    const result = parseEmail(
      "FW: Tensile machine fault",
      body,
      "Mike Jones",
      "mike.jones@tiniusolsen.com",
    );

    expect(result.isForward).toBe(true);
    expect(result.senderEmail).toBe("bschen@gisstech.com.tw");
    expect(result.senderName).toBe("BS Chen");
  });

  it("fullPlainBody retains the From: header line from the forward block", () => {
    const body = `<html><body>
<div>Forwarding for your action.</div>
<p>-----Original Message-----<br>
From: Alice External &lt;alice@outsideco.com&gt;<br>
Subject: Help needed</p>
<p>Our equipment is broken.</p>
</body></html>`;

    const result = parseEmail(
      "FW: Help needed",
      body,
      "Internal Person",
      "someone@tiniusolsen.com",
    );

    // fullPlainBody must keep the From: header line so intake can scan it
    expect(result.fullPlainBody).toMatch(/from\s*:.*alice@outsideco\.com/i);
  });
});

// ---------------------------------------------------------------------------
// Tests — 2-level forward (customer → internal → internal → cases@)
// ---------------------------------------------------------------------------

describe("parseEmail — 2-level forwarded HTML email", () => {
  const html = makeTwoLevelForwardHtml({
    outerFromEmail: "sarah.lee@tiniusolsen.com",
    outerFromName: "Sarah Lee",
    level1FromEmail: "mike.jones@tiniusolsen.com",
    level1FromName: "Mike Jones",
    customerEmail: "bschen@gisstech.com.tw",
    customerName: "BS Chen",
    subject: "Tensile machine fault - urgent",
    customerBody:
      "Hi, our tensile testing machine is giving fault code E-04. Serial: SN-98765. Please advise.",
  });

  it("detects the email as a forward", () => {
    const result = parseEmail(
      "FW: FW: Tensile machine fault - urgent",
      html,
      "Sarah Lee",
      "sarah.lee@tiniusolsen.com",
    );
    expect(result.isForward).toBe(true);
  });

  it("fullPlainBody retains ALL From: header lines including the deep customer address", () => {
    const result = parseEmail(
      "FW: FW: Tensile machine fault - urgent",
      html,
      "Sarah Lee",
      "sarah.lee@tiniusolsen.com",
    );

    // The deep customer email must survive HTML stripping and appear in fullPlainBody
    expect(result.fullPlainBody).toMatch(/from\s*:.*bschen@gisstech\.com\.tw/i);
    // The intermediate internal hop must also be present
    expect(result.fullPlainBody).toMatch(/from\s*:.*mike\.jones@tiniusolsen\.com/i);
  });

  it("cleanBody does NOT contain the buried customer From: header line (it strips those)", () => {
    const result = parseEmail(
      "FW: FW: Tensile machine fault - urgent",
      html,
      "Sarah Lee",
      "sarah.lee@tiniusolsen.com",
    );

    // cleanBody is used for summarisation; forward header lines are removed from it.
    // The customer email only survives in fullPlainBody, not cleanBody.
    // This is the core invariant the fix depends on.
    expect(result.cleanBody).not.toMatch(/bschen@gisstech\.com\.tw/);
  });

  it("selects the external authored section rather than an internal hop", () => {
    const result = parseEmail(
      "FW: FW: Tensile machine fault - urgent",
      html,
      "Sarah Lee",
      "sarah.lee@tiniusolsen.com",
    );

    expect(result.senderEmail).toBe("bschen@gisstech.com.tw");
    expect(result.senderName).toBe("BS Chen");
    expect(result.phone).toBeNull();
  });

  it("originatingSubject strips FW: FW: prefixes", () => {
    const result = parseEmail(
      "FW: FW: Tensile machine fault - urgent",
      html,
      "Sarah Lee",
      "sarah.lee@tiniusolsen.com",
    );
    expect(result.originatingSubject).toBe("Tensile machine fault - urgent");
  });
});

// ---------------------------------------------------------------------------
// Tests — fullPlainBody vs cleanBody invariant across forward depths
// ---------------------------------------------------------------------------

describe("parseEmail — fullPlainBody always retains From: headers that cleanBody removes", () => {
  it("single-level forward: fullPlainBody has customer From: line, cleanBody does not", () => {
    const body = `<html><body>
<p>FYI.</p>
<p>-----Original Message-----<br>
From: Customer A &lt;cust@external-corp.com&gt;<br>
Sent: Tuesday 08:00<br>
Subject: Need help</p>
<p>Our equipment broke down. Please send a technician.</p>
</body></html>`;

    const result = parseEmail(
      "FW: Need help",
      body,
      "Internal",
      "internal@tiniusolsen.com",
    );

    expect(result.fullPlainBody).toMatch(/cust@external-corp\.com/);
    expect(result.cleanBody).not.toMatch(/cust@external-corp\.com/);
  });
});

// ---------------------------------------------------------------------------
// Integration: parseEmail fullPlainBody → extractExternalEmailFromBody
// (These tests need the real parser, so they live here rather than in
//  email-case-intake.test.ts where email-parser.js is mocked.)
// ---------------------------------------------------------------------------

describe("parseEmail fullPlainBody feeds extractExternalEmailFromBody correctly", () => {
  it("fullPlainBody from a 2-level forward yields the external customer email via extractExternalEmailFromBody", () => {
    const html = `<html><body>
<div>Please see the chain below — forwarding to cases.</div>
<div>Regards,<br>Sarah Lee</div>
<div>
<p>-----Original Message-----<br>
From: Mike Jones &lt;mike.jones@tiniusolsen.com&gt;<br>
Sent: Tuesday, 18 August 2026 09:20<br>
To: Sarah Lee &lt;sarah.lee@tiniusolsen.com&gt;<br>
Subject: FW: Tensile machine fault - urgent</p>
<p>FYI — sending this to the support mailbox.</p>
<p>-----Original Message-----<br>
From: BS Chen &lt;bschen@gisstech.com.tw&gt;<br>
Sent: Tuesday, 18 August 2026 08:45<br>
To: Mike Jones &lt;mike.jones@tiniusolsen.com&gt;<br>
Subject: Tensile machine fault - urgent</p>
<p>Hi, our tensile testing machine is giving fault code E-04. Serial: SN-98765. Please advise.</p>
</div>
</body></html>`;

    const parsed = parseEmail(
      "FW: FW: Tensile machine fault - urgent",
      html,
      "Sarah Lee",
      "sarah.lee@tiniusolsen.com",
    );

    // Verify fullPlainBody retains the buried From: line
    expect(parsed.fullPlainBody).toMatch(/bschen@gisstech\.com\.tw/);

    // The intake layer passes fullPlainBody to resolveCrmEntities, which detects
    // that senderEmail is internal and calls extractExternalEmailFromBody(fullPlainBody).
    // Confirm this recovers the correct customer address.
    const recovered = extractExternalEmailFromBody(parsed.fullPlainBody);
    expect(recovered).toBe("bschen@gisstech.com.tw");
  });

  it("cleanBody from a 2-level forward does NOT contain the buried customer address (confirming the fix is necessary)", () => {
    const html = `<html><body>
<div>Forwarding.</div>
<p>-----Original Message-----<br>
From: Mike Jones &lt;mike.jones@tiniusolsen.com&gt;<br>
Subject: FW: Calibration issue</p>
<p>See below.</p>
<p>-----Original Message-----<br>
From: External Lab &lt;lab@testcenter.org&gt;<br>
Subject: Calibration issue</p>
<p>Calibration drift noticed on unit SN-11111.</p>
</body></html>`;

    const parsed = parseEmail(
      "FW: FW: Calibration issue",
      html,
      "Sarah Lee",
      "sarah.lee@tiniusolsen.com",
    );

    // cleanBody strips the From: header lines — the customer email would be lost
    // if the intake passed cleanBody instead of fullPlainBody.
    expect(parsed.cleanBody).not.toMatch(/lab@testcenter\.org/);
    // fullPlainBody preserves it for the intake layer.
    expect(parsed.fullPlainBody).toMatch(/lab@testcenter\.org/);
  });
});
