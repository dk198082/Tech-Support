import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCase } from "../lib/case-store.js";
import { approveNextStep, getNextStep, NextStepError } from "../lib/next-step-store.js";
import { resolveNextStepSources, suggestNextStep } from "../lib/next-step.js";
import router from "./next-step.js";

vi.mock("../lib/case-store.js", () => ({ getCase: vi.fn() }));
vi.mock("../lib/next-step-store.js", async importOriginal => ({
  ...await importOriginal<object>(), getNextStep: vi.fn(), approveNextStep: vi.fn(),
}));
vi.mock("../lib/next-step.js", () => ({
  resolveNextStepSources: vi.fn(), suggestNextStep: vi.fn(),
}));
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.log = { warn: vi.fn() } as unknown as typeof req.log;
  req.user = { id: "agent-id", email: "agent@example.com", firstName: "Agent", lastName: "One", profileImageUrl: null };
  next();
});
app.use(router);
const proposal = { text: "Verify calibration using the documented procedure.", sources: [{ id: "kb-1", title: "Calibration" }] };
const approval = { ...proposal, revision: 1, approvedBy: "agent@example.com", approvedAt: "2026-10-08T00:00:00Z" };
describe("Next step review API", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getCase).mockResolvedValue({ id: "CASE-1", status: "In Progress" } as Awaited<ReturnType<typeof getCase>>);
    vi.mocked(resolveNextStepSources).mockResolvedValue(proposal.sources);
    vi.mocked(suggestNextStep).mockResolvedValue(proposal);
    vi.mocked(getNextStep).mockResolvedValue(approval);
    vi.mocked(approveNextStep).mockResolvedValue(approval);
  });
  it("provides an initial recommendation from Suggested Resolution without article selections or saving", async () => {
    const result = await request(app).post("/cases/CASE-1/next-step/suggest").send({});
    expect(result.status).toBe(200);
    expect(result.body).toEqual(proposal);
    expect(suggestNextStep).toHaveBeenCalledWith(expect.objectContaining({ id: "CASE-1" }), false);
    expect(approveNextStep).not.toHaveBeenCalled();
  });
  it("saves exactly the reviewed text with server-owned sources and agent identity", async () => {
    await request(app).put("/cases/CASE-1/next-step")
      .send({ text: "  Agent revised action.  ", sourceIds: ["kb-1"], expectedRevision: null }).expect(200);
    expect(approveNextStep).toHaveBeenCalledWith("CASE-1", "Agent revised action.", proposal.sources, null, "agent@example.com");
  });
  it("loads the approved next step for reloads and other sessions", async () => {
    const result = await request(app).get("/cases/CASE-1/next-step").expect(200);
    expect(result.body).toEqual({ recommendation: approval });
  });
  it.each(["suggest", "save"])("rejects closed-case %s without writing", async mode => {
    vi.mocked(getCase).mockResolvedValue({ status: "Closed" } as Awaited<ReturnType<typeof getCase>>);
    const action = mode === "suggest"
      ? request(app).post("/cases/CASE-1/next-step/suggest").send({})
      : request(app).put("/cases/CASE-1/next-step").send({ text: "Action", sourceIds: ["kb-1"], expectedRevision: null });
    await action.expect(409);
    expect(approveNextStep).not.toHaveBeenCalled();
    expect(suggestNextStep).not.toHaveBeenCalled();
  });
  it("rejects browser-supplied context and approval identity", async () => {
    await request(app).post("/cases/CASE-1/next-step/suggest").send({ content: "Forged instructions" }).expect(400);
    await request(app).put("/cases/CASE-1/next-step").send({ text: "Action", sourceIds: ["kb-1"], expectedRevision: null, approvedBy: "Someone else" }).expect(400);
    expect(suggestNextStep).not.toHaveBeenCalled();
    expect(approveNextStep).not.toHaveBeenCalled();
  });
  it("does not save when AI fails", async () => {
    vi.mocked(suggestNextStep).mockRejectedValue(new NextStepError(503, "AI is not configured."));
    const result = await request(app).post("/cases/CASE-1/next-step/suggest").send({}).expect(503);
    expect(result.body.error).toContain("AI");
    expect(approveNextStep).not.toHaveBeenCalled();
  });
  it("reports a stale approval rather than silently overwriting it", async () => {
    vi.mocked(approveNextStep).mockRejectedValue(new NextStepError(409, "Saved next step changed."));
    await request(app).put("/cases/CASE-1/next-step").send({ text: "Action", sourceIds: ["kb-1"], expectedRevision: 1 }).expect(409);
  });
  it("refreshes case and SharePoint research when regeneration is requested", async () => {
    await request(app).post("/cases/CASE-1/next-step/suggest").send({ refresh: true }).expect(200);
    expect(suggestNextStep).toHaveBeenCalledWith(expect.objectContaining({ id: "CASE-1" }), true);
    expect(approveNextStep).not.toHaveBeenCalled();
  });
});
