import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({
  cases: vi.fn(), read: vi.fn(), search: vi.fn(),
}));
vi.mock("../lib/case-store", () => ({ getCases: f.cases }));
vi.mock("../lib/crm-workspace", () => ({ readWorkspaceCrm: f.read, searchWorkspaceCrm: f.search }));
import router from "./crm";
const app = express();
app.use((req, res, next) => {
  if (!req.headers["x-test-agent"]) { res.sendStatus(401); return; }
  req.log = { warn: vi.fn() } as never;
  next();
});
app.use(router);
const empty = { accounts: [], contacts: [], assets: [], serviceLocations: [], truncated: false };
beforeEach(() => {
  vi.clearAllMocks();
  f.cases.mockResolvedValue([{ id: "CASE-1", accountId: "server-owned", contactId: null, assetId: null }]);
  f.read.mockResolvedValue(empty);
  f.search.mockResolvedValue(empty);
});
describe("workspace CRM routes", () => {
  it("does not load CRM for an unauthorized request", async () => {
    expect((await request(app).get("/crm/workspace")).status).toBe(401);
    expect(f.read).not.toHaveBeenCalled();
  });
  it("uses server-owned case references even if browser supplies arbitrary IDs", async () => {
    const response = await request(app).get("/crm/workspace?accountId=browser-selected").set("x-test-agent", "yes");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(f.read).toHaveBeenCalledWith([{ id: "CASE-1", accountId: "server-owned", contactId: null, assetId: null }]);
  });
  it("validates bounded lookup parameters before touching CRM", async () => {
    expect((await request(app).get("/crm/lookup?kind=bogus&q=test").set("x-test-agent", "yes")).status).toBe(400);
    expect((await request(app).get("/crm/lookup?kind=asset").set("x-test-agent", "yes")).status).toBe(400);
    expect(f.search).not.toHaveBeenCalled();
    const response = await request(app).get("/crm/lookup").query({ kind: "asset", q: "SN-42", accountId: "opaque:account" }).set("x-test-agent", "yes");
    expect(response.status).toBe(200);
    expect(f.search).toHaveBeenCalledWith("asset", "SN-42", "opaque:account", undefined, undefined);
  });
  it("accepts exact opaque IDs and continuation offsets but rejects malformed paging", async () => {
    for (const offset of ["-1", "0.5", "10000001", "NaN"]) {
      expect((await request(app).get("/crm/lookup").query({ kind: "directory", q: "", offset }).set("x-test-agent", "yes")).status).toBe(400);
    }
    expect(f.search).not.toHaveBeenCalled();
    const response = await request(app).get("/crm/lookup").query({ kind: "contact", q: "", recordId: "contact:opaque", offset: 100 }).set("x-test-agent", "yes");
    expect(response.status).toBe(200);
    expect(f.search).toHaveBeenCalledWith("contact", "", undefined, 100, "contact:opaque");
  });
  it("reports an outage explicitly without exposing database diagnostics", async () => {
    f.read.mockRejectedValueOnce(new Error("private SQL details"));
    const response = await request(app).get("/crm/workspace").set("x-test-agent", "yes");
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain("private SQL");
  });
});
