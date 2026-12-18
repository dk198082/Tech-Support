import { Readable } from "node:stream";
import { Router, type IRouter } from "express";
import {
  CompleteCaseAttachmentUploadBody,
  RequestCaseAttachmentUploadBody,
  type AuthUser,
} from "@workspace/api-zod";
import { getCase } from "../lib/case-store.js";
import {
  completeCaseFileAttachment,
  createPendingCaseFileAttachment,
  getCaseFileAttachment,
  listCaseFileAttachments,
  type CaseFileAttachmentRecord,
} from "../lib/case-file-attachment-store.js";
import {
  createCaseFileObjectPath,
  createCaseFileUploadUrl,
  fetchCaseFile,
  verifyCaseFileUpload,
} from "../lib/case-file-storage.js";
import { canRenderAttachmentInline } from "../lib/attachment-content.js";

const router: IRouter = Router();
const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;

function publicRecord(record: CaseFileAttachmentRecord) {
  return {
    id: record.id,
    caseId: record.caseId,
    name: record.name,
    sizeBytes: record.sizeBytes,
    contentType: record.contentType,
    uploadedBy: record.uploadedBy,
    uploadedAt: record.uploadedAt,
  };
}

async function caseExists(caseId: string): Promise<boolean> {
  return Boolean(await getCase(caseId));
}

router.get("/cases/:caseId/attachments", async (req, res) => {
  const caseId = req.params.caseId;
  try {
    if (!await caseExists(caseId)) return void res.status(404).json({ error: "Case not found" });
    res.json((await listCaseFileAttachments(caseId)).map(publicRecord));
  } catch (error) {
    req.log.error({ err: error, caseId }, "Failed to list case file attachments");
    res.status(503).json({ error: "Case attachments are unavailable" });
  }
});

router.post("/cases/:caseId/attachments/request-upload", async (req, res) => {
  const caseId = req.params.caseId;
  const parsed = RequestCaseAttachmentUploadBody.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid file metadata" });
  if (parsed.data.size > MAX_FILE_SIZE_BYTES) {
    return void res.status(413).json({ error: "Files must be 25 MB or smaller" });
  }

  try {
    if (!await caseExists(caseId)) return void res.status(404).json({ error: "Case not found" });
    const user = req.user as AuthUser | undefined;
    const uploadedBy = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim()
      || user?.email
      || "Agent";
    const objectPath = createCaseFileObjectPath();
    const record = await createPendingCaseFileAttachment({
      caseId,
      objectPath,
      name: parsed.data.name,
      sizeBytes: parsed.data.size,
      contentType: parsed.data.contentType || "application/octet-stream",
      uploadedBy,
      uploadedAt: new Date().toISOString(),
    });
    const uploadURL = await createCaseFileUploadUrl(objectPath);
    res.json({ attachmentId: record.id, uploadURL });
  } catch (error) {
    req.log.error({ err: error, caseId }, "Failed to create case attachment upload");
    res.status(503).json({ error: "Could not start file upload" });
  }
});

router.post("/cases/:caseId/attachments/complete", async (req, res) => {
  const caseId = req.params.caseId;
  const parsed = CompleteCaseAttachmentUploadBody.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "attachmentId is required" });

  try {
    const pending = await getCaseFileAttachment(caseId, parsed.data.attachmentId, true);
    if (!pending) return void res.status(404).json({ error: "Pending attachment not found" });
    const verified = await verifyCaseFileUpload(pending.objectPath, pending.sizeBytes);
    const complete = await completeCaseFileAttachment(caseId, pending.id, verified?.sha256);
    if (!complete) return void res.status(409).json({ error: "Attachment was already completed" });
    req.log.info({ caseId, attachmentId: complete.id }, "Case file attachment saved");
    res.json(publicRecord(complete));
  } catch (error) {
    req.log.error({ err: error, caseId }, "Failed to complete case attachment upload");
    res.status(503).json({ error: error instanceof Error ? error.message : "Could not save file attachment" });
  }
});

router.get("/cases/:caseId/attachments/:attachmentId/view", async (req, res) => {
  const { caseId, attachmentId } = req.params;
  try {
    const attachment = await getCaseFileAttachment(caseId, attachmentId);
    if (!attachment) return void res.status(404).json({ error: "Attachment not found" });
    const stored = await fetchCaseFile(attachment.objectPath);
    if (!stored.ok || !stored.body) return void res.status(503).json({ error: "Stored attachment is unavailable" });

    const safeName = attachment.name.replace(/[\r\n"]/g, "_");
    const contentType = attachment.contentType || "application/octet-stream";
    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `${canRenderAttachmentInline(contentType) ? "inline" : "attachment"}; filename="${safeName}"`,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    const contentLength = stored.headers.get("content-length");
    if (contentLength) res.setHeader("Content-Length", contentLength);
    Readable.fromWeb(stored.body as ReadableStream<Uint8Array>).pipe(res);
  } catch (error) {
    req.log.error({ err: error, caseId, attachmentId }, "Failed to serve case attachment");
    res.status(503).json({ error: "Could not open case attachment" });
  }
});

export default router;