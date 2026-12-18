import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const f = vi.hoisted(() => ({ getCase: vi.fn(), getCrmProvider: vi.fn() }));
vi.mock("../lib/case-store", () => ({ getCase: f.getCase }));
vi.mock("../lib/crm-store", () => ({ getCrmProvider: f.getCrmProvider }));
import { caseCustomerContextRouter } from "./case-customer-context";
import { requireAuth } from "../middlewares/requireAuth";

const app = express();
app.use((req, _res, next) => {
  req.isAuthenticated = (() => req.get("x-test-agent") === "yes") as typeof req.isAuthenticated;
  req.log = { warn: vi.fn() } as unknown as typeof req.log;
  next();
});
app.use(requireAuth, caseCustomerContextRouter);
const read = (id = "case /?#opaque") =>
  request(app).get(`/cases/${encodeURIComponent(id)}/customer-context`).set("x-test-agent", "yes");
let provider: { listAccounts: ReturnType<typeof vi.fn>; listContacts: ReturnType<typeof vi.fn>; listAssets: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.clearAllMocks();
  f.getCase.mockResolvedValue({ id: "case /?#opaque", accountId: "Account /?#A", contactId: "Contact:02", assetId: "Asset%03" });
  provider = {
    listAccounts: vi.fn(() => [{ id: "unrelated", name: "Other customer" }, { id: "Account /?#A", name: "Selected customer", privateNotes: "Do not expose" }]),
    listContacts: vi.fn(() => [{ id: "Contact:02", name: "Selected contact", email: "not-returned@example.invalid" }]),
    listAssets: vi.fn(() => [{ id: "Asset%03", name: "Selected machine", serialNumber: "SN-001", accountId: "Account /?#A" }]),
  };
  f.getCrmProvider.mockReturnValue(provider);
});

describe("case-scoped customer context", () => {
  it("requires authentication before reading either store", async () => {
    expect((await request(app).get("/cases/CASE-1/customer-context")).status).toBe(401);
    expect(f.getCase).not.toHaveBeenCalled();
    expect(f.getCrmProvider).not.toHaveBeenCalled();
  });
  it("returns only selected display fields and preserves opaque identifiers", async () => {
    const result = await read();
    expect(result.status).toBe(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(f.getCase).toHaveBeenCalledWith("case /?#opaque");
    expect(result.body).toEqual({
      caseId: "case /?#opaque",
      account: { id: "Account /?#A", name: "Selected customer", status: "found" },
      contact: { id: "Contact:02", name: "Selected contact", status: "found" },
      asset: { id: "Asset%03", name: "Selected machine", status: "found", serialNumber: "SN-001" },
    });
  });
  it("checks case existence before accessing CRM", async () => {
    f.getCase.mockResolvedValue(null);
    expect((await read()).status).toBe(404);
    expect(f.getCrmProvider).not.toHaveBeenCalled();
  });
  it("retains missing record IDs rather than claiming they are unlinked", async () => {
    provider.listAccounts.mockReturnValue([]);
    provider.listContacts.mockReturnValue([]);
    provider.listAssets.mockReturnValue([]);
    const { body } = await read();
    expect(body.account).toEqual({ id: "Account /?#A", name: null, status: "missing" });
    expect(body.contact).toEqual({ id: "Contact:02", name: null, status: "missing" });
    expect(body.asset).toEqual({ id: "Asset%03", name: null, status: "missing", serialNumber: null });
  });
  it("does not read collections for unlinked fields", async () => {
    f.getCase.mockResolvedValue({ id: "CASE-1", accountId: "", contactId: null, assetId: null });
    const { body, status } = await read("CASE-1");
    expect(status).toBe(200);
    for (const field of ["account", "contact", "asset"]) {
      expect(body[field]).toEqual({ id: null, name: null, status: "unlinked" });
    }
    expect(provider.listAccounts).not.toHaveBeenCalled();
    expect(provider.listContacts).not.toHaveBeenCalled();
    expect(provider.listAssets).not.toHaveBeenCalled();
  });
  it("reports unavailable CRM explicitly", async () => {
    f.getCrmProvider.mockReturnValue(null);
    expect((await read()).status).toBe(503);
  });
  it("does not expose provider diagnostics or convert provider failure into missing records", async () => {
    provider.listAssets.mockImplementation(() => { throw new Error("private SQL diagnostic"); });
    const result = await read();
    expect(result.status).toBe(503);
    expect(result.body).toEqual({ error: "Customer details are temporarily unavailable." });
  });
});
