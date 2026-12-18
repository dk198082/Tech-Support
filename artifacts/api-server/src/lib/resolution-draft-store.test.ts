import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const client = { query, release: vi.fn() };
const pool = { connect: vi.fn(async () => client) };
vi.mock("./d365crm-db.js", () => ({ getD365CrmPool: () => pool }));

import {
  CaseMutationError,
  getResolutionDraft,
  saveGeneratedResolutionDraft,
  saveResolutionDraft,
} from "./crm-d365db-cases.js";

describe("durable resolution draft store", () => {
  beforeEach(() => query.mockReset());

  it("distinguishes a missing draft from a missing case", async () => {
    query.mockResolvedValueOnce({ rows: [{ resolution_draft: null }] });
    await expect(getResolutionDraft("CASE-1")).resolves.toBeNull();
    query.mockResolvedValueOnce({ rows: [{ resolution_draft: { summary: "saved", steps: ["one"], revision: 1 } }] });
    await expect(getResolutionDraft("CASE-1")).resolves.toMatchObject({ revision: 1 });
  });

  it("saves revision one, increments with CAS, and syncs confirmed step shape", async () => {
    query.mockResolvedValueOnce({ rows: [{ resolution_draft: { summary: "", steps: [], revision: 1 } }] });
    await expect(saveResolutionDraft("CASE-1", { summary: "", steps: [] }, null))
      .resolves.toMatchObject({ revision: 1 });
    expect(JSON.parse(query.mock.calls[0][1][2])).toEqual([]);

    query.mockResolvedValueOnce({ rows: [{ resolution_draft: { summary: "edited", steps: ["restart"], revision: 2 } }] });
    await expect(saveResolutionDraft("CASE-1", { summary: "edited", steps: ["restart"] }, 1))
      .resolves.toMatchObject({ revision: 2 });
    expect(JSON.parse(query.mock.calls[1][1][2])).toEqual([{ id: "draft-step-1", text: "restart" }]);
  });

  it("rejects stale refresh and Closed writes distinctly", async () => {
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ status: "In Progress", resolution_draft: {} }] });
    await expect(saveResolutionDraft("CASE-1", { summary: "new", steps: [] }, 1))
      .rejects.toMatchObject({ code: "conflict" });
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ status: "Closed", resolution_draft: null }] });
    await expect(saveResolutionDraft("CASE-1", { summary: "new", steps: [] }, 1))
      .rejects.toMatchObject({ code: "closed" });
    expect(new CaseMutationError("closed")).toBeInstanceOf(Error);
  });

  it("returns the manual winner when generation loses the empty-draft race", async () => {
    query.mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ status: "In Progress", resolution_draft: {
        summary: "manual", steps: ["keep this"], revision: 1,
      } }] })
      .mockResolvedValueOnce({ rows: [{ resolution_draft: {
        summary: "manual", steps: ["keep this"], revision: 1,
      } }] });
    await expect(saveGeneratedResolutionDraft("CASE-1", {
      summary: "ai", steps: ["overwrite"],
    })).resolves.toEqual({ summary: "manual", steps: ["keep this"], revision: 1 });
  });
});