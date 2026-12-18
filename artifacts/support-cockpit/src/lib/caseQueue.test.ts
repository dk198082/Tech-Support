import { describe, expect, it } from "vitest";
import {
  isCaseAssignedToAgent,
  isCaseInMyCases,
  isCaseOwnedByAgent,
  normalizePersonIdentity,
} from "./caseQueue";

describe("case queue ownership", () => {
  it("normalizes display names, email addresses, and email local-parts", () => {
    expect(normalizePersonIdentity("Michael Millane")).toBe("michaelmillane");
    expect(normalizePersonIdentity("Michael.Millane@example.com")).toBe("michaelmillane");
    expect(normalizePersonIdentity("michaelmillane")).toBe("michaelmillane");
  });

  it("keeps owned and assigned queues distinct", () => {
    const caseData = {
      owner: "Sanjay Pathak",
      assignedTo: "Michael Millane",
    } as never;

    expect(isCaseInMyCases(caseData, "michaelmillane")).toBe(false);
    expect(isCaseOwnedByAgent({ ...caseData, owner: "Michael Millane" }, "michaelmillane")).toBe(true);
    expect(isCaseAssignedToAgent(caseData, "michaelmillane")).toBe(true);
    expect(isCaseAssignedToAgent({ ...caseData, assignedTo: "Sanjay Pathak" }, "michaelmillane")).toBe(false);
  });

  it("matches a short directory username to full display names in both queues", () => {
    expect(isCaseInMyCases({ owner: "Bobby Tait" } as never, "btait")).toBe(true);
    expect(isCaseInMyCases({ owner: "Bobby Tait" } as never, "someoneelse")).toBe(false);
    expect(isCaseAssignedToAgent({ assignedTo: "Bobby Tait" } as never, "btait")).toBe(true);
  });
});