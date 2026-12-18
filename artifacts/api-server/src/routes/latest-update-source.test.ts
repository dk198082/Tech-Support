import { beforeEach, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { EmailMessage } from "@workspace/api-zod";

const mocks = vi.hoisted(() => ({
  getCase: vi.fn(), listMessages: vi.fn(), attached: vi.fn(),
  graphRead: vi.fn(),
}));
vi.mock("../lib/case-store", () => ({ getCase: mocks.getCase }));
vi.mock("../lib/email-store", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/email-store")>(),
  getEmailProvider: () => ({ listMessages: mocks.listMessages }),
}));
vi.mock("../lib/graph-client", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/graph-client")>(),
  getGraphToken: vi.fn().mockResolvedValue("test-token"),
}));
vi.mock("../lib/graph-mail-read", () => ({ readGraphMailJson: mocks.graphRead }));
vi.mock("../lib/email-attach-store", () => ({ getAttachedEmails: mocks.attached, getAttachRecords: vi.fn().mockResolvedValue([]) }));
import { GraphEmailProvider } from "../lib/email-store";
import router from "./cases";

const app = express();
app.use((req, _res, next) => {
  req.log = { warn: vi.fn() } as unknown as typeof req.log;
  req.user = { email: "agent@example.com" } as typeof req.user;
  next();
});
app.use(router);
const url = "/cases/CASE-1/latest-update-source";
const date = "2026-10-29T10:00:00Z";
const email = { id: "email-1", subject: "Verified subject", timestamp: date } as EmailMessage;
const saved = { id: "CASE-1", latestUpdate: "Saved update", latestUpdateEmailId: email.id, latestUpdateEmailAt: date };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCase.mockResolvedValue({ ...saved });
  mocks.listMessages.mockResolvedValue([email]);
  mocks.attached.mockResolvedValue([]);
});

it("resolves the stored email ID and timestamp only within the selected case", async () => {
  const result = await request(app).get(url);
  expect(result.status).toBe(200);
  expect(result.body).toEqual({ status: "verified", latestUpdate: saved.latestUpdate, subject: email.subject, timestamp: "2026-10-29T10:00:00.000Z" });
  expect(mocks.listMessages).toHaveBeenCalledWith("CASE-1", "agent@example.com", undefined, { requireComplete: true });
  expect(mocks.attached).toHaveBeenCalledWith("CASE-1");
});

it("marks the update stale when a newer case email exists", async () => {
  mocks.listMessages.mockResolvedValue([email, { ...email, id: "newer", timestamp: "2026-10-30T10:00:00Z" }]);
  expect((await request(app).get(url)).body.status).toBe("stale");
});

it("does not match another message by subject or use a saved timestamp without its email", async () => {
  mocks.listMessages.mockResolvedValue([{ ...email, id: "different-email" }]);
  expect((await request(app).get(url)).body).toEqual({ status: "unavailable", latestUpdate: saved.latestUpdate });
});

it.each(["2026-10-28T10:00:00Z", "invalid"])("rejects mismatched or invalid source dates: %s", async timestamp => {
  mocks.listMessages.mockResolvedValue([{ ...email, timestamp }]);
  expect((await request(app).get(url)).body.status).toBe("unavailable");
});

it("cannot claim freshness when another email has an unknown date", async () => {
  mocks.listMessages.mockResolvedValue([email, { ...email, id: "unknown", timestamp: "" }]);
  expect((await request(app).get(url)).body.status).toBe("unavailable");
});

it("uses the server-owned attached snapshot in preference to a duplicate provider message", async () => {
  mocks.attached.mockResolvedValue([{ ...email, subject: "Attached snapshot" }]);
  expect((await request(app).get(url)).body.subject).toBe("Attached snapshot");
});

it("clearly reports legacy updates without source metadata without loading mail", async () => {
  mocks.getCase.mockResolvedValue({ id: "CASE-1", latestUpdate: "Legacy update" });
  expect((await request(app).get(url)).body).toEqual({ status: "missing", latestUpdate: "Legacy update" });
  expect(mocks.listMessages).not.toHaveBeenCalled();
});

it("reports mailbox failures without exposing unverified subject or timestamp", async () => {
  mocks.listMessages.mockRejectedValue(new Error("Mailbox unavailable"));
  expect((await request(app).get(url)).body).toEqual({ status: "unavailable", latestUpdate: saved.latestUpdate });
});

it("does not claim freshness from an attached source when Graph folder reads fail", async () => {
  mocks.attached.mockResolvedValue([email]);
  mocks.graphRead.mockRejectedValue(new Error("Graph folder access denied"));
  mocks.listMessages.mockImplementation((...args: Parameters<GraphEmailProvider["listMessages"]>) =>
    new GraphEmailProvider().listMessages(...args));
  expect((await request(app).get(url)).body).toEqual({ status: "unavailable", latestUpdate: saved.latestUpdate });
  expect(mocks.graphRead).toHaveBeenCalled();
});

it("checks case existence before looking up source details", async () => {
  mocks.getCase.mockResolvedValue(null);
  expect((await request(app).get(url)).status).toBe(404);
  expect(mocks.listMessages).not.toHaveBeenCalled();
});
