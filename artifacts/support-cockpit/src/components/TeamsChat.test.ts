import { describe, expect, it } from "vitest";
import { resolveRecipientEmail } from "./TeamsChat";

describe("resolveRecipientEmail", () => {
  const directoryUsers = [
    {
      id: "bobby-tait",
      displayName: "Bobby Tait",
      email: "btait@tiniusolsen.com",
      jobTitle: "Support Engineer",
      department: "Support",
    },
  ];

  it("resolves a CRM-style last-name-first participant to the directory email", () => {
    expect(resolveRecipientEmail(
      {
        name: "Tait, Bobby",
        role: "Team Member",
        usageCount: 1,
        lastSeen: 1,
      },
      directoryUsers,
    )).toBe("btait@tiniusolsen.com");
  });

  it("keeps an email already attached to the participant", () => {
    expect(resolveRecipientEmail(
      {
        name: "Tait, Bobby",
        email: "bobby.tait@example.test",
        role: "Team Member",
        usageCount: 1,
        lastSeen: 1,
      },
      directoryUsers,
    )).toBe("bobby.tait@example.test");
  });

  it("ignores a middle initial when matching a directory display name", () => {
    expect(resolveRecipientEmail(
      {
        name: "Sanjay K Pathak",
        role: "Team Member",
        usageCount: 1,
        lastSeen: 1,
      },
      [{
        id: "sanjay-pathak",
        displayName: "Sanjay Pathak",
        email: "SPathak@tiniusolsen.com",
        jobTitle: null,
        department: null,
      }],
    )).toBe("SPathak@tiniusolsen.com");
  });
});