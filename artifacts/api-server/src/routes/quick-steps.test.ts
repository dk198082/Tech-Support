import { describe, expect, it, vi } from "vitest";
import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";
const mocks = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn() }));
vi.mock("../lib/quick-steps-store.js", async importOriginal => ({ ...(await importOriginal<typeof import("../lib/quick-steps-store.js")>()), listQuickSteps: mocks.list, createQuickStep: mocks.create, updateQuickStep: mocks.update, deleteQuickStep: mocks.remove, restoreQuickStepDefaults: mocks.restore }));
import router from "./quick-steps.js";
import { QuickStepValidationError } from "../lib/quick-steps-store.js";
function app() {
  const server = express(); server.use(express.json());
  server.use((req: Request, _res: Response, next: NextFunction) => { const id = req.header("x-test-agent"); req.isAuthenticated = function (): this is Request & { user: NonNullable<Request["user"]> } { return Boolean(id); }; if (id) (req as unknown as { user: { id: string } }).user = { id }; next(); });
  server.use("/api", router); return server;
}
describe("Quick Steps routes", () => {
  it("requires authentication", async () => { await request(app()).get("/api/quick-steps").expect(401); });
  it("uses only canonical req.user.id for list/create/update/delete/reset", async () => {
    mocks.list.mockResolvedValue([]); mocks.create.mockResolvedValue({}); mocks.update.mockResolvedValue({}); mocks.remove.mockResolvedValue(true); mocks.restore.mockResolvedValue([]);
    const server = app();
    await request(server).get("/api/quick-steps").set("x-test-agent", "entra-a").expect(200);
    await request(server).post("/api/quick-steps").set("x-test-agent", "entra-a").send({ name: "x", enabled: true, shortcut: null, action: { type: "navigate", target: "home" }, ownerUserId: "entra-b" }).expect(201);
    await request(server).patch("/api/quick-steps/step-1").set("x-test-agent", "entra-a").send({ enabled: false }).expect(200);
    await request(server).delete("/api/quick-steps/step-1").set("x-test-agent", "entra-a").expect(204);
    await request(server).post("/api/quick-steps/restore-defaults").set("x-test-agent", "entra-a").expect(200);
    expect(mocks.list).toHaveBeenCalledWith("entra-a"); expect(mocks.create).toHaveBeenCalledWith("entra-a", expect.anything());
    expect(mocks.update).toHaveBeenCalledWith("entra-a", "step-1", { enabled: false }); expect(mocks.remove).toHaveBeenCalledWith("entra-a", "step-1"); expect(mocks.restore).toHaveBeenCalledWith("entra-a");
  });
  it("returns 404 for another user's missing step", async () => { mocks.update.mockResolvedValue(null); await request(app()).patch("/api/quick-steps/not-yours").set("x-test-agent", "entra-b").send({ enabled: false }).expect(404); });
  it("returns a clear 400 validation response for personal Ctrl/Meta shortcuts", async () => {
    mocks.create.mockRejectedValue(new QuickStepValidationError("Personal Quick Step shortcuts cannot use Ctrl, Cmd, or Meta. Use Alt and/or Shift instead."));
    const response = await request(app()).post("/api/quick-steps").set("x-test-agent", "entra-a").send({ shortcut: "Ctrl+W" }).expect(400);
    expect(response.body.error).toContain("cannot use Ctrl, Cmd, or Meta");
  });
});