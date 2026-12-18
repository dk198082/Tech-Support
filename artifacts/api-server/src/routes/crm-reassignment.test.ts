import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import router from "./crm.js";
import { CrmReassignmentError } from "../lib/crm-reassignment.js";
const h = vi.hoisted(() => ({
  contact: vi.fn(), asset: vi.fn(), authenticated: true,
}));
vi.mock("../lib/crm-store", () => ({
  getCrmProvider: () => ({ reassignContact: h.contact, reassignAsset: h.asset }),
  waitForCrmReady: async () => true, getSourceInfo: vi.fn(),
}));
const app = express();
app.use(express.json(), (req, _res, next) => {
  Object.assign(req, { user: h.authenticated ? { id: "agent", email: "agent@example.com" } : undefined, log: { warn: vi.fn() } });
  next();
});
app.use(router);
beforeEach(() => {
  h.authenticated = true;
  h.contact.mockReset().mockResolvedValue({ id: "r1", accountId: "a2", name: "Alex", phone: "123" });
  h.asset.mockReset().mockResolvedValue({ id: "r1", accountId: "a2", name: "Machine", serialNumber: "SN-1" });
});
describe("Protected reassignment API", () => {
  it.each(["contacts", "assets"])("moves %s using the signed-in actor", async kind => {
    const response = await request(app).put(`/crm/${kind}/r1/account`).send({ accountId: "a2", expectedAccountId: "a1" }).expect(200);
    expect(response.body.accountId).toBe("a2");
    expect(kind === "contacts" ? h.contact : h.asset).toHaveBeenCalledWith("r1", "a2", "a1", "agent@example.com");
  });
  it("requires authentication", async () => {
    h.authenticated = false;
    await request(app).put("/crm/contacts/r1/account").send({ accountId: "a2", expectedAccountId: "a1" }).expect(401);
    expect(h.contact).not.toHaveBeenCalled();
  });
  it("rejects actor spoofing and missing concurrency checks", async () => {
    await request(app).put("/crm/contacts/r1/account").send({ accountId: "a2" }).expect(400);
    await request(app).put("/crm/contacts/r1/account").send({ accountId: "a2", expectedAccountId: "a1", actor: "spoof" }).expect(400);
    expect(h.contact).not.toHaveBeenCalled();
  });
  it("returns a conflict and the effective current account", async () => {
    h.contact.mockRejectedValue(new CrmReassignmentError(409, "Account changed.", "a3"));
    const response = await request(app).put("/crm/contacts/r1/account").send({ accountId: "a2", expectedAccountId: "a1" }).expect(409);
    expect(response.body.currentAccountId).toBe("a3");
  });
});
