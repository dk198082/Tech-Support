import { describe, expect, it, vi } from "vitest";
import { parseEmail } from "./email-parser.js";
import { analyzeInboundEmail } from "./email-case-intake.js";
import { getContactsByAccount, getD365CrmPool, searchAccounts } from "./d365crm-db.js";
import { insertCase } from "./crm-d365db-cases.js";

vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: vi.fn(() => null),
  searchAccounts: vi.fn(async () => [{ accountid: "customer-account", name: "Customer account" }]),
  getContactsByAccount: vi.fn(async () => [{ contactid: "unrelated", fullname: "Different Person" }]),
}));
vi.mock("./crm-store.js", () => ({ getCrmProvider: () => null }));
vi.mock("./ai-summarizer.js", () => ({ summariseEmail: async () => ({ prose: null, entities: null }) }));
vi.mock("./crm-d365db-cases.js", () => ({ insertCase: vi.fn(), insertCaseLog: vi.fn(), insertCaseWithRecords: vi.fn() }));
vi.mock("./email-attach-store.js", () => ({ upsertAttachment: vi.fn() }));
vi.mock("./case-email-attachment-store.js", () => ({ archiveGraphEmailAttachments: vi.fn(), ensureEmailAttachmentRecord: vi.fn() }));

const customerBody = "Our tester has stopped.\nRegards,\nJordan Lee\njordan@example.com\nPhone: +44 1234 567890";
const staffBody = "Please help.\nRegards,\nStaff Person\nstaff@tiniusolsen.com\nPhone: +1 555 010 0199";
const forwarded = `-----Original Message-----\nFrom: Jordan Lee <jordan@example.com>\nTo: Staff Person <staff@tiniusolsen.com>\nSubject: Tester problem\n\n${customerBody}`;
const scenarios = [
  { label: "original", subject: "Tester problem", from: "Jordan Lee", fromEmail: "jordan@example.com", body: customerBody },
  { label: "reply", subject: "Re: Tester problem", from: "Jordan Lee", fromEmail: "jordan@example.com",
    body: `${customerBody}\nOn Monday, Staff Person <staff@tiniusolsen.com> wrote:\n> ${staffBody.replace(/\n/g, "\n> ")}` },
  { label: "internal forwarder", subject: "FW: Tester problem", from: "Staff Person", fromEmail: "staff@tiniusolsen.com",
    body: `${staffBody}\n${forwarded}` },
  { label: "nested forward", subject: "FW: FW: Tester problem", from: "Other Staff", fromEmail: "other@tiniusolsen.co.uk",
    body: `Regards,\nOther Staff\nPhone: +1 555 010 0188\n-----Original Message-----\nFrom: Staff Person <staff@tiniusolsen.com>\nSubject: FW: Tester problem\n\n${staffBody}\n${forwarded}` },
];

