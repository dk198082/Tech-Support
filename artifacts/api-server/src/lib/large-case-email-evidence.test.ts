import express from "express";
import request from "supertest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AttachRecord } from "./email-attach-store.js";

const h = vi.hoisted(() => ({
  records: [] as AttachRecord[],
  files: new Map<string, Record<string, any>>(),
  objects: new Map<string, Buffer>(),
  archiveUnavailable: false,
}));
vi.mock("./logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./graph-client.js", () => ({
  GRAPH_BASE: "https://graph.microsoft.com/v1.0", getGraphToken: async () => "app-token",
  readGraphCredentials: () => ({ ok: false, missing: [] }),
}));
vi.mock("./support-mailbox.js", () => ({
  getSupportMailboxEmail: () => "support@example.test", LEGACY_SUPPORT_MAILBOX: "legacy@example.test",
}));
vi.mock("./signature-images.js", () => ({ prepareSignatureImages: async (_scope: unknown, html: string) => ({ html, attachments: [] }) }));
vi.mock("./case-store.js", () => ({ getCase: async () => ({ id: "CASE-TEST" }), recordCaseActivity: vi.fn(), assignOwnerAfterCustomerReply: vi.fn() }));
vi.mock("./email-attach-store.js", async original => ({
  ...await original<typeof import("./email-attach-store.js")>(),
  getAttachRecords: async () => h.records,
  upsertAttachment: async (record: AttachRecord) => {
    const saved = structuredClone(record), index = h.records.findIndex(row => row.graphMessageId === record.graphMessageId);
    if (index < 0) h.records.push(saved); else h.records[index] = saved;
    return saved;
  },
}));
vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: () => ({ query: async (sql: string, values: any[] = []) => {
    if (sql.includes("SELECT e.case_id")) return { rows: h.records.map(record => ({
      case_id: record.caseId, graph_message_id: record.graphMessageId, mailbox_email: record.mailboxEmail, message_snapshot: record.snapshot,
    })) };
    const key = `${values[0]}/${values[1]}/${values[2]}`;
    if (sql.startsWith("INSERT")) {
      const row = h.files.get(key) ?? { case_id: values[0], graph_message_id: values[1], attachment_id: values[2],
        name: values[3], size_bytes: values[4], content_type: values[5], status: "recoverable", recovery_attempts: 0 };
      h.files.set(key, row);
      return { rows: [{ ...row }] };
    }
    if (sql.startsWith("UPDATE")) {
      const row = h.files.get(key)!;
      if (sql.includes("SET object_path")) Object.assign(row, { object_path: values[3], size_bytes: values[4], status: "available", recovery_attempts: 0, last_recovery_error: null });
      else if (row.status !== "available") Object.assign(row, { status: "recoverable", last_recovery_error: values[4] });
      return { rows: [{ ...row }] };
    }
    return { rows: [...h.files.values()].filter(row => row.case_id === values[0] &&
      (values.length === 1 || values[1].includes(row.graph_message_id) && values[2] === row.attachment_id)).map(row => ({ ...row })) };
  } }),
}));
vi.mock("./case-file-storage.js", () => ({
  createCaseEmailAttachmentObjectPath: () => "/objects/test-large-email",
  storeCaseFile: vi.fn(),
  storeCaseFileStream: async (path: string, stream: ReadableStream<Uint8Array>, size: number) => {
    const bytes = Buffer.from(await new Response(stream).arrayBuffer());
    expect(bytes.length).toBe(size);
    h.objects.set(path, bytes);
  },
  fetchCaseFile: async (path: string) => new Response(h.objects.get(path)),
}));

import { GraphEmailProvider } from "./email-store.js";
import { sendWithSharedCaseHistory } from "./case-email-history.js";
import { transferWorkspaceAttachments, WORKSPACE_SIMPLE_LIMIT } from "./email-workspace-attachments.js";
import { getEmailAttachmentRecord, runEmailAttachmentBackfill } from "./case-email-attachment-store.js";
import { findAttachRecordByMessageId } from "./email-attach-store.js";
import emailRouter from "../routes/email.js";
import { logger } from "./logger.js";

const size = WORKSPACE_SIMPLE_LIMIT + 11;
function rawFile() {
  let remaining = size;
  return new Response(new ReadableStream<Uint8Array>({ pull(controller) {
    if (!remaining) return controller.close();
    const length = Math.min(64 * 1024, remaining);
    controller.enqueue(new Uint8Array(length).fill(7)); remaining -= length;
  } }));
}
beforeEach(() => { h.records = []; h.files.clear(); h.objects.clear(); h.archiveUnavailable = false; });
afterEach(() => vi.unstubAllGlobals());

it.each(["support", "personal"] as const)("opens an admitted large %s file after sending and scheduled backfill", async mode => {
  let offset = 0, accepted = false;
  const owner = mode === "personal" ? "me" : "users/support%40example.test";
  const token = mode === "personal" ? "delegated-token" : "app-token";
  const graph = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.includes("/source-draft/attachments?")) return Response.json({ value: [{
      "@odata.type": "#microsoft.graph.fileAttachment", id: "source-file", name: "large.pdf", size, contentType: "application/pdf",
    }] });
    if (url.endsWith("/source-draft/attachments/source-file/$value")) return rawFile();
    if (url.endsWith(`/${owner}/messages`)) return Response.json({ id: "sent-graph-message" });
    if (url.endsWith("/createUploadSession")) return Response.json({ uploadUrl: "https://outlook.office.com/upload" });
    if (url === "https://outlook.office.com/upload") {
      offset += (init?.body as Buffer).length;
      return offset === size ? new Response(null, { status: 201, headers: { Location:
        "https://outlook.office.com/api/v2.0/Users('owner')/Messages('sent-graph-message')/Attachments('destination-file')" } })
        : Response.json({ nextExpectedRanges: [String(offset)] });
    }
    if (url.endsWith("/send")) {
      expect(h.objects.size).toBe(0);
      expect(findAttachRecordByMessageId(h.records, h.records[0].graphMessageId)).toBeUndefined();
      accepted = true;
      return new Response(null, { status: 202 });
    }
    if (url.includes("/sent-graph-message?$select=")) return Response.json({ id: "sent-graph-message" });
    expect(accepted).toBe(true);
    expect(url).toBe(`https://graph.microsoft.com/v1.0/${owner}/messages/sent-graph-message/attachments/destination-file/$value`);
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${token}`);
    return h.archiveUnavailable ? new Response(null, { status: 503 }) : rawFile();
  });
  vi.stubGlobal("fetch", graph);
  const mailboxEmail = mode === "personal" ? "agent@example.test" : "support@example.test";
  const files = await transferWorkspaceAttachments({ userId: "agent", mode, mailboxEmail, graphOwner: owner, token }, "source-draft");
  h.archiveUnavailable = mode === "support"; // Force the scheduled recovery path.
  const sent = await sendWithSharedCaseHistory("CASE-TEST", {
    subject: "Recovered files", body: "Approved", toEmail: "customer@example.test", senderEmail: mailboxEmail, fileAttachments: files,
    mailboxAccess: { accessToken: token, graphOwner: owner, mailboxEmail },
  }, "agent", new GraphEmailProvider());
  expect(sent.caseHistorySaved).toBe(mode !== "support");
  expect(graph.mock.calls.filter(([url]) => url.endsWith("/send"))).toHaveLength(1);
  const id = h.records[0].graphMessageId;
  expect(id).toMatch(/^case-mail-/);
  expect(findAttachRecordByMessageId(h.records, id)).toBeDefined();
  h.archiveUnavailable = false;
  await runEmailAttachmentBackfill();
  // Repeat recovery: idempotence must avoid both reuploads and false 404s.
  const requests = graph.mock.calls.length;
  await runEmailAttachmentBackfill();
  expect(graph.mock.calls.length).toBe(requests);
  const stored = await getEmailAttachmentRecord("CASE-TEST", [id], "destination-file");
  expect(stored).toMatchObject({ availability: "available", sizeBytes: size });
  expect(graph.mock.calls.some(([url]) => url.includes(`/messages/${id}/`))).toBe(false);
  if (mode === "personal") expect(graph.mock.calls.filter(([url]) => url.startsWith("https://graph.microsoft.com")).every(([url]) => url.includes("/me/"))).toBe(true);
  // A different case-authorized agent can open durable evidence without any
  // further mailbox access, even after Microsoft deletes the sent copy.
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Microsoft sent copy was deleted"); }));
  const app = express();
  app.use((req, _res, next) => { req.log = logger; next(); });
  app.use("/api", emailRouter);
  const response = await request(app).get(`/api/email/CASE-TEST/messages/${id}/attachments/destination-file/view`);
  expect(response.status).toBe(200);
  expect(response.headers["x-content-type-options"]).toBe("nosniff");
  expect(Buffer.from(response.body).equals(Buffer.alloc(size, 7))).toBe(true);
  expect(JSON.stringify(h.records)).not.toContain("contentBytes");
});

it("never archives a pending working send during scheduled recovery", async () => {
  h.records.push({ caseId: "CASE-TEST", graphMessageId: "case-mail-pending", mailboxEmail: "support@example.test",
    snapshot: { sharedDeliveryState: "pending", sourceGraphMessageId: "unsent-microsoft-draft", attachments: [{ id: "file", name: "private.pdf", sizeBytes: size }] } } as unknown as AttachRecord);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await runEmailAttachmentBackfill();
  expect(fetch).not.toHaveBeenCalled();
  expect(h.objects.size).toBe(0);
});
