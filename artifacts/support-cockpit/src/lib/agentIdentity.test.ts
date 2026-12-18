import { describe, expect, it } from "vitest";
import {
  formatPersonDisplayName,
  resolveAgentDisplayName,
  resolveAgentFirstName,
  resolveGreetingFirstName,
} from "./agentIdentity";

describe("agent display identity", () => {
  it("keeps a complete Entra first and last name", () => {
    expect(resolveAgentDisplayName({
      firstName: "Michael",
      lastName: "Millane",
      email: "michael.millane@tiniusolsen.com",
    })).toBe("Michael Millane");
  });

  it("recovers the missing first name from Michael's directory email", () => {
    expect(resolveAgentDisplayName({
      firstName: null,
      lastName: "Millane",
      email: "michaelmillane@tiniusolsen.com",
    })).toBe("Michael Millane");
  });

  it("recovers Michael when Entra puts the surname in the first-name field", () => {
    expect(resolveAgentDisplayName({
      firstName: "Millane",
      lastName: null,
      email: "michaelmillane@tiniusolsen.com",
    })).toBe("Michael Millane");
  });

  it("uses Sanjay's canonical directory name when Entra only supplies the login alias", () => {
    expect(resolveAgentDisplayName({
      firstName: "SPathak",
      lastName: null,
      email: "SPathak@tiniusolsen.com",
    })).toBe("Sanjay Pathak");
  });

  it("formats canonical CRM emails as friendly employee names", () => {
    expect(formatPersonDisplayName("michael.millane@tiniusolsen.com")).toBe("Michael Millane");
    expect(formatPersonDisplayName("btait@tiniusolsen.com")).toBe("Bobby Tait");
    expect(formatPersonDisplayName("Unassigned")).toBe("Unassigned");
  });

  it("uses the canonical login email for Michael's Home greeting", () => {
    expect(resolveGreetingFirstName(
      "Millane",
      "michael.millane@tiniusolsen.com",
    )).toBe("Michael");
  });

  it("returns only the first name for the Home greeting", () => {
    expect(resolveAgentFirstName({
      firstName: "Michael",
      lastName: "Millane",
    })).toBe("Michael");
  });
});