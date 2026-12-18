import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "@workspace/db";
import router from "./email-workspace.js";
import triageRouter from "./email-triage.js";
import { withWorkspaceDraftDelivery } from "../lib/email-workspace-service.js";
import { ensureEmailWorkspaceSchema } from "../lib/email-workspace-store.js";
import { GraphEmailProvider } from "../lib/email-store.js";
import { sendWithSharedCaseHistory } from "../lib/case-email-history.js";
import { findAttachRecordByMessageId, type AttachRecord } from "../lib/email-attach-store.js";
import { WORKSPACE_ATTACHMENT_LIMIT, WORKSPACE_SIMPLE_LIMIT } from "../lib/email-workspace-attachments.js";
import { readPreparation, cancelPreparation } from "../lib/email-workspace-progress.js";

const evidence = vi.hoisted(() => ({ records: [] as AttachRecord[], bytes: vi.fn() }));
vi.mock("../lib/d365crm-db.js", () => ({ getD365CrmPool: () => ({}) }));
vi.mock("../lib/case-store.js", () => ({ getCase: async () => ({ id: "CASE-TEST" }), recordCaseActivity: vi.fn() }));
vi.mock("../lib/case-email-attachment-store.js", () => ({
  persistEmailAttachmentBytes: evidence.bytes, archiveGraphEmailAttachments: vi.fn(),
  listEmailAttachmentRecords: async () => [], isServerOwnedEmailMailbox: () => true,
}));
vi.mock("../lib/email-attach-store.js", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/email-attach-store.js")>(),
  getAttachedCaseIdsByGraphIds: async () => new Map(),
  upsertAttachment: async (record: AttachRecord) => {
    const index = evidence.records.findIndex(r => r.graphMessageId === record.graphMessageId);
    if (index < 0) evidence.records.push(structuredClone(record));
    else evidence.records[index] = structuredClone(record);
    return record;
  },
}));

vi.mock("../lib/graph-client.js", () => ({ GRAPH_BASE: "https://graph.microsoft.com/v1.0", getGraphToken: vi.fn(async () => "test-support-token") }));
vi.mock("../lib/support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.test" }));
vi.mock("../lib/personal-email-triage-store.js", () => ({
  getPersonalMailboxConnection: vi.fn(async (id: string) => ({ accessToken: `test-${id}`, mailboxEmail: `${id}@example.test` })),
  verifyPersonalMailboxAccess: vi.fn(async () => undefined),
}));

const prefix = `email-workspace-test-${randomUUID()}`;
const agentA = `${prefix}-a`, agentB = `${prefix}-b`;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  const agent = req.header("x-test-agent");
  if (agent) req.user = { id: agent } as Express.User;
  req.isAuthenticated = (() => Boolean(agent)) as typeof req.isAuthenticated;
  next();
});
app.use("/api", router);
app.use("/api", triageRouter);

