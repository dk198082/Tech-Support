import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "@workspace/db";
import router from "../routes/email-workspace.js";
import { prepareSignatureImages } from "./signature-images.js";
import { ensureEmailWorkspaceSchema } from "./email-workspace-store.js";
import { GraphEmailProvider } from "./email-store.js";

const storage = vi.hoisted(() => ({ objects: new Map<string, Buffer>(), create: vi.fn(async () => "https://upload.example.test/private") }));
vi.mock("./case-file-storage.js", () => ({
  createCaseFileUploadUrl: storage.create,
  createSignatureUploadObjectPath: vi.fn((id?: string) => `/objects/signature-image-uploads/${id ?? randomUUID()}`),
  createSignatureImageObjectPath: vi.fn(() => `blob-sig-${randomUUID()}`),
  fetchCaseFile: vi.fn(async (path: string) => new Response(storage.objects.get(path) ?? null, { status: storage.objects.has(path) ? 200 : 404 })),
  storeCaseFile: vi.fn(async (path: string, bytes: Buffer) => { storage.objects.set(path, bytes); return { sha256: "test-sha256", sizeBytes: bytes.byteLength }; }),
}));
vi.mock("./graph-client.js", () => ({
  GRAPH_BASE: "https://graph.microsoft.com/v1.0", getGraphToken: vi.fn(async () => "test"), readGraphCredentials: vi.fn(() => ({ ok: true })),
}));
vi.mock("./support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.test" }));
vi.mock("./personal-email-triage-store.js", () => ({
  getPersonalMailboxConnection: vi.fn(async () => ({ accessToken: "test", mailboxEmail: "personal@example.test" })),
  verifyPersonalMailboxAccess: vi.fn(),
}));
const user = `signature-images-test-${randomUUID()}`;
const scope = { userId: user, mode: "support" as const, mailboxEmail: "support@example.test" };
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  const id = req.header("x-test-agent");
  req.isAuthenticated = (() => !!id) as typeof req.isAuthenticated;
  if (id) req.user = { id } as Express.User;
  next();
});
app.use("/api", router);
const url = (path = "", mode = "support") => `/api/email-workspace/signature-images${path}?mode=${mode}`;
let png: Buffer;
async function upload(bytes = png, contentType = "image/png") {
  const response = await request(app).post(url()).set("x-test-agent", user).send({ size: bytes.length, contentType });
  expect(response.status).toBe(201);
  storage.objects.set(`/objects/signature-image-uploads/${response.body.id}`, bytes);
  return response.body.id as string;
}
async function complete(id: string) {
  return request(app).post(url(`/${id}/complete`)).set("x-test-agent", user).send({});
}
beforeAll(async () => {
  await ensureEmailWorkspaceSchema();
  png = await sharp({ create: { width: 20, height: 10, channels: 4, background: "#345678" } }).png().toBuffer();
});
beforeEach(() => vi.clearAllMocks());
afterAll(async () => {
  vi.unstubAllGlobals();
  for (const table of ["email_workspace_signature_images", "email_workspace_signatures"]) await pool.query(`DELETE FROM ${table} WHERE user_id=$1`, [user]);
  await pool.end();
});

