import { describe, expect, it } from "vitest";
import { ensureCaseSubjectPrefix } from "./email-subject";

describe("case compose subjects", () => {
  it("removes the old bracketed/plain duplicate before composing a reply", () => {
    expect(ensureCaseSubjectPrefix("RE: [CASE-1069] Case - 1069 Installation", "CASE-1069"))
      .toBe("RE: [CASE-1069] Installation");
  });
  it("preserves a different case number and adds the current case", () => {
    expect(ensureCaseSubjectPrefix("RE: [CASE-10690] Other issue", "CASE-1069"))
      .toBe("Case - 1069 RE: [CASE-10690] Other issue");
  });
});
