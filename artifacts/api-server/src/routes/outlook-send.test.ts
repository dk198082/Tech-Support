import express from "express";
import request from "supertest";
import { beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ auth: vi.fn(), check: vi.fn() }));
vi.mock("../lib/outlook-send-auth.js", () => ({ verifyOutlookSendToken: h.auth }));
vi.mock("../lib/outlook-send-subject.js", () => ({ checkOutlookSubject: h.check }));
vi.mock("../lib/outlook-companion.js", () => ({ OutlookError: class extends Error { constructor(public status: number, message: string) { super(message); } } }));
vi.mock("../lib/auth.js", () => ({ getCanonicalAppOrigin: () => "https://approved.example" }));
import { outlookSendRouter } from "./outlook-send.js";
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.log = { warn: vi.fn() } as any; next(); });
app.use(outlookSendRouter);
const body = { conversationId: "conv", mailboxEmail: "agent@example.com", subject: "Re: Test" };
beforeEach(() => {
  vi.clearAllMocks();
  h.auth.mockResolvedValue({ id: "user" });
  h.check.mockResolvedValue({ caseId: "CASE-01069", subject: "Re: [CASE-01069] Test" });
});
it("requires Office SSO and does not accept a session cookie alone", async () => {
  await request(app).post("/api/outlook/send/subject").set("Cookie", "sid=session").send(body).expect(401);
  expect(h.check).not.toHaveBeenCalled();
});
it("validates the body before a mailbox query", async () => {
  await request(app).post("/api/outlook/send/subject").set("Authorization", "Bearer office").send({ ...body, conversationId: "" }).expect(400);
  expect(h.auth).not.toHaveBeenCalled();
});
it("passes only the authenticated principal to the read-only resolver", async () => {
  const r = await request(app).post("/api/outlook/send/subject").set("Authorization", "Bearer office").send(body).expect(200);
  expect(r.headers["cache-control"]).toBe("no-store");
  expect(r.body.subject).toBe("Re: [CASE-01069] Test");
  expect(h.check).toHaveBeenCalledWith({ id: "user" }, body);
});
it("does not expose provider diagnostics on failures", async () => {
  h.auth.mockRejectedValue(new Error("private token diagnostics"));
  const r = await request(app).post("/api/outlook/send/subject").set("Authorization", "Bearer office").send(body).expect(503);
  expect(JSON.stringify(r.body)).not.toContain("private");
  expect(h.check).not.toHaveBeenCalled();
});
it("serves the exact canonical runtime allowlist, ignoring untrusted hosts", async () => {
  const r = await request(app).get("/.well-known/microsoft-officeaddins-allowed.json").set("Host", "attacker.example").expect(200);
  expect(r.body).toEqual({ allowed: ["https://approved.example/outlook-addin/send-check.js"] });
});
