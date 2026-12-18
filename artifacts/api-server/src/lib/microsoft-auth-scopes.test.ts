import { describe, expect, it } from "vitest";
import { MICROSOFT_SCOPES } from "./microsoft-auth.js";

describe("Microsoft delegated consent", () => {
  it("requests delegated shared-mail read permission for Outlook-selected support messages", () => {
    expect(MICROSOFT_SCOPES.split(" ")).toContain("https://graph.microsoft.com/Mail.Read.Shared");
  });
  it("requests Mail.ReadWrite for personal inbox triage actions", () => {
    expect(MICROSOFT_SCOPES.split(" ")).toContain("https://graph.microsoft.com/Mail.ReadWrite");
  });

  it("requests Mail.Send for personal mailbox sending", () => {
    expect(MICROSOFT_SCOPES.split(" ")).toContain("https://graph.microsoft.com/Mail.Send");
  });
});