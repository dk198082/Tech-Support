/**
 * email-case-intake.test.ts
 *
 * Two test suites in one file:
 *
 * 1. processInboundEmail — fallback account unavailability (task #230)
 *    Verifies the deduplication / retryability contract:
 *    when resolveFallbackEntities returns { account: null } (transient DB
 *    failure or missing config), the item must NOT be added to the in-memory
 *    processedEmailIds set so the agent can retry without getting
 *    "already processed" back.
 *
 * 2. extractExternalEmailFromBody — multi-level forward recovery (task #229)
 *    This pure helper scans `fullPlainBody` (HTML-stripped but with
 *    From:/Sent: headers intact) to recover the real customer address when
 *    the outer From: belongs to an internal Tinius Olsen staff member.
 *    Being a pure string function it is unaffected by the module-level mocks.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { getD365CrmPool } from "./d365crm-db.js";
import { insertCase } from "./crm-d365db-cases.js";
import { parseEmail } from "./email-parser.js";
import { upsertAttachment } from "./email-attach-store.js";

// ---------------------------------------------------------------------------
// Mocks — declared before the module under test is imported so that vitest's
// hoisting rewrites the top-level vi.mock() calls before any import executes.
// ---------------------------------------------------------------------------

vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool:        vi.fn(() => null),   // simulate DB unavailability
  searchAccounts:        vi.fn(async () => []),
  getContactsByAccount:  vi.fn(async () => []),
  getAssetsByAccount:    vi.fn(async () => []),
}));

vi.mock("./crm-d365db-cases.js", () => ({
  insertCase:    vi.fn(async () => ({ id: "CASE-MOCK-1" })),
  insertCaseLog: vi.fn(async () => undefined),
}));

vi.mock("./email-attach-store.js", () => ({
  upsertAttachment: vi.fn(async () => undefined),
}));

vi.mock("./ai-summarizer.js", () => ({
  summariseEmail: vi.fn(async () => ({ prose: null, entities: null })),
}));

vi.mock("./email-parser.js", () => ({
  parseEmail: vi.fn(() => ({
    senderName:          "Test Customer",
    senderEmail:         "customer@example.com",
    serialNumber:        null,
    isForward:           false,
    originatingSubject:  "Test subject",
    summary:             "Summary",
    cleanBody:           "Body",
    fullPlainBody:       "Body",
  })),
}));

vi.mock("./logger.js", () => ({
  logger: {
    info:  vi.fn(),
    warn:  vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Import the module under test AFTER mocks are registered
// ---------------------------------------------------------------------------

import {
  analyzeInboundEmail,
  processInboundEmail,
  isEmailProcessed,
  extractExternalEmailFromBody,
  type InboundEmailMessage,
} from "./email-case-intake.js";

describe("Email-derived contact suggestions during review", () => {
  it("retains the complete parsed contact suggestion after an exact CRM match without creating records", async () => {
    vi.clearAllMocks();
    vi.mocked(parseEmail).mockReturnValueOnce({
      senderName: "Jordan Lee",
      senderEmail: "jordan@example.com",
      phone: "+44 1234 567890",
      serialNumber: null, isForward: false, originatingSubject: "Support request",
      summary: "Help requested.", cleanBody: "Help requested.",
      fullPlainBody: "From: Jordan Lee <jordan@example.com>\nHelp requested.\nRegards,\nJordan Lee\n+44 1234 567890",
    });
    const client = {
      query: vi.fn(async (sql: string) => ({
        rows: sql.includes("crm.contact")
          ? [{ contactid: "existing-contact", parentcustomerid: "account-1", fullname: "Existing Person" }]
          : [{ accountid: "account-1", name: "Example Customer" }],
      })),
      release: vi.fn(),
    };
    vi.mocked(getD365CrmPool).mockReturnValue({
      connect: vi.fn(async () => client),
    } as unknown as ReturnType<typeof getD365CrmPool>);
    try {
      const suggestion = await analyzeInboundEmail(makeMsg("review-contact-suggestion"));
      expect(suggestion.contactId).toBe("existing-contact");
      expect(suggestion.suggestedContact).toEqual({
        name: "Jordan Lee", email: "jordan@example.com", phone: "+44 1234 567890",
      });
      expect(insertCase).not.toHaveBeenCalled();
      expect(upsertAttachment).not.toHaveBeenCalled();
      expect(isEmailProcessed("review-contact-suggestion")).toBe(false);
    } finally {
      vi.mocked(getD365CrmPool).mockReturnValue(null);
    }
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeMsg(id: string): InboundEmailMessage {
  return {
    id,
    subject:        "Test subject",
    body:           "<p>Body</p>",
    from:           "Test Customer",
    fromEmail:      "customer@example.com",
    receivedAt:     "2026-08-18T10:00:00Z",
    hasAttachments: false,
    attachments:    [],
  };
}

/** Simulate what fullPlainBody looks like after parseEmail strips HTML. */
function makePlainForwardChain(hops: Array<{ from: string; email: string; body?: string }>): string {
  return hops
    .map(
      (hop, i) =>
        `-----Original Message-----\nFrom: ${hop.from} <${hop.email}>\nSent: Tuesday, 18 August 2026 0${8 + i}:00\n\n${hop.body ?? "Message content."}`,
    )
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Suite 1 — processInboundEmail retryability when fallback account is missing
// ---------------------------------------------------------------------------

describe("processInboundEmail — fallback account unavailable", () => {
  beforeEach(() => {
    // Reset the mock implementations between tests; getD365CrmPool stays null.
    vi.clearAllMocks();
  });

  it("returns skipped with an explanatory reason (not 'already processed') when fallback account is null", async () => {
    const msg = makeMsg("graph-msg-no-fallback-1");

    const result = await processInboundEmail(msg);

    expect(result.skipped).toBe(true);
    // The reason should describe the missing fallback account, not dedup.
    expect(result.skipReason).not.toBe("already processed");
    expect(result.skipReason).toMatch(/Technical Support \(TO\)/i);
  });

  it("does NOT add the email ID to the processed set when fallback account is null", async () => {
    const msg = makeMsg("graph-msg-no-fallback-2");

    await processInboundEmail(msg);

    expect(isEmailProcessed(msg.id)).toBe(false);
  });

  it("remains retryable — second call does not return 'already processed'", async () => {
    const msg = makeMsg("graph-msg-no-fallback-3");

    // First attempt — simulates initial CRM hiccup
    const first = await processInboundEmail(msg);
    expect(first.skipped).toBe(true);
    expect(first.skipReason).not.toBe("already processed");

    // Second attempt — must NOT be short-circuited by the dedup guard
    const second = await processInboundEmail(msg);
    expect(second.skipped).toBe(true);
    expect(second.skipReason).not.toBe("already processed");
  });

  it("remains retryable across many consecutive failures", async () => {
    const msg = makeMsg("graph-msg-no-fallback-4");

    for (let i = 0; i < 3; i++) {
      const result = await processInboundEmail(msg);
      expect(result.skipReason).not.toBe("already processed");
    }

    // The email ID must still be absent from the processed set.
    expect(isEmailProcessed(msg.id)).toBe(false);
  });

  it("uses the holding account without selecting an unrelated first contact", async () => {
    const fallbackAccount = {
      accountid: "fallback-account-id",
      name: "Technical Support (TO)",
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [fallbackAccount] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const release = vi.fn();

    vi.mocked(getD365CrmPool).mockReturnValue({
      connect: vi.fn().mockResolvedValue({ query, release }),
    } as never);
    vi.mocked(parseEmail).mockReturnValue({
      senderName: null,
      senderEmail: null,
      phone: null,
      serialNumber: null,
      isForward: false,
      originatingSubject: "Fallback case",
      summary: "Summary",
      cleanBody: "Body",
      fullPlainBody: "Body",
    });
    vi.mocked(insertCase).mockResolvedValue({ id: "CASE-FALLBACK-1" } as never);

    const result = await processInboundEmail(makeMsg("graph-msg-fallback-contact-column"));

    expect(result).toMatchObject({
      skipped: false,
      caseId: "CASE-FALLBACK-1",
      matchedAccount: "Technical Support (TO)",
    });
    expect(query.mock.calls.some(([sql]) => sql.includes("crm.contact"))).toBe(false);
    expect(insertCase).toHaveBeenCalledWith(expect.objectContaining({ contactId: null }));
    expect(query.mock.calls[1]?.[0]).toContain("isdisabled = false");
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("keeps the scoped intake key for deduplication while attaching the canonical Graph identity", async () => {
    const contact = {
      contactid: "contact-id",
      parentcustomerid: "account-id",
      fullname: "Test Customer",
    };
    const account = {
      accountid: "account-id",
      name: "Customer Account",
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [contact] })
      .mockResolvedValueOnce({ rows: [account] });
    const release = vi.fn();
    vi.mocked(getD365CrmPool).mockReturnValue({
      connect: vi.fn().mockResolvedValue({ query, release }),
    } as never);
    vi.mocked(insertCase).mockResolvedValue({ id: "CASE-PERSONAL-FOLDER" } as never);

    const scopedIntakeKey = "personal-folder:agent-1:graph-source-id";
    const result = await processInboundEmail({
      ...makeMsg(scopedIntakeKey),
      sourceGraphMessageId: "graph-source-id",
      mailboxEmail: "agent@example.com",
      hasAttachments: true,
      attachments: [{
        id: "attachment-id",
        name: "diagnostics.pdf",
        contentType: "application/pdf",
      }],
    });

    expect(result).toMatchObject({ skipped: false, caseId: "CASE-PERSONAL-FOLDER" });
    expect(insertCase).toHaveBeenCalledWith(expect.objectContaining({
      sourceEmailKey: scopedIntakeKey,
    }));
    expect(upsertAttachment).toHaveBeenCalledWith(expect.objectContaining({
      caseId: "CASE-PERSONAL-FOLDER",
      graphMessageId: "graph-source-id",
      mailboxEmail: "agent@example.com",
      snapshot: expect.objectContaining({
        id: "graph-source-id",
        attachments: [expect.objectContaining({
          id: "attachment-id",
          emailId: "graph-source-id",
        })],
      }),
    }));
    expect(isEmailProcessed(scopedIntakeKey)).toBe(true);
    expect(isEmailProcessed("graph-source-id")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Suite 2 — extractExternalEmailFromBody (pure string function; mocks above
//           are irrelevant to these tests)
// ---------------------------------------------------------------------------

describe("extractExternalEmailFromBody — From: line extraction", () => {
  it("returns external email found on a From: line", () => {
    const body =
      "-----Original Message-----\nFrom: BS Chen <bschen@gisstech.com.tw>\n\nOur machine is broken.";
    expect(extractExternalEmailFromBody(body)).toBe("bschen@gisstech.com.tw");
  });

  it("skips internal @tiniusolsen.com address and returns external one", () => {
    const body = makePlainForwardChain([
      { from: "Mike Jones", email: "mike.jones@tiniusolsen.com", body: "Forwarding." },
      { from: "BS Chen", email: "bschen@gisstech.com.tw", body: "Machine fault." },
    ]);
    expect(extractExternalEmailFromBody(body)).toBe("bschen@gisstech.com.tw");
  });

  it("skips internal @tiniusolsen.co.uk address and returns external one", () => {
    const body =
      "From: Sarah Lee <sarah.lee@tiniusolsen.co.uk>\n\n" +
      "From: Alice Buyer <alice@buyercorp.com>\n\nNeed help.";
    expect(extractExternalEmailFromBody(body)).toBe("alice@buyercorp.com");
  });

  it("is case-insensitive for From: line matching", () => {
    const body = "FROM: Customer <customer@externalco.com>\n\nBody.";
    expect(extractExternalEmailFromBody(body)).toBe("customer@externalco.com");
  });

  it("handles Outlook [mailto:] format", () => {
    const body = "From: BS Chen [mailto:bschen@gisstech.com.tw]\n\nHelp needed.";
    expect(extractExternalEmailFromBody(body)).toBe("bschen@gisstech.com.tw");
  });

  it("never returns the cases@ address as the customer address", () => {
    const body = "From: Cases <cases@tiniusolsen.com>\n\nFrom: Real Customer <real@customer.org>\n";
    expect(extractExternalEmailFromBody(body)).toBe("real@customer.org");
  });
});

describe("extractExternalEmailFromBody — 2-level forwarded chain", () => {
  /**
   * Simulates the fullPlainBody from a 2-level forward:
   *   customer@external.com → staff1@tiniusolsen.com → staff2@tiniusolsen.com → cases@
   *
   * The outer parseEmail call sees staff2 as the SMTP sender.
   * The first forward From: line is staff1 (internal).
   * The customer address only appears in the second (deeper) quoted From: line.
   */
  it("finds external customer email buried two hops deep", () => {
    const fullPlainBody = [
      // Cover note from staff2 (outer email body — no From: line here)
      "Please see the chain below — forwarding to cases.",
      "",
      // First forward block header (staff1 → staff2)
      "-----Original Message-----",
      "From: Mike Jones <mike.jones@tiniusolsen.com>",
      "Sent: Tuesday, 18 August 2026 09:20",
      "To: Sarah Lee <sarah.lee@tiniusolsen.com>",
      "Subject: FW: Tensile machine fault",
      "",
      "FYI — sending this to the support mailbox.",
      "",
      // Second forward block header (customer → staff1)
      "-----Original Message-----",
      "From: BS Chen <bschen@gisstech.com.tw>",
      "Sent: Tuesday, 18 August 2026 08:45",
      "To: Mike Jones <mike.jones@tiniusolsen.com>",
      "Subject: Tensile machine fault",
      "",
      "Hi, our tensile machine is giving fault code E-04. Serial: SN-98765. Please advise.",
    ].join("\n");

    expect(extractExternalEmailFromBody(fullPlainBody)).toBe("bschen@gisstech.com.tw");
  });

  it("returns the first external email even when multiple internal hops appear first", () => {
    const body = makePlainForwardChain([
      { from: "Sarah Lee", email: "sarah.lee@tiniusolsen.com", body: "Escalating." },
      { from: "Mike Jones", email: "mike.jones@tiniusolsen.com", body: "See below." },
      { from: "External Customer", email: "cust@biglab.de", body: "Equipment issue." },
    ]);
    expect(extractExternalEmailFromBody(body)).toBe("cust@biglab.de");
  });
});

describe("extractExternalEmailFromBody — uncertain bare addresses", () => {
  it("does not invent an author from an address mentioned in the text", () => {
    const body = "Please contact us at support@clientco.com for details.";
    expect(extractExternalEmailFromBody(body)).toBeNull();
  });

  it("skips internal bare addresses in fallback scan", () => {
    const body = "CC: internal@tiniusolsen.com — real contact is cust@outsideco.org";
    expect(extractExternalEmailFromBody(body)).toBeNull();
  });

  it("never returns cases@ in bare fallback", () => {
    const body = "Forwarded to cases@tiniusolsen.com. Customer: buyer@market.com";
    expect(extractExternalEmailFromBody(body)).toBeNull();
  });
});

describe("extractExternalEmailFromBody — no external address", () => {
  it("returns null when all addresses are internal", () => {
    const body = [
      "From: Sarah Lee <sarah.lee@tiniusolsen.com>",
      "From: Mike Jones <mike.jones@tiniusolsen.co.uk>",
      "Please check this internally.",
    ].join("\n");
    expect(extractExternalEmailFromBody(body)).toBeNull();
  });

  it("returns null for an empty body", () => {
    expect(extractExternalEmailFromBody("")).toBeNull();
  });

  it("returns null when body has no email addresses at all", () => {
    const body = "No emails here. Just some plain text about a machine fault.";
    expect(extractExternalEmailFromBody(body)).toBeNull();
  });
});