describe("private signature logos", () => {
  it("requires authentication and rejects unsafe types, empty files and oversized files", async () => {
    expect((await request(app).post(url()).send({ size: 10, contentType: "image/png" })).status).toBe(401);
    for (const input of [{ size: 10, contentType: "image/svg+xml" }, { size: 0, contentType: "image/png" }, { size: 2097153, contentType: "image/png" }]) {
      expect((await request(app).post(url()).set("x-test-agent", user).send(input)).status).toBe(400);
    }
  });
  it("validates actual image bytes, not the supplied MIME type", async () => {
    expect((await complete(await upload(Buffer.from("<svg onload='bad()'></svg>")))).status).toBe(400);
    expect((await complete(await upload(png, "image/jpeg"))).status).toBe(400);
  });
  it("requires a completed upload owned by this agent and sender for preview and signature saves", async () => {
    const id = await upload();
    const src = `/api/email-workspace/signature-images/${id}?mode=support`;
    expect((await request(app).get(url(`/${id}`)).set("x-test-agent", user)).status).toBe(404);
    expect((await request(app).post("/api/email-workspace/signatures?mode=support").set("x-test-agent", user).send({ name: "Logo", html: `<img src="${src}">` })).status).toBe(403);
    expect((await complete(id)).status).toBe(200);
    expect((await request(app).get(url(`/${id}`)).set("x-test-agent", "other-agent")).status).toBe(404);
    expect((await request(app).get(url(`/${id}`, "personal")).set("x-test-agent", user)).status).toBe(404);
    const preview = await request(app).get(url(`/${id}`)).set("x-test-agent", user);
    expect(preview.status).toBe(200);
    expect(preview.headers["content-type"]).toContain("image/png");
    expect(preview.headers["x-content-type-options"]).toBe("nosniff");
    expect(preview.headers["cache-control"]).toBe("no-store");
    const saved = await request(app).post("/api/email-workspace/signatures?mode=support").set("x-test-agent", user).send({ name: "Logo", html: `<img src="${src}">` });
    expect(saved.status).toBe(201);
    expect(saved.body.html).toContain(src);
    await expect(prepareSignatureImages({ ...scope, userId: "other-agent" }, saved.body.html)).rejects.toThrow(/not available/);
    await expect(prepareSignatureImages({ ...scope, mailboxEmail: "different@example.test" }, saved.body.html)).rejects.toThrow(/not available/);
    await expect(prepareSignatureImages({ ...scope, mode: "personal" }, saved.body.html)).rejects.toThrow(/this sender/);
  });
  it("keeps validated bytes immutable after upload URL reuse and deduplicates CID attachments", async () => {
    const id = await upload();
    const result = await complete(id);
    storage.objects.set(`/objects/signature-image-uploads/${id}`, Buffer.from("overwritten"));
    const html = `<p>Hello</p><img src="${result.body.src}"><img src="${result.body.src}"><img src="https://example.test/hosted.png">`;
    const prepared = await prepareSignatureImages(scope, html);
    expect(prepared.html).toContain(`src="cid:techdesk-logo-${id}"`);
    expect(prepared.html).not.toContain("/api/email-workspace");
    expect(prepared.html).toContain("https://example.test/hosted.png");
    expect(prepared.attachments).toHaveLength(1);
    const file = prepared.attachments[0];
    expect(file.isInline).toBe(true);
    expect((await sharp(Buffer.from(file.contentBytes, "base64")).metadata()).format).toBe("png");
    expect((await complete(id)).body.src).toBe(result.body.src);
  });
  it.each([false, true])("delivers CID logos through the canonical Graph provider (reply=%s)", async reply => {
    const id = await upload();
    const result = await complete(id);
    const prepared = await prepareSignatureImages(scope, `<img src="${result.body.src}">`);
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      return init?.method === "POST" && String(url).endsWith("/send")
        ? new Response(null, { status: 202 }) : Response.json({ id: "draft-1" });
    }));
    await new GraphEmailProvider().sendMessage("CASE-10001", {
      subject: "Test", body: "", bodyHtml: prepared.html, toEmail: "customer@example.test", senderEmail: scope.mailboxEmail,
      fileAttachments: prepared.attachments, ...(reply ? { replyToGraphMessageId: "original" } : {}),
    });
    // Canonical sends add files individually to keep the draft-create request
    // bounded even when many small files (including a logo) are present.
    const attachment = calls.find(c => c.url.endsWith("/attachments"))?.body;
    expect(attachment).toMatchObject({ isInline: true, contentType: "image/png", contentId: `techdesk-logo-${id}` });
    expect(calls.some(c => c.body?.body?.content?.includes(`cid:${attachment.contentId}`))).toBe(true);
    vi.unstubAllGlobals();
  });
});