type GraphDraft = Record<string, any>;
const remote = new Map<string, GraphDraft>();
let counter = 0;
const uploads = new Map<string, { parent: GraphDraft; file: GraphDraft; offset: number }>();
let uploadFailure = false;
let editDuringUpload: GraphDraft | undefined;
const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
  if (String(url).startsWith("https://outlook.office.com/upload/")) {
    if (uploadFailure) return new Response(null, { status: 503 });
    const session = uploads.get(String(url))!;
    session.offset += (init?.body as Buffer).length;
    if (editDuringUpload) editDuringUpload["@odata.etag"] = 'W/"edited-during-upload"';
    if (session.offset < session.file.size) return Response.json({ nextExpectedRanges: [String(session.offset)] });
    session.parent.attachments = [...(session.parent.attachments ?? []), session.file];
    return new Response(null, { status: 201, headers: { Location:
      `https://outlook.office.com/api/v2.0/Users('owner')/Messages('canonical')/Attachments('${session.file.id}')` } });
  }
  const path = new URL(String(url)).pathname;
  const key = path.replace(/\/v1\.0\//, "");
  const payload = init?.body ? JSON.parse(String(init.body)) : {};
  if (key.endsWith("/attachments/createUploadSession")) {
    const parent = remote.get(key.replace(/\/attachments\/createUploadSession$/, ""))!;
    const id = `uploaded-${++counter}`, item = payload.AttachmentItem;
    const file = { ...item, "@odata.type": "#microsoft.graph.fileAttachment", id };
    const uploadUrl = `https://outlook.office.com/upload/${id}`;
    uploads.set(uploadUrl, { parent, file, offset: 0 });
    return Response.json({ uploadUrl }, { status: 201 });
  }
  const raw = key.match(/^(.*)\/attachments\/([^/]+)\/\$value$/);
  if (raw) {
    const file = remote.get(raw[1])!.attachments.find((file: GraphDraft) => file.id === decodeURIComponent(raw[2]));
    if (file.contentBytes) return new Response(Buffer.from(file.contentBytes, "base64"));
    let remaining = file.size;
    return new Response(new ReadableStream({ pull(controller) {
      if (!remaining) return controller.close();
      const length = Math.min(remaining, 64 * 1024);
      controller.enqueue(new Uint8Array(length)); remaining -= length;
    } }));
  }
  if (key.endsWith("/mailFolders/drafts/messages")) {
    const marker = new URL(String(url)).searchParams.get("$filter")?.match(/ep\/value eq '([^']+)'/)?.[1];
    return Response.json({ value: [...remote.values()].filter(d => d.singleValueExtendedProperties?.some((p: any) => p.id.endsWith("TechDeskWorkspaceDraft") && p.value === marker)).slice(0, 2) });
  }
  if (init?.method === "POST" && (key.endsWith("/messages") || /\/create(?:Reply|Forward)$/.test(key))) {
    const id = `graph-test-${++counter}`;
    const draft = { ...payload, id, isDraft: true, hasAttachments: false, "@odata.etag": `W/"${counter}"` };
    remote.set(`${key.replace(/\/[^/]+\/create(?:Reply|Forward)$/, "")}/${id}`, draft);
    return Response.json(draft, { status: 201 });
  }
  if (key.endsWith("/send") && init?.method === "POST") {
    const draft = remote.get(key.slice(0, -5));
    if (!draft) return Response.json({}, { status: 404 });
    // Canonical sends may prepare durable records, but none are admitted yet.
    for (const record of evidence.records) expect(findAttachRecordByMessageId(evidence.records, record.graphMessageId)).toBeUndefined();
    draft.isDraft = false;
    return new Response(null, { status: 202 });
  }
  const attachmentPath = key.match(/^(.*)\/attachments(?:\/([^/]+))?$/);
  if (attachmentPath) {
    const parent = remote.get(attachmentPath[1]);
    const files = parent?.attachments ?? [];
    if (init?.method === "POST" && parent) {
      const added = { ...payload, id: `attachment-${++counter}` };
      parent.attachments = [...files, added];
      return Response.json(added, { status: 201 });
    }
    return Response.json(attachmentPath[2] ? files.find((f: any) => f.id === decodeURIComponent(attachmentPath[2])) ?? {} : { value: files });
  }
  const draft = remote.get(key);
  if (!draft) return Response.json({ error: "Not found" }, { status: 404 });
  if (init?.method === "PATCH" || init?.method === "DELETE") {
    const match = (init.headers as Record<string, string>)?.["If-Match"];
    if (match && match !== draft["@odata.etag"]) return Response.json({}, { status: 412 });
    if (init.method === "DELETE") { remote.delete(key); return new Response(null, { status: 204 }); }
    Object.assign(draft, payload, { "@odata.etag": `W/"${++counter}"` });
  }
  return Response.json(draft);
});
const url = (path = "", mode = "support") => `/api/email-workspace${path}?mode=${mode}`;
const draftInput = (contextKey = randomUUID()) => ({
  contextKey, action: "reply", sourceMessageId: "original-test-message", subject: "RE: Help",
  to: ["customer@example.test"], cc: [], bcc: [], html: "<p>Private authored <b>draft</b></p>", text: "ignored", signatureId: null, attachmentRefs: [],
});
async function createDraft(content: Omit<ReturnType<typeof draftInput>, "sourceMessageId"> & { sourceMessageId?: string; caseId?: string } = draftInput(), mode = "support") {
  const response = await request(app).post(url("/drafts", mode)).set("x-test-agent", agentA).send(content);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body;
}
beforeAll(async () => { await ensureEmailWorkspaceSchema(); });
beforeEach(() => {
  fetchMock.mockClear(); evidence.records = []; evidence.bytes.mockClear(); uploads.clear();
  uploadFailure = false; editDuringUpload = undefined;
  vi.stubGlobal("fetch", fetchMock);
});
afterAll(async () => {
  for (const table of ["email_workspace_drafts", "email_workspace_signatures", "email_workspace_preferences"]) await pool.query(`DELETE FROM ${table} WHERE user_id IN ($1,$2)`, [agentA, agentB]);
  vi.unstubAllGlobals();
  await pool.end();
});

