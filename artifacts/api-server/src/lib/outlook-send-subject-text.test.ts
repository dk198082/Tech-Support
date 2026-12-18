import { describe, expect, it } from "vitest";
import { verifiedCaseSubject } from "./outlook-send-subject-text.js";

describe("verified send-only subject formatting", () => {
  it.each([
    ["Re: Installation", "Re: [CASE-01069] Installation"],
    ["RE: FW:  Machine  A —  test", "RE: FW:  [CASE-01069] Machine  A —  test"],
    ["Re: CASE-1069 [CASE-9876] Installation", "Re: [CASE-01069] Installation"],
    ["Fw: [CASE-01069] Machine  A", "Fw: [CASE-01069] Machine  A"],
    ["[CASE-999] A / CASE-1069 B", "[CASE-01069] A / B"],
    ["測試 — serial 232675-4", "[CASE-01069] 測試 — serial 232675-4"],
    ["", "[CASE-01069]"],
  ])("formats %s without changing non-case text", (subject, expected) => {
    expect(verifiedCaseSubject(subject, "CASE-01069")).toBe(expected);
    expect(verifiedCaseSubject(expected, "CASE-01069")).toBe(expected);
  });
  it("does not rename a machine identifier containing CASE followed by digits", () => {
    expect(verifiedCaseSubject("RE: CASE-1234-AX fault", "CASE-01069")).toBe("RE: [CASE-01069] CASE-1234-AX fault");
  });
});
