import { describe, expect, it } from "vitest";
import { canonicalCaseSubject, hasCaseSubject, subjectCaseIds } from "./email-subject.js";

describe("case subject normalization", () => {
  it.each([
    ["Case - 1069 RE: Installation", "RE: [CASE-1069] Installation"],
    ["RE: [CASE-1069] Case - 1069 Installation", "RE: [CASE-1069] Installation"],
    ["FW: [case-1069] [CASE-1069] Installation", "FW: [CASE-1069] Installation"],
    ["Installation", "[CASE-1069] Installation"],
    ["[CASE-1069] Installation", "[CASE-1069] Installation"],
    ["RE: [CASE-01069] Case 1069 Installation", "RE: [CASE-1069] Installation"],
    ["Re: [CASE-2048] [CASE-1069] Installation", "Re: [CASE-1069] Installation"],
    ["", "[CASE-1069]"],
    ["RE: Fwd: Pump serial 232675-4", "RE: Fwd: [CASE-1069] Pump serial 232675-4"],
  ])("normalizes %s to one case reference", (subject, expected) => {
    expect(canonicalCaseSubject(subject, "CASE-1069")).toBe(expected);
  });

  it("uses the verified outgoing case, but does not partially match inbound case numbers", () => {
    expect(canonicalCaseSubject("RE: Case - 10690 Installation", "CASE-1069"))
      .toBe("RE: [CASE-1069] Installation");
    expect(hasCaseSubject("RE: [CASE-10690] Installation", "CASE-1069")).toBe(false);
  });

  it("is idempotent and preserves machine numbers and words containing case", () => {
    const subject = canonicalCaseSubject("Re: [CASE-1069] Showcase ST-AFR-03426GB 332340", "CASE-01069");
    expect(subject).toBe("Re: [CASE-01069] Showcase ST-AFR-03426GB 332340");
    expect(canonicalCaseSubject(subject, "CASE-01069")).toBe(subject);
  });

  it("recognizes legacy/plain references and collapses duplicate identifiers", () => {
    expect(hasCaseSubject("Re: Case - 1069 Installation", "CASE-1069")).toBe(true);
    expect(subjectCaseIds("RE: [CASE-1069] Case - 1069 Installation")).toEqual(["CASE-1069"]);
    expect(subjectCaseIds("[CASE-01085] [CASE-1069]")).toEqual(["CASE-01085", "CASE-1069"]);
  });
});