describe("email workspace ownership and durable Microsoft drafts", () => {
  it("requires a signed-in actor and a known mailbox mode", async () => {
    expect((await request(app).get(url())).status).toBe(401);
    expect((await request(app).get(url("", "unknown")).set("x-test-agent", agentA)).status).toBe(400);
  });
  it("starts empty and isolates signatures/defaults by agent and verified sender", async () => {
    const empty = await request(app).get(url()).set("x-test-agent", agentA);
    expect(empty.body.signatures).toEqual([]);
    expect(empty.body.preferences.defaultNewSignatureId).toBeNull();
    const signature = await request(app).post(url("/signatures")).set("x-test-agent", agentA).send({ name: "My support signature", html: "<p><b>Test agent</b></p>" });
    expect(signature.status).toBe(201);
    const id = signature.body.id;
    expect((await request(app).put(url("/preferences")).set("x-test-agent", agentA).send({ defaultNewSignatureId: id })).body.defaultNewSignatureId).toBe(id);
    expect((await request(app).get(url()).set("x-test-agent", agentB)).body.signatures).toEqual([]);
    expect((await request(app).get(url("", "personal")).set("x-test-agent", agentA)).body.signatures).toEqual([]);
    expect((await request(app).put(url("/preferences")).set("x-test-agent", agentB).send({ defaultNewSignatureId: id })).status).toBe(400);
    expect((await request(app).put(url(`/signatures/${id}`)).set("x-test-agent", agentB).send({ name: "Hijack", html: "<b>No</b>", revision: 1 })).status).toBe(409);
    const edited = await request(app).put(url(`/signatures/${id}`)).set("x-test-agent", agentA).send({ name: "Renamed", html: '<p>Edited<script>bad()</script></p>', revision: 1 });
    expect(edited.body).toMatchObject({ name: "Renamed", html: "<p>Edited</p>", revision: 2 });
    expect((await request(app).delete(`${url(`/signatures/${id}`)}&revision=1`).set("x-test-agent", agentA)).status).toBe(409);
    expect((await request(app).delete(`${url(`/signatures/${id}`)}&revision=2`).set("x-test-agent", agentA)).status).toBe(204);
    expect((await request(app).get(url()).set("x-test-agent", agentA)).body.preferences.defaultNewSignatureId).toBeNull();
  });
  it.each(["support", "personal"])("saves and resumes %s HTML in Microsoft, not in TechDesk draft metadata", async mode => {
    const saved = await createDraft(draftInput(), mode);
    expect(saved).toMatchObject({ revision: 2, html: "<p>Private authored <b>draft</b></p>", text: "Private authored draft" });
    const row = await pool.query("SELECT * FROM email_workspace_drafts WHERE id=$1", [saved.id]);
    expect(JSON.stringify(row.rows[0].metadata)).not.toContain("Private authored");
    expect(row.rows[0]).not.toHaveProperty("body");
    const resumed = await request(app).get(url(`/drafts/${saved.id}`, mode)).set("x-test-agent", agentA);
    expect(resumed.body).toMatchObject({ id: saved.id, html: saved.html, to: ["customer@example.test"] });
    expect(fetchMock.mock.calls.some(([path]) => String(path).includes(mode === "personal" ? "/me/messages" : "/users/support%40example.test/messages"))).toBe(true);
    expect((await request(app).get(url(`/drafts/${saved.id}`, mode)).set("x-test-agent", agentB)).status).toBe(404);
    expect((await request(app).get(url(`/drafts/${saved.id}`, mode === "personal" ? "support" : "personal")).set("x-test-agent", agentA)).status).toBe(404);
  });
  it("does not overwrite a saved draft with a stale revision or duplicate context", async () => {
    const input = draftInput(), saved = await createDraft(input);
    expect((await request(app).post(url("/drafts")).set("x-test-agent", agentA).send(input)).status).toBe(409);
    const newer = await request(app).put(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA).send({ ...input, html: "<p>Newer version</p>", revision: saved.revision });
    expect(newer.status).toBe(200);
    const stale = await request(app).put(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA).send({ ...input, html: "<p>Stale tab</p>", revision: saved.revision });
    expect(stale.status).toBe(409);
    expect((await request(app).get(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA)).body.html).toBe("<p>Newer version</p>");
  });
  it("detects an Outlook-side edit and exposes it only on explicit reload", async () => {
    const input = draftInput(), saved = await createDraft(input);
    const row = await pool.query("SELECT graph_id FROM email_workspace_drafts WHERE id=$1", [saved.id]);
    const source = remote.get(`users/support%40example.test/messages/${row.rows[0].graph_id}`)!;
    source.body = { contentType: "HTML", content: "<p>Outlook edit</p>" }; source["@odata.etag"] = 'W/"external"';
    expect((await request(app).put(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA).send({ ...input, revision: saved.revision })).status).toBe(409);
    const reload = await request(app).get(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA);
    expect(reload.body.html).toBe("<p>Outlook edit</p>");
    expect(reload.body.revision).toBeGreaterThan(saved.revision);
  });
  it("reports Microsoft failures rather than pretending a draft was saved", async () => {
    fetchMock.mockImplementationOnce(async () => Response.json({}, { status: 503 }));
    const failed = await request(app).post(url("/drafts")).set("x-test-agent", agentA).send(draftInput());
    expect(failed.status).toBe(503);
    expect(failed.body.error).toContain("Microsoft");
  });
  it("recovers a Microsoft create whose successful response was lost without creating a duplicate", async () => {
    const normal = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementationOnce(async (...args) => { await normal(...args); throw new Error("Response lost"); });
    const input = draftInput();
    const failed = await request(app).post(url("/drafts")).set("x-test-agent", agentA).send(input);
    expect(failed.status).toBe(503);
    const row = (await pool.query("SELECT id,status FROM email_workspace_drafts WHERE user_id=$1 AND context_key=$2", [agentA, input.contextKey])).rows[0];
    expect(row.status).toBe("save_unknown");
    const recovered = await request(app).get(url(`/drafts/${row.id}`)).set("x-test-agent", agentA);
    expect(recovered.status).toBe(200);
    expect(recovered.body).toMatchObject({ html: input.html, subject: input.subject, revision: 2 });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });
  it("allows an agent to discard a failed-save placeholder when Microsoft confirms no draft was created", async () => {
    const input = draftInput();
    fetchMock.mockImplementationOnce(async () => Response.json({}, { status: 503 }));
    expect((await request(app).post(url("/drafts")).set("x-test-agent", agentA).send(input)).status).toBe(503);
    const row = (await pool.query("SELECT id,revision FROM email_workspace_drafts WHERE user_id=$1 AND context_key=$2", [agentA, input.contextKey])).rows[0];
    expect((await request(app).delete(`${url(`/drafts/${row.id}`)}&revision=${row.revision}`).set("x-test-agent", agentA)).status).toBe(204);
    expect((await request(app).post(url("/drafts")).set("x-test-agent", agentA).send(input)).status).toBe(201);
  });
  it("never deletes another agent's support draft", async () => {
    const saved = await createDraft();
    const attempts = fetchMock.mock.calls.length;
    expect((await request(app).delete(`${url(`/drafts/${saved.id}`)}&revision=${saved.revision}`).set("x-test-agent", agentB)).status).toBe(404);
    expect(fetchMock.mock.calls).toHaveLength(attempts);
    expect((await request(app).delete(`${url(`/drafts/${saved.id}`)}&revision=${saved.revision}`).set("x-test-agent", agentA)).status).toBe(204);
    expect((await request(app).get(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA)).status).toBe(404);
  });
  it("claims a working draft once and removes it only after accepted delivery", async () => {
    const saved = await createDraft();
    const send = vi.fn(async () => ({ sent: true }));
    const scope = { userId: agentA, mode: "support" as const, mailboxEmail: "support@example.test" };
    const input = { workspaceDraftId: saved.id, workspaceDraftRevision: saved.revision, sourceMessageId: "original-test-message" };
    expect(await withWorkspaceDraftDelivery(input, scope, send)).toMatchObject({ sent: true, workspaceDraftCleanup: true });
    await expect(withWorkspaceDraftDelivery(input, scope, send)).rejects.toThrow(/not available/);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await pool.query("SELECT status FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0].status).toBe("sent");
  });
  it.each(["support", "personal"])("resumes and canonically sends Outlook files and inline images in %s without admitting an unsent draft", async mode => {
    const content = { ...draftInput(), caseId: "CASE-TEST" };
    const saved = await createDraft(content, mode);
    const owner = mode === "personal" ? "me" : "users/support%40example.test";
    const row = (await pool.query("SELECT graph_id FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0];
    const source = remote.get(`${owner}/messages/${row.graph_id}`)!;
    const file = { "@odata.type": "#microsoft.graph.fileAttachment", id: "outlook-file", name: "report.txt", contentType: "text/plain", size: 6, contentBytes: Buffer.from("report").toString("base64"), isInline: false };
    const image = { ...file, id: "inline-image", name: "image.png", contentType: "image/png", size: 3, contentBytes: Buffer.from("png").toString("base64"), isInline: true, contentId: "outlook-image" };
    source.attachments = [file, image];
    source.hasAttachments = true;
    source.body.content = '<p>Outlook edit<img src="cid:outlook-image" /></p>';
    source["@odata.etag"] = 'W/"outlook-files"';
    const attempts = fetchMock.mock.calls.length;
    expect((await request(app).get(url(`/drafts/${saved.id}`, mode)).set("x-test-agent", agentB)).status).toBe(404);
    expect(fetchMock.mock.calls).toHaveLength(attempts);
    const resumed = await request(app).get(url(`/drafts/${saved.id}`, mode)).set("x-test-agent", agentA);
    expect(resumed.status).toBe(200);
    expect(resumed.body.microsoftAttachments).toEqual([
      expect.objectContaining({ id: file.id, name: file.name, sizeBytes: 6 }),
      expect.objectContaining({ isInline: true, contentId: image.contentId }),
    ]);
    expect(JSON.stringify(resumed.body)).not.toContain("contentBytes");
    expect(resumed.body.html).toContain("cid:outlook-image");
    expect(evidence.records).toEqual([]);
    // A normal editor save patches only message fields; Microsoft retains files.
    const edited = await request(app).put(url(`/drafts/${saved.id}`, mode)).set("x-test-agent", agentA).send({
      ...resumed.body, html: `${resumed.body.html}<p>TechDesk edit</p>`,
    });
    expect(edited.status).toBe(200);
    expect(source.attachments).toEqual([file, image]);
    const mailboxEmail = mode === "personal" ? `${agentA}@example.test` : "support@example.test";
    const result = await withWorkspaceDraftDelivery({
      workspaceDraftId: saved.id, workspaceDraftRevision: edited.body.revision, sourceMessageId: content.sourceMessageId,
    }, { userId: agentA, mode: mode as "personal" | "support", mailboxEmail, caseId: content.caseId }, (files, beforeDispatch) =>
      sendWithSharedCaseHistory(content.caseId, {
        subject: content.subject, body: "Edited response", bodyHtml: edited.body.html, toEmail: content.to[0],
        senderEmail: mailboxEmail, mailboxAccess: { graphOwner: owner, accessToken: "test-token", mailboxEmail }, fileAttachments: files, beforeDispatch,
      }, agentA, new GraphEmailProvider()));
    expect(result.workspaceDraftCleanup).toBe(true);
    const sent = [...remote.values()].find(d => d.isDraft === false && d.body?.content?.includes("TechDesk edit"))!;
    expect(sent.attachments).toEqual([
      expect.objectContaining({ name: file.name, contentBytes: file.contentBytes }),
      expect.objectContaining({ name: image.name, contentBytes: image.contentBytes, isInline: true, contentId: image.contentId }),
    ]);
    // Observed sends stream even small working files; case archival uses the
    // accepted Microsoft destination rather than source working-draft bytes.
    expect(evidence.bytes).not.toHaveBeenCalled();
    expect(findAttachRecordByMessageId(evidence.records, row.graph_id)).toBeUndefined();
    expect(findAttachRecordByMessageId(evidence.records, result.id)?.snapshot).toMatchObject({ sharedDeliveryState: "accepted", hasAttachment: true });
    const metadata = (await pool.query("SELECT metadata FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0].metadata;
    expect(JSON.stringify(metadata)).not.toContain("contentBytes");
  });
  it("enumerates inline-only drafts even when Microsoft reports no attachments", async () => {
    const saved = await createDraft();
    const row = (await pool.query("SELECT graph_id FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0];
    const source = remote.get(`users/support%40example.test/messages/${row.graph_id}`)!;
    source.attachments = [{ "@odata.type": "#microsoft.graph.fileAttachment", id: "inline", name: "logo.png", contentType: "image/png", size: 3, isInline: true, contentId: "logo" }];
    source.hasAttachments = false;
    const resumed = await request(app).get(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA);
    expect(resumed.status).toBe(200);
    expect(resumed.body.microsoftAttachments).toHaveLength(1);
  });
  it.each(["support", "personal"])("serves safe inline images only to the saved %s draft's owner", async mode => {
    const saved = await createDraft(draftInput(), mode);
    const row = (await pool.query("SELECT graph_id FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0];
    const owner = mode === "personal" ? "me" : "users/support%40example.test";
    const source = remote.get(`${owner}/messages/${row.graph_id}`)!;
    const bytes = Buffer.from("89504e470d0a1a0a", "hex");
    source.attachments = [{
      "@odata.type": "#microsoft.graph.fileAttachment", id: "image/id", name: "image.png", contentType: "image/png",
      size: bytes.length, isInline: true, contentId: "original-image", contentBytes: bytes.toString("base64"),
    }];
    const path = `/drafts/${saved.id}/images/${encodeURIComponent("image/id")}`;
    const before = fetchMock.mock.calls.length;
    expect((await request(app).get(url(path, mode))).status).toBe(401);
    expect((await request(app).get(url(path, mode)).set("x-test-agent", agentB)).status).toBe(404);
    expect((await request(app).get(url(path, mode === "personal" ? "support" : "personal")).set("x-test-agent", agentA)).status).toBe(404);
    expect(fetchMock.mock.calls).toHaveLength(before);
    const preview = await request(app).get(`${url(path, mode)}&mailbox=attacker@example.test&graphOwner=users/attacker`).set("x-test-agent", agentA);
    expect(preview.status).toBe(200);
    expect(preview.headers).toMatchObject({
      "content-type": "image/png", "x-content-type-options": "nosniff", "cache-control": "no-store",
      "cross-origin-resource-policy": "same-origin", "content-disposition": "inline",
    });
    expect(preview.body).toEqual(bytes);
    expect((await request(app).get(url(`/drafts/${saved.id}/images/missing`, mode)).set("x-test-agent", agentA)).status).toBe(404);
    source.attachments[0].contentType = "image/svg+xml";
    expect((await request(app).get(url(path, mode)).set("x-test-agent", agentA)).status).toBe(415);
    source.attachments[0].contentType = "image/png";
    source["@odata.etag"] = 'W/"changed"';
    expect((await request(app).get(url(path, mode)).set("x-test-agent", agentA)).status).toBe(409);
  });
  it.each([
    { "@odata.type": "#microsoft.graph.itemAttachment", size: 3 },
    { "@odata.type": "#microsoft.graph.referenceAttachment", size: 3 },
    { "@odata.type": "#microsoft.graph.fileAttachment", size: WORKSPACE_ATTACHMENT_LIMIT + 1 },
  ])("keeps unsupported or oversized files in Outlook: %j", async invalid => {
    const saved = await createDraft();
    const row = (await pool.query("SELECT graph_id FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0];
    const key = `users/support%40example.test/messages/${row.graph_id}`;
    remote.get(key)!.attachments = [{ id: "unsafe", name: "attachment", ...invalid }];
    const resumed = await request(app).get(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA);
    expect(resumed.status).toBe(409);
    expect(resumed.body.error).toMatch(/Outlook/);
    const send = vi.fn();
    await expect(withWorkspaceDraftDelivery({ workspaceDraftId: saved.id, workspaceDraftRevision: saved.revision, sourceMessageId: "original-test-message" },
      { userId: agentA, mode: "support", mailboxEmail: "support@example.test" }, send)).rejects.toThrow(/Outlook/);
    expect(send).not.toHaveBeenCalled();
    expect(remote.has(key)).toBe(true);
    expect(evidence.records).toEqual([]);
    expect((await pool.query("SELECT status FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0].status).toBe("active");
  });
  it("rejects Outlook edits during file transfer before dispatch and permits explicit reload", async () => {
    const saved = await createDraft();
    const row = (await pool.query("SELECT graph_id FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0];
    const source = remote.get(`users/support%40example.test/messages/${row.graph_id}`)!;
    const normal = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementationOnce(async (...args) => normal(...args))
      .mockImplementationOnce(async (...args) => { const result = await normal(...args); source["@odata.etag"] = 'W/"concurrent"'; return result; });
    const send = vi.fn();
    await expect(withWorkspaceDraftDelivery({ workspaceDraftId: saved.id, workspaceDraftRevision: saved.revision, sourceMessageId: "original-test-message" },
      { userId: agentA, mode: "support", mailboxEmail: "support@example.test" }, send)).rejects.toThrow(/changed/);
    expect(send).not.toHaveBeenCalled();
    expect((await pool.query("SELECT status FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0].status).toBe("active");
    expect((await request(app).get(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA)).status).toBe(200);
  });
  it("rechecks Outlook after canonical preparation and never admits or sends a stale copy", async () => {
    const content = { ...draftInput(), caseId: "CASE-TEST" }, saved = await createDraft(content);
    const row = (await pool.query("SELECT graph_id FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0];
    const key = `users/support%40example.test/messages/${row.graph_id}`;
    const scope = { userId: agentA, mode: "support" as const, mailboxEmail: "support@example.test", caseId: content.caseId };
    await expect(withWorkspaceDraftDelivery({
      workspaceDraftId: saved.id, workspaceDraftRevision: saved.revision, sourceMessageId: content.sourceMessageId,
    }, scope, (files, beforeDispatch) =>
      sendWithSharedCaseHistory(content.caseId, {
        subject: content.subject, body: "Response", toEmail: content.to[0], senderEmail: scope.mailboxEmail, fileAttachments: files,
        beforeDispatch: async () => {
          remote.get(key)!["@odata.etag"] = 'W/"late-outlook-edit"';
          await beforeDispatch();
        },
      }, agentA, new GraphEmailProvider()))).rejects.toThrow(/changed/);
    expect(fetchMock.mock.calls.filter(([path]) => String(path).endsWith("/send"))).toHaveLength(0);
    expect(remote.has(key)).toBe(true);
    expect(evidence.records).toHaveLength(1);
    expect(findAttachRecordByMessageId(evidence.records, evidence.records[0].graphMessageId)).toBeUndefined();
    expect((await pool.query("SELECT status FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0].status).toBe("active");
  });
  it.each(["support", "personal"].flatMap(mode =>
    ["case", "inbox-new", "inbox-reply", "inbox-forward"].flatMap(target =>
      ["success", "upload-failure", "stale-edit", "cancelled"].map(outcome => ({ mode, target, outcome })))))
  ("transfers a large $mode $target draft safely on $outcome", async ({ mode, target, outcome }) => {
    const content = { ...draftInput(), action: target === "inbox-new" ? "new" : target === "inbox-forward" ? "forward" : "reply",
      sourceMessageId: target === "inbox-new" ? undefined : "original-test-message", ...(target === "case" ? { caseId: "CASE-TEST" } : {}) };
    const saved = await createDraft(content, mode);
    const row = (await pool.query("SELECT graph_id FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0];
    const owner = mode === "personal" ? "me" : "users/support%40example.test";
    const key = `${owner}/messages/${row.graph_id}`, source = remote.get(key)!;
    source.attachments = [{ "@odata.type": "#microsoft.graph.fileAttachment", id: "large-source", name: "large-inline.png",
      size: WORKSPACE_SIMPLE_LIMIT + 11, contentType: "image/png", isInline: true, contentId: "large-inline" }];
    const resumed = await request(app).get(url(`/drafts/${saved.id}`, mode)).set("x-test-agent", agentA);
    expect(resumed.status).toBe(200);
    expect(resumed.body.microsoftAttachments[0]).toMatchObject({ name: "large-inline.png", sizeBytes: WORKSPACE_SIMPLE_LIMIT + 11 });
    const revision = resumed.body.revision;
    if (outcome === "cancelled") {
      const normal = fetchMock.getMockImplementation()!;
      let cancelled = false;
      fetchMock.mockImplementation(async (address, init) => {
        const response = await normal(address, init);
        if (!cancelled && String(address).startsWith("https://outlook.office.com/upload/")) {
          cancelled = true;
          const progressUrl = `${url(`/drafts/${saved.id}/preparation`, mode)}&revision=${revision}`;
          const progress = await request(app).get(progressUrl).set("x-test-agent", agentA);
          expect(progress.body).toMatchObject({ phase: "transferring", fileIndex: 1, fileBytes: 0 });
          // Ownership, sender mode, and revision are checked on both endpoints.
          expect((await request(app).post(`${url(`/drafts/${saved.id}/preparation/cancel`, mode)}&revision=${revision}`)
            .set("x-test-agent", agentB)).status).toBe(409);
          const cancel = await request(app).post(`${url(`/drafts/${saved.id}/preparation/cancel`, mode)}&revision=${revision}`)
            .set("x-test-agent", agentA);
          expect(cancel.status).toBe(200);
          expect(cancel.body.cancelRequested).toBe(true);
        }
        return response;
      });
    }
    uploadFailure = outcome === "upload-failure";
    if (outcome === "stale-edit") editDuringUpload = source;
    const input = { workspaceDraftId: saved.id, workspaceDraftRevision: revision, sourceMessageId: content.sourceMessageId,
      subject: content.subject, body: "Approved response", toEmail: content.to[0] };
    let failed = false;
    if (target === "case") {
      try {
        await withWorkspaceDraftDelivery(input, { userId: agentA, mode: mode as "support" | "personal",
          mailboxEmail: mode === "personal" ? `${agentA}@example.test` : "support@example.test", caseId: "CASE-TEST" },
        (files, beforeDispatch) => sendWithSharedCaseHistory("CASE-TEST", { ...input, fileAttachments: files, beforeDispatch,
          senderEmail: mode === "personal" ? `${agentA}@example.test` : "support@example.test",
          mailboxAccess: { graphOwner: owner, accessToken: "test-token", mailboxEmail: mode === "personal" ? `${agentA}@example.test` : "support@example.test" },
        }, agentA, new GraphEmailProvider()));
      } catch { failed = true; }
    } else {
      const response = await request(app).post(`/api/mailbox/send?mode=${mode}`).set("x-test-agent", agentA)
        .send({ ...input, ...(target === "inbox-reply" ? { replyToMessageId: content.sourceMessageId } : {}) });
      failed = response.status !== 200;
    }
    expect(failed).toBe(outcome !== "success");
    const sends = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/send"));
    expect(sends).toHaveLength(outcome === "success" ? 1 : 0);
    expect(remote.has(key)).toBe(outcome !== "success");
    const progress = await readPreparation({ userId: agentA, mode: mode as "support" | "personal",
      mailboxEmail: mode === "personal" ? `${agentA}@example.test` : "support@example.test" }, saved.id, revision);
    expect(progress?.phase).toBe(outcome === "success" ? "accepted" : outcome === "cancelled" ? "cancelled" : "failed");
    if (outcome === "success") expect(progress).toMatchObject({
      fileIndex: 1, fileCount: 1, fileBytes: WORKSPACE_SIMPLE_LIMIT + 11, transferredBytes: WORKSPACE_SIMPLE_LIMIT + 11,
    });
    const state = (await pool.query("SELECT status,metadata FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0];
    expect(state.status).toBe(outcome === "success" ? "sent" : "active");
    expect(JSON.stringify(state.metadata)).not.toContain("contentBytes");
    expect(evidence.bytes).not.toHaveBeenCalled();
    if (target === "case") {
      const admitted = evidence.records.flatMap(record => findAttachRecordByMessageId(evidence.records, record.graphMessageId) ? [record] : []);
      expect(admitted).toHaveLength(outcome === "success" ? 1 : 0);
      if (outcome === "success") {
        expect(admitted[0].snapshot?.attachments?.[0]).toMatchObject({ id: expect.stringMatching(/^uploaded-/), name: "large-inline.png" });
        expect(JSON.stringify(admitted)).not.toContain("contentBytes");
      }
    } else expect(evidence.records).toHaveLength(0);
    if (mode === "personal") expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith("https://graph.microsoft.com"))
      .every(([url]) => String(url).includes("/me/"))).toBe(true);
  });
  it("does not retry a draft whose delivery is uncertain", async () => {
    const saved = await createDraft();
    const send = vi.fn(async () => { throw new Error("Connection dropped after dispatch"); });
    const scope = { userId: agentA, mode: "support" as const, mailboxEmail: "support@example.test" };
    const input = { workspaceDraftId: saved.id, workspaceDraftRevision: saved.revision, sourceMessageId: "original-test-message" };
    await expect(withWorkspaceDraftDelivery(input, scope, send)).rejects.toThrow(/Connection dropped/);
    await expect(withWorkspaceDraftDelivery(input, scope, send)).rejects.toThrow(/uncertain/);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await pool.query("SELECT status FROM email_workspace_drafts WHERE id=$1", [saved.id])).rows[0].status).toBe("send_unknown");
    expect((await readPreparation(scope, saved.id, saved.revision))?.phase).toBe("unknown");
  });
  it("reports acceptance only after Microsoft responds and refuses cancellation after dispatch begins", async () => {
    const saved = await createDraft();
    const scope = { userId: agentA, mode: "support" as const, mailboxEmail: "support@example.test" };
    const input = { workspaceDraftId: saved.id, workspaceDraftRevision: saved.revision, sourceMessageId: "original-test-message" };
    expect(await readPreparation(scope, saved.id, saved.revision)).toBeNull();
    expect((await request(app).get(`${url(`/drafts/${saved.id}/preparation`)}&revision=${saved.revision}`)
      .set("x-test-agent", agentB)).status).toBe(404);
    expect((await request(app).get(`${url(`/drafts/${saved.id}/preparation`)}&revision=${saved.revision + 1}`)
      .set("x-test-agent", agentA)).status).toBe(404);
    const normal = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (address, init) => {
      if (String(address).endsWith("/send")) {
        expect((await readPreparation(scope, saved.id, saved.revision))?.phase).toBe("dispatching");
        await expect(cancelPreparation(scope, saved.id, saved.revision)).rejects.toThrow(/Dispatch may have started/);
        expect(evidence.records.every(r => !findAttachRecordByMessageId(evidence.records, r.graphMessageId))).toBe(true);
      }
      return normal(address, init);
    });
    await withWorkspaceDraftDelivery(input, scope, (files, beforeDispatch) =>
      new GraphEmailProvider().sendMessage("CASE-TEST", {
        subject: "Response", body: "Response", toEmail: "customer@example.test",
        senderEmail: scope.mailboxEmail, fileAttachments: files, beforeDispatch,
      }));
    expect((await readPreparation(scope, saved.id, saved.revision))?.phase).toBe("accepted");
  });
  it("cancels atomically during the last version check, before dispatch, and keeps the saved draft editable", async () => {
    const saved = await createDraft();
    const scope = { userId: agentA, mode: "support" as const, mailboxEmail: "support@example.test" };
    const input = { workspaceDraftId: saved.id, workspaceDraftRevision: saved.revision, sourceMessageId: "original-test-message" };
    const normal = fetchMock.getMockImplementation()!;
    let cancelOnRead = false;
    fetchMock.mockImplementation(async (address, init) => {
      const response = await normal(address, init);
      if (cancelOnRead && !init?.method && String(address).includes("/messages/")) {
        cancelOnRead = false;
        await cancelPreparation(scope, saved.id, saved.revision);
      }
      return response;
    });
    const dispatch = vi.fn();
    await expect(withWorkspaceDraftDelivery(input, scope, async (_files, beforeDispatch) => {
      cancelOnRead = true;
      await beforeDispatch();
      dispatch();
      return {};
    })).rejects.toThrow(/Preparation cancelled/);
    expect(dispatch).not.toHaveBeenCalled();
    expect((await readPreparation(scope, saved.id, saved.revision))?.phase).toBe("cancelled");
    expect((await request(app).get(url(`/drafts/${saved.id}`)).set("x-test-agent", agentA)).status).toBe(200);
    expect(evidence.records).toHaveLength(0);
  });
  it("does not accept cancellation against progress left over from an older saved revision", async () => {
    const saved = await createDraft();
    const scope = { userId: agentA, mode: "support" as const, mailboxEmail: "support@example.test" };
    await pool.query("UPDATE email_workspace_drafts SET status='sending',preparation=$2::jsonb WHERE id=$1",
      [saved.id, JSON.stringify({ revision: saved.revision - 1, phase: "transferring", cancelRequested: false })]);
    expect(await readPreparation(scope, saved.id, saved.revision)).toBeNull();
    await expect(cancelPreparation(scope, saved.id, saved.revision)).rejects.toThrow(/Cancellation is unavailable/);
  });
  it.each(["support", "personal"])("updates only Microsoft read state for %s", async mode => {
    const owner = mode === "personal" ? "me" : "users/support%40example.test";
    remote.set(`${owner}/messages/read-test`, { id: "read-test", isDraft: false, isRead: false });
    const response = await request(app).post(url("/messages/read-test/read", mode)).set("x-test-agent", agentA).send({ isRead: true });
    expect(response.body).toEqual({ isRead: true });
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))).toEqual({ isRead: true });
    expect((await request(app).post(url("/messages/read-test/read", mode)).set("x-test-agent", agentA).send({ isRead: false })).body).toEqual({ isRead: false });
  });
});