describe("single-person contact suggestions", () => {
  it.each(scenarios)("keeps all three fields together through $label parsing and review", async scenario => {
    const parsed = parseEmail(scenario.subject, scenario.body, scenario.from, scenario.fromEmail);
    expect(parsed).toMatchObject({ senderName: "Jordan Lee", senderEmail: "jordan@example.com", phone: "+44 1234 567890" });
    const review = await analyzeInboundEmail({ ...scenario, id: scenario.label, receivedAt: "2026-11-16T10:00:00Z", hasAttachments: false, attachments: [] });
    expect(review).toMatchObject({
      accountId: "customer-account", contactId: null,
      suggestedContact: { name: "Jordan Lee", email: "jordan@example.com", phone: "+44 1234 567890" },
    });
    expect(getContactsByAccount).not.toHaveBeenCalled();
    expect(insertCase).not.toHaveBeenCalled();
  });

  it("does not fill a nameless forwarded sender from the staff cover signature", () => {
    const parsed = parseEmail("FW: Help", `${staffBody}\n-----Original Message-----\nFrom: <jordan@example.com>\nSubject: Help\nTester stopped.`,
      "Staff Person", "staff@tiniusolsen.com");
    expect(parsed).toMatchObject({ senderName: null, senderEmail: "jordan@example.com", phone: null });
  });

  it("keeps the current external reply author instead of the older external correspondent", () => {
    const parsed = parseEmail("RE: Help", "Still broken.\nRegards,\nAlex Smith\nPhone: +1 555 010 0188\n" + forwarded,
      "Alex Smith", "alex@example.com");
    expect(parsed).toMatchObject({ senderName: "Alex Smith", senderEmail: "alex@example.com", phone: "+1 555 010 0188" });
  });

  it.each(["Re: FW: Help", "RE: RE: Fwd: Help", "AW: WG: Help"])(
    "uses the current external author and their CRM contact for %s", async subject => {
      const query = vi.fn(async (sql: string, values: string[]) => ({
        rows: sql.includes("crm.contact")
          ? [{
              contactid: values[0] === "jordan@example.com" ? "current-contact" : "older-contact",
              parentcustomerid: "customer-account", fullname: values[0] === "jordan@example.com" ? "Jordan Lee" : "Alex Smith",
              emailaddress1: values[0],
            }]
          : [{ accountid: "customer-account", name: "Customer account" }],
      }));
      vi.mocked(getD365CrmPool).mockReturnValue({
        connect: async () => ({ query, release: vi.fn() }),
      } as unknown as ReturnType<typeof getD365CrmPool>);
      try {
        const review = await analyzeInboundEmail({
          id: "reply-to-forward", subject, from: "Jordan Lee", fromEmail: "jordan@example.com",
          body: `${customerBody}\n-----Original Message-----\nFrom: Alex Smith <alex@example.com>\nSubject: FW: Help\nRegards,\nAlex Smith\nPhone: +1 555 010 0188`,
          receivedAt: "2026-11-16T10:00:00Z", hasAttachments: false, attachments: [],
        });
        expect(review).toMatchObject({
          contactId: "current-contact",
          suggestedContact: { name: "Jordan Lee", email: "jordan@example.com", phone: "+44 1234 567890" },
        });
        expect(query).toHaveBeenCalledWith(expect.stringContaining("LOWER(emailaddress1)"), ["jordan@example.com"]);
        expect(query).not.toHaveBeenCalledWith(expect.anything(), ["alex@example.com"]);
      } finally {
        vi.mocked(getD365CrmPool).mockReturnValue(null);
      }
    },
  );

  it("does not borrow a phone from the next quoted external author", () => {
    const parsed = parseEmail("FW: Help", "From: Jordan Lee <jordan@example.com>\nSubject: Help\nNo signature.\n"
      + "From: Alex Smith <alex@example.com>\nSubject: Old help\nRegards,\nAlex Smith\nPhone: +1 555 010 0188",
      "Staff Person", "staff@tiniusolsen.com");
    expect(parsed).toMatchObject({ senderName: "Jordan Lee", senderEmail: "jordan@example.com", phone: null });
  });

  it.each([
    "Call Alex at +1 555 010 0188.\nJordan Lee\njordan@example.com",
    "Jordan Lee\njordan@example.com\nCall Alex at +1 555 010 0188.",
    "Jordan Lee\njordan@example.com\nAlex Smith\n+1 555 010 0188",
  ])("does not attribute a third party's number to a separator-free signature", async body => {
    const result = await analyzeInboundEmail({
      ...scenarios[0]!, body, id: "third-party-phone", receivedAt: "2026-11-16T10:00:00Z",
      hasAttachments: false, attachments: [],
    });
    expect(result.suggestedContact).toEqual({ name: "Jordan Lee", email: "jordan@example.com", phone: null });
  });

  it("takes a phone following the author anchor, not a third-party number before it", () => {
    expect(parseEmail("Help", "Call Alex at +1 555 010 0188.\nJordan Lee\njordan@example.com\n+44 1234 567890",
      "Jordan Lee", "jordan@example.com"))
      .toMatchObject({ senderName: "Jordan Lee", senderEmail: "jordan@example.com", phone: "+44 1234 567890" });
  });

  it.each([
    "Regards,\nStaff Person\nstaff@tiniusolsen.com\nPhone: +1 555 010 0199",
    "Regards,\nStaff Person\nPhone: +1 555 010 0199",
  ])("rejects a conflicting signature without changing the author", signature => {
    expect(parseEmail("Help", `Broken.\n${signature}`, "Jordan Lee", "jordan@example.com"))
      .toMatchObject({ senderName: "Jordan Lee", senderEmail: "jordan@example.com", phone: null });
  });

  it("does not infer a customer from recipients or a bare address in an internal cover note", () => {
    expect(parseEmail("FW: Help", `${staffBody}\nTo: customer@example.com\nAsk other@example.com`,
      "Staff Person", "staff@tiniusolsen.com"))
      .toMatchObject({ senderName: null, senderEmail: null, phone: null });
  });

  it("preserves a mailto header and signature as one identity in HTML", () => {
    expect(parseEmail("FW: Help",
      `<div>${staffBody.replace(/\n/g, "<br>")}</div><div>From: Jordan Lee [mailto:jordan@example.com]</div><div>Subject: Help</div><div>${customerBody.replace(/\n/g, "<br>")}</div>`,
      "Staff Person", "staff@tiniusolsen.com"))
      .toMatchObject({ senderName: "Jordan Lee", senderEmail: "jordan@example.com", phone: "+44 1234 567890" });
  });

  it("does not pick the first contact after a domain-only account match", async () => {
    vi.mocked(searchAccounts).mockResolvedValueOnce([]);
    const result = await analyzeInboundEmail({ ...scenarios[0]!, id: "domain", receivedAt: "2026-11-16T10:00:00Z", hasAttachments: false, attachments: [] });
    expect(result).toMatchObject({ accountId: "customer-account", contactId: null });
    expect(getContactsByAccount).not.toHaveBeenCalled();
  });
});
