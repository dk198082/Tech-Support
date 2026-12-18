import { describe, expect, it } from "vitest";
import { getCaseLanding } from "./case-landing";

describe("Full case deep links", () => {
  const cases = [{ id: "CASE-01084" }, { id: "CASE-1069" }];

  it("opens the requested case in the detailed workspace, not the first case", () => {
    expect(getCaseLanding("?caseId=CASE-1069", cases)).toEqual({
      selectedCaseId: "CASE-1069", view: "cockpit",
    });
  });

  it("keeps ordinary visits on Home", () => {
    expect(getCaseLanding("", cases)).toEqual({
      selectedCaseId: "CASE-01084", view: "home",
    });
  });

  it("does not open an unavailable case", () => {
    expect(getCaseLanding("?caseId=missing", cases).view).toBe("home");
    expect(getCaseLanding("?caseId=CASE-1069", [])).toEqual({
      selectedCaseId: null, view: "home",
    });
  });

  it("decodes the case ID without changing its format", () => {
    expect(getCaseLanding("?caseId=CASE%2D1069", cases).selectedCaseId).toBe("CASE-1069");
  });
});
