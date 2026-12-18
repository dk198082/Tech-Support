import { Readable } from "node:stream";
import { Router, type IRouter } from "express";
import {
  CompleteCaseAttachmentUploadBody,
  ListKbArticlesResponse,
  RequestCaseAttachmentUploadBody,
  SaveKbArticleBody,
  SaveKbArticleResponse,
  SearchKbArticlesResponse,
  GetKbArticleParams,
  GetKbArticleResponse,
  type AuthUser,
} from "@workspace/api-zod";
import { getKbProvider } from "../lib/kb-store";
import { canRenderAttachmentInline } from "../lib/attachment-content.js";
import { getCaseFileAttachment } from "../lib/case-file-attachment-store.js";
import {
  createCaseFileUploadUrl,
  createKbAttachmentObjectPath,
  fetchCaseFile,
  verifyCaseFileUpload,
} from "../lib/case-file-storage.js";
import {
  completeFileAttachmentPointer,
  createFileAttachmentPointer,
  getFileAttachmentPointer,
  listFileAttachmentPointers,
  type FileAttachmentPointer,
} from "../lib/file-attachment-store.js";

/**
 * Knowledge Base endpoints.
 *
 * Routes are backed by a KbProvider (Azure PostgreSQL + optional SharePoint
 * Documents library search, Graph SharePoint, or mock).
 * /kb/search is registered before /kb/:id so Express resolves it first.
 */
const router: IRouter = Router();
const MAX_KB_ATTACHMENT_BYTES = 25 * 1024 * 1024;

function parsePromoteCaseAttachmentBody(body: unknown): { caseId: string; attachmentId: string } | null {
  if (!body || typeof body !== "object") return null;
  const candidate = body as { caseId?: unknown; attachmentId?: unknown };
  if (typeof candidate.caseId !== "string" || !candidate.caseId.trim()) return null;
  if (typeof candidate.attachmentId !== "string" || !candidate.attachmentId.trim()) return null;
  return { caseId: candidate.caseId.trim(), attachmentId: candidate.attachmentId.trim() };
}

function publicKbAttachment(pointer: FileAttachmentPointer) {
  return {
    id: pointer.id,
    articleId: pointer.entityId,
    name: pointer.originalFilename,
    sizeBytes: pointer.sizeBytes,
    contentType: pointer.contentType,
    ...(pointer.sha256 ? { sha256: pointer.sha256 } : {}),
    uploadedBy: pointer.uploadedBy,
    uploadedAt: pointer.uploadedAt,
  };
}

function actorLabel(user: AuthUser | undefined): string {
  return [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim()
    || user?.email
    || "Agent";
}

router.get("/kb", async (_req, res) => {
  try {
    const articles = await getKbProvider().listArticles();
    res.json(ListKbArticlesResponse.parse(articles));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "KB unavailable" });
  }
});

// /kb/search MUST be registered before /kb/:id to avoid Express matching
// "search" as an :id param.
router.get("/kb/search", async (req, res) => {
  const q = typeof req.query["q"] === "string" ? req.query["q"].trim() : "";
  if (!q) {
    res.status(400).json({ error: "Query parameter 'q' is required." });
    return;
  }
  try {
    const results = await getKbProvider().searchArticles(q);
    res.json(SearchKbArticlesResponse.parse(results));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "KB unavailable" });
  }
});

router.get("/kb/:id/file", async (req, res) => {
  const parsed = GetKbArticleParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid document ID." });
    return;
  }
  try {
    const provider = getKbProvider();
    const file = provider.getDocumentFile ? await provider.getDocumentFile(parsed.data.id) : null;
    if (!file) {
      res.status(404).json({ error: `Knowledge Base document '${parsed.data.id}' not found.` });
      return;
    }
    const safeName = file.name.replace(/[^\w.\- ()]/g, "_");
    const disposition = file.contentType === "application/pdf" ? "inline" : "attachment";
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Length", String(file.content.byteLength));
    res.setHeader("Content-Disposition", `${disposition}; filename="${safeName}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(file.content);
  } catch (err) {
    req.log.warn({ err, documentId: parsed.data.id }, "Failed to open Knowledge Base document");
    res.status(503).json({ error: "Could not open Knowledge Base document" });
  }
});

router.get("/kb/:id/attachments", async (req, res) => {
  const articleId = req.params.id;
  try {
    const article = await getKbProvider().getArticle(articleId);
    if (!article) return void res.status(404).json({ error: `KB article '${articleId}' not found.` });
    const pointers = await listFileAttachmentPointers("kb_article", articleId);
    res.json(pointers.map(publicKbAttachment));
  } catch (err) {
    req.log.warn({ err, articleId }, "Failed to list KB article attachments");
    res.status(503).json({ error: "KB attachments are unavailable" });
  }
});

router.post("/kb/:id/attachments/request-upload", async (req, res) => {
  const articleId = req.params.id;
  const parsed = RequestCaseAttachmentUploadBody.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid file metadata" });
  if (parsed.data.size > MAX_KB_ATTACHMENT_BYTES) {
    return void res.status(413).json({ error: "Files must be 25 MB or smaller" });
  }
  try {
    const article = await getKbProvider().getArticle(articleId);
    if (!article) return void res.status(404).json({ error: `KB article '${articleId}' not found.` });
    const storageKey = createKbAttachmentObjectPath();
    const pointer = await createFileAttachmentPointer({
      entityType: "kb_article",
      entityId: articleId,
      storageKey,
      originalFilename: parsed.data.name,
      contentType: parsed.data.contentType || "application/octet-stream",
      sizeBytes: parsed.data.size,
      uploadedBy: actorLabel(req.user as AuthUser | undefined),
      status: "pending",
    });
    const uploadURL = await createCaseFileUploadUrl(storageKey);
    res.json({ attachmentId: pointer.id, uploadURL });
  } catch (err) {
    req.log.warn({ err, articleId }, "Failed to start KB article attachment upload");
    res.status(503).json({ error: "Could not start file upload" });
  }
});

router.post("/kb/:id/attachments/complete", async (req, res) => {
  const articleId = req.params.id;
  const parsed = CompleteCaseAttachmentUploadBody.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "attachmentId is required" });
  try {
    const pending = await getFileAttachmentPointer("kb_article", articleId, parsed.data.attachmentId, true);
    if (!pending) return void res.status(404).json({ error: "Pending attachment not found" });
    const verified = await verifyCaseFileUpload(pending.storageKey, pending.sizeBytes);
    const completed = await completeFileAttachmentPointer("kb_article", articleId, pending.id, verified?.sha256);
    if (!completed) return void res.status(409).json({ error: "Attachment was already completed" });
    res.json(publicKbAttachment(completed));
  } catch (err) {
    req.log.warn({ err, articleId }, "Failed to complete KB article attachment upload");
    res.status(503).json({ error: err instanceof Error ? err.message : "Could not save KB attachment" });
  }
});

router.post("/kb/:id/attachments/promote", async (req, res) => {
  const articleId = req.params.id;
  const parsed = parsePromoteCaseAttachmentBody(req.body);
  if (!parsed) return void res.status(400).json({ error: "caseId and attachmentId are required" });
  try {
    const article = await getKbProvider().getArticle(articleId);
    if (!article) return void res.status(404).json({ error: `KB article '${articleId}' not found.` });

    const caseAttachment = await getCaseFileAttachment(parsed.caseId, parsed.attachmentId);
    if (!caseAttachment) {
      return void res.status(404).json({ error: "Case attachment not found" });
    }

    // Zero-copy promotion: share the existing flat storage key without duplicating the blob.
    const promoted = await createFileAttachmentPointer({
      entityType: "kb_article",
      entityId: articleId,
      storageKey: caseAttachment.objectPath,
      originalFilename: caseAttachment.name,
      contentType: caseAttachment.contentType,
      sizeBytes: caseAttachment.sizeBytes,
      ...(caseAttachment.sha256 ? { sha256: caseAttachment.sha256 } : {}),
      uploadedBy: actorLabel(req.user as AuthUser | undefined),
      status: "ready",
    });
    res.status(201).json(publicKbAttachment(promoted));
  } catch (err) {
    req.log.warn({ err, articleId }, "Failed to promote case attachment to KB article");
    res.status(503).json({ error: "Could not promote case attachment to Knowledge Base" });
  }
});

router.get("/kb/:id/attachments/:attachmentId/view", async (req, res) => {
  const { id: articleId, attachmentId } = req.params;
  try {
    const pointer = await getFileAttachmentPointer("kb_article", articleId, attachmentId);
    if (!pointer) return void res.status(404).json({ error: "Attachment not found" });
    const stored = await fetchCaseFile(pointer.storageKey);
    if (!stored.ok || !stored.body) return void res.status(503).json({ error: "Stored attachment is unavailable" });

    const safeName = pointer.originalFilename.replace(/[\r\n"]/g, "_");
    const contentType = pointer.contentType || "application/octet-stream";
    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `${canRenderAttachmentInline(contentType) ? "inline" : "attachment"}; filename="${safeName}"`,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    const contentLength = stored.headers.get("content-length");
    if (contentLength) res.setHeader("Content-Length", contentLength);
    Readable.fromWeb(stored.body as ReadableStream<Uint8Array>).pipe(res);
  } catch (err) {
    req.log.warn({ err, articleId, attachmentId }, "Failed to serve KB article attachment");
    res.status(503).json({ error: "Could not open KB attachment" });
  }
});

router.get("/kb/:id", async (req, res) => {
  const parsed = GetKbArticleParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid article ID." });
    return;
  }
  try {
    const article = await getKbProvider().getArticle(parsed.data.id);
    if (!article) {
      res.status(404).json({ error: `KB article '${parsed.data.id}' not found.` });
      return;
    }
    res.json(GetKbArticleResponse.parse(article));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "KB unavailable" });
  }
});

router.post("/kb", async (req, res) => {
  const parsed = SaveKbArticleBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid KB article: caseId, caseTitle, rootCause, category, and summary are required." });
    return;
  }
  try {
    const createdBy = actorLabel(req.user as AuthUser | undefined);
    const saved = await getKbProvider().saveArticle(parsed.data, createdBy);
    req.log.info({ id: saved.id, caseId: saved.caseId }, "KB article saved");
    res.json(SaveKbArticleResponse.parse(saved));
  } catch (err) {
    req.log.warn({ err }, "KB article save failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "KB unavailable" });
  }
});

export default router;
