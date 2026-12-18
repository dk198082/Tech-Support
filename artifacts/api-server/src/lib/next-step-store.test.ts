import { beforeEach, describe, expect, it, vi } from "vitest";
import { approveNextStep, getNextStep } from "./next-step-store.js";
const mocks = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn(), read: vi.fn() }));
vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: () => ({ query: mocks.read, connect: async () => ({ query: mocks.query, release: mocks.release }) }),
}));
const sources = [{ id: "kb-1", title: "Calibration" }];
const previous = { text: "Old approved action", sources, revision: 2, approvedBy: "agent@example.com", approvedAt: "2026-10-08T00:00:00Z" };
describe("Durable next step approvals", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("FOR UPDATE") ? [{ status: "In Progress", recommended_next_step: null }] : [] }));
  });
  it("locks the case, persists only approved content and commits with attribution", async () => {
    const result = await approveNextStep("CASE-1", "Agent approved action", sources, null, "agent@example.com");
    expect(result).toMatchObject({ text: "Agent approved action", sources, revision: 1, approvedBy: "agent@example.com" });
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("FOR UPDATE"), ["CASE-1"]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("UPDATE crm.techdesk_case"), [JSON.stringify(result), "CASE-1"]);
    expect(mocks.query).toHaveBeenCalledWith("COMMIT");
    expect(mocks.release).toHaveBeenCalled();
  });
  it.each(["closed", "changed"])("rolls back and never updates when the case is %s", async scenario => {
    mocks.query.mockImplementation(async (sql: string) => ({
      rows: sql.includes("FOR UPDATE") ? [{ status: scenario === "closed" ? "Closed" : "In Progress", recommended_next_step: previous }] : [],
    }));
    await expect(approveNextStep("CASE-1", "New action", sources, scenario === "closed" ? 2 : 1, "agent@example.com"))
      .rejects.toMatchObject({ status: 409 });
    expect(mocks.query.mock.calls.some(([sql]) => String(sql).startsWith("UPDATE"))).toBe(false);
    expect(mocks.query).toHaveBeenCalledWith("ROLLBACK");
  });
  it("increments the revision only after an explicit approval against the current revision", async () => {
    mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("FOR UPDATE") ? [{ status: "In Progress", recommended_next_step: previous }] : [] }));
    expect((await approveNextStep("CASE-1", "Revised", sources, 2, "another-agent@example.com")).revision).toBe(3);
  });
  it("reads saved content independently of browser state", async () => {
    mocks.read.mockResolvedValue({ rows: [{ recommended_next_step: previous }] });
    expect(await getNextStep("CASE-1")).toEqual(previous);
    mocks.read.mockResolvedValue({ rows: [{ recommended_next_step: null }] });
    expect(await getNextStep("CASE-1")).toBeNull();
  });
});
