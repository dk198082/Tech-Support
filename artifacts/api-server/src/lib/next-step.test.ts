import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveNextStepSources, suggestNextStep } from "./next-step.js";
import { getSuggestions, refreshSuggestions, getCachedSuggestionSources } from "./resolution-suggester.js";
import { getNextStep } from "./next-step-store.js";
vi.mock("./resolution-suggester.js", () => ({
  getSuggestions: vi.fn(), refreshSuggestions: vi.fn(), getCachedSuggestionSources: vi.fn(),
}));
vi.mock("./next-step-store.js", async importOriginal => ({
  ...await importOriginal<object>(), getNextStep: vi.fn(),
}));
const caseData = { id: "CASE-1", title: "Load drift", description: "Measurements differ", category: "Hardware" };
const result = {
  caseId: "CASE-1", approach: "Check calibration.", steps: ["Verify the reference load.", "Adjust calibration."],
  sources: [{ kind: "article" as const, id: "kb-1", title: "Calibration" }, { kind: "case" as const, id: "CASE-2", title: "Prior drift case" }],
  generatedAt: "2026-10-08T00:00:00Z", fromCache: true, aiAvailable: true,
};
describe("Next step from Suggested Resolution", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getSuggestions).mockResolvedValue(result);
    vi.mocked(refreshSuggestions).mockResolvedValue({ ...result, steps: ["Review fresh diagnostics."] });
    vi.mocked(getCachedSuggestionSources).mockReturnValue(result.sources);
    vi.mocked(getNextStep).mockResolvedValue(null);
  });
  it("uses the existing Suggested Resolution first step without selecting or pinning articles", async () => {
    expect(await suggestNextStep(caseData)).toEqual({
      text: "Verify the reference load.",
      sources: [{ id: "kb-1", title: "Calibration" }, { id: "CASE-2", title: "Prior drift case" }],
    });
    expect(getSuggestions).toHaveBeenCalledWith("CASE-1", "Load drift", "Hardware", "", "Measurements differ");
    expect(refreshSuggestions).not.toHaveBeenCalled();
  });
  it("regenerates Suggested Resolution only on an explicit refresh", async () => {
    expect((await suggestNextStep(caseData, true)).text).toBe("Review fresh diagnostics.");
    expect(refreshSuggestions).toHaveBeenCalled();
    expect(getSuggestions).not.toHaveBeenCalled();
  });
  it("allows a case-only recommendation when no matching SharePoint or prior case source exists", async () => {
    vi.mocked(getSuggestions).mockResolvedValue({ ...result, sources: [] });
    expect((await suggestNextStep(caseData)).sources).toEqual([]);
    expect(await resolveNextStepSources("CASE-1", [])).toEqual([]);
  });
  it("uses the approach when Suggested Resolution has no numbered steps", async () => {
    vi.mocked(getSuggestions).mockResolvedValue({ ...result, steps: [] });
    expect((await suggestNextStep(caseData)).text).toBe("Check calibration.");
  });
  it.each([false, true])("reports unavailable or empty AI guidance clearly (AI available: %s)", async aiAvailable => {
    vi.mocked(getSuggestions).mockResolvedValue({ ...result, aiAvailable, steps: [], approach: "" });
    await expect(suggestNextStep(caseData)).rejects.toMatchObject({ status: 503 });
  });
  it("resolves both historical-case and SharePoint source metadata only from server-owned evidence", async () => {
    expect(await resolveNextStepSources("CASE-1", ["CASE-2", "kb-1"])).toEqual([
      { id: "CASE-2", title: "Prior drift case" }, { id: "kb-1", title: "Calibration" },
    ]);
    await expect(resolveNextStepSources("CASE-1", ["fabricated"])).rejects.toMatchObject({ status: 409 });
    await expect(resolveNextStepSources("CASE-1", ["kb-1", "kb-1"])).rejects.toMatchObject({ status: 400 });
  });
  it("preserves historical evidence when editing an approved recommendation after server cache expiry", async () => {
    vi.mocked(getCachedSuggestionSources).mockReturnValue([]);
    vi.mocked(getNextStep).mockResolvedValue({
      text: "Approved", sources: [{ id: "old-kb", title: "Prior evidence" }],
      revision: 1, approvedBy: "agent@example.com", approvedAt: "2026-10-08T00:00:00Z",
    });
    expect(await resolveNextStepSources("CASE-1", ["old-kb"])).toEqual([{ id: "old-kb", title: "Prior evidence" }]);
  });
});
