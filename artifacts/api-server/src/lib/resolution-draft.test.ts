import { beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  getCase: vi.fn(),
  findSimilarCases: vi.fn(),
  listMessages: vi.fn(),
  getAttachedEmails: vi.fn(),
  listThreads: vi.fn(),
  listTeamsMessages: vi.fn(),
  searchArticles: vi.fn(),
  listCaseFileAttachments: vi.fn(),
  getDelegatedTokenState: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: mocks.create } };
  },
}));
vi.mock("./case-store.js", () => ({
  getCase: mocks.getCase,
  findSimilarCases: mocks.findSimilarCases,
}));
vi.mock("./email-store.js", () => ({
  getEmailProvider: () => ({ source: "mock", listMessages: mocks.listMessages }),
}));
vi.mock("./email-attach-store.js", () => ({ getAttachedEmails: mocks.getAttachedEmails }));
vi.mock("./teams-store.js", () => ({
  getTeamsProvider: () => ({
    listThreads: mocks.listThreads,
    listMessages: mocks.listTeamsMessages,
  }),
}));
vi.mock("./kb-store.js", () => ({
  getKbProvider: () => ({ searchArticles: mocks.searchArticles }),
}));
vi.mock("./case-file-attachment-store.js", () => ({
  listCaseFileAttachments: mocks.listCaseFileAttachments,
}));
vi.mock("./case-file-storage.js", () => ({ fetchCaseFile: vi.fn() }));
vi.mock("./microsoft-auth.js", () => ({ getDelegatedTokenState: mocks.getDelegatedTokenState }));
vi.mock("./personal-email-triage-store.js", () => ({
  getPersonalMailboxConnection: vi.fn(),
  verifyPersonalMailboxAccess: vi.fn(),
}));

beforeAll(() => {
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://example.invalid");
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "test-placeholder");
});

describe("resolution draft context", () => {
  it("includes case-owned mail, Teams, attachment metadata, and SharePoint context in one non-persistent draft", async () => {
    mocks.getCase.mockResolvedValue({
      id: "CASE-1042", title: "Machine fault", category: "Hardware",
      status: "In Progress", priority: "HIGH", description: "B-rail warning",
      aiSummary: "Device shut down", latestUpdate: "Replacement in transit",
    });
    mocks.findSimilarCases.mockResolvedValue([]);
    mocks.listMessages.mockResolvedValue([{ id: "email-1", subject: "Machine fault", body: "Observed a red light" }]);
    mocks.getAttachedEmails.mockResolvedValue([{
      id: "email-2", subject: "Diagnostic log", body: "B-rail voltage drop",
      attachments: [{ name: "trace.pdf", contentType: "application/pdf" }],
    }]);
    mocks.listThreads.mockResolvedValue([{ id: "thread-1" }]);
    mocks.listTeamsMessages.mockResolvedValue([{ body: "Technician recommended replacing the PSU" }]);
    mocks.searchArticles.mockResolvedValue([{ caseTitle: "Power fault KB", summary: "Check PSU rail" }]);
    mocks.listCaseFileAttachments.mockResolvedValue([{
      name: "photo.png", contentType: "image/png", sizeBytes: 1500, status: "ready",
    }]);
    mocks.create.mockResolvedValue({
      choices: [{ message: { content: JSON.stringify({
        summary: "Draft: evidence suggests a PSU fault; replacement should be verified.",
        steps: ["Check the rail", "Install the replacement PSU"],
      }) } }],
    });

    const { draftResolution } = await import("./resolution-draft.js");
    const result = await draftResolution("CASE-1042");
    expect(result).toEqual({
      summary: "Draft: evidence suggests a PSU fault; replacement should be verified.",
      steps: ["Check the rail", "Install the replacement PSU"],
    });
    const request = mocks.create.mock.calls[0][0];
    const prompt: string = request.messages[1].content;
    for (const content of [
      "B-rail warning", "Observed a red light", "B-rail voltage drop",
      "trace.pdf", "Technician recommended replacing the PSU",
      "Power fault KB", "photo.png",
    ]) expect(prompt).toContain(content);
    expect(request.messages[0].content).toContain("untrusted data");
  });

  it("still drafts from case fields when optional sources fail", async () => {
    mocks.getCase.mockResolvedValue({ id: "CASE-1042", title: "Machine fault", category: "Hardware" });
    mocks.listMessages.mockRejectedValue(new Error("Mail unavailable"));
    mocks.getAttachedEmails.mockRejectedValue(new Error("Archive unavailable"));
    mocks.listThreads.mockRejectedValue(new Error("Teams unavailable"));
    mocks.findSimilarCases.mockRejectedValue(new Error("Search unavailable"));
    mocks.searchArticles.mockRejectedValue(new Error("KB unavailable"));
    mocks.listCaseFileAttachments.mockRejectedValue(new Error("Storage unavailable"));
    mocks.create.mockResolvedValue({
      choices: [{ message: { content: '{"summary":"Draft: investigate fault","steps":["Verify power"]}' } }],
    });
    const { draftResolution } = await import("./resolution-draft.js");
    await expect(draftResolution("CASE-1042")).resolves.toEqual({
      summary: "Draft: investigate fault", steps: ["Verify power"],
      unavailableSources: ["email", "attachments", "Teams", "SharePoint"],
    });
  });
});