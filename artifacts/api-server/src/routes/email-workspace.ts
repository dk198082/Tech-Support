import { Router, type Request, type Response } from "express";
import { EmailWorkspaceError, validateDraft, validatePreferences } from "../lib/email-workspace-model.js";
import { getWorkspace, savePreferences, saveSignature, removeSignature } from "../lib/email-workspace-store.js";
import { logger } from "../lib/logger.js";
import { requestSignatureImage, completeSignatureImage, readSignatureImage } from "../lib/signature-images.js";
import { emailWorkspaceAuthority, readWorkspaceDraft, saveWorkspaceDraft, discardWorkspaceDraft, markWorkspaceRead, previewWorkspaceDraftImage } from "../lib/email-workspace-service.js";
import { PreviewEmailWorkspaceDraftImageParams } from "@workspace/api-zod";
import { readPreparation, cancelPreparation } from "../lib/email-workspace-progress.js";

const router = Router();
const revision = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) throw new EmailWorkspaceError(400, "A current revision is required.");
  return n;
};
const id = (req: Request) => {
  const value = req.params.id;
  if (typeof value !== "string" || !/^[a-f0-9-]{36}$/i.test(value)) throw new EmailWorkspaceError(400, "Invalid identifier.");
  return value;
};
function handle(operation: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    try { await operation(req, res); }
    catch (error) {
      if (error instanceof EmailWorkspaceError) return void res.status(error.status).json({ error: error.message });
      const code = (error as { code?: string }).code;
      if (["not_connected", "reconnect_required", "mail_permission_required", "mailbox_unavailable"].includes(code ?? "")) return void res.status(403).json({ error: (error as Error).message, code });
      logger.warn({ err: error }, "Email workspace action failed");
      res.status(503).json({ error: "Email settings or Microsoft drafts are unavailable. Keep your editor open; your edits have not been discarded." });
    }
  };
}

router.get("/email-workspace", handle(async (req, res) => res.json(await getWorkspace(await emailWorkspaceAuthority(req)))));
router.post("/email-workspace/signature-images", handle(async (req, res) => {
  res.status(201).json(await requestSignatureImage(await emailWorkspaceAuthority(req), req.body ?? {}));
}));
router.post("/email-workspace/signature-images/:id/complete", handle(async (req, res) => {
  res.json(await completeSignatureImage(await emailWorkspaceAuthority(req), id(req)));
}));
router.get("/email-workspace/signature-images/:id", handle(async (req, res) => {
  const bytes = await readSignatureImage(await emailWorkspaceAuthority(req), id(req));
  res.set({ "Content-Type": "image/png", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" }).send(bytes);
}));
router.put("/email-workspace/preferences", handle(async (req, res) => res.json(await savePreferences(await emailWorkspaceAuthority(req), validatePreferences(req.body)))));
router.post("/email-workspace/signatures", handle(async (req, res) => res.status(201).json(await saveSignature(await emailWorkspaceAuthority(req), req.body))));
router.put("/email-workspace/signatures/:id", handle(async (req, res) => {
  revision(req.body.revision);
  res.json(await saveSignature(await emailWorkspaceAuthority(req), req.body, id(req)));
}));
router.delete("/email-workspace/signatures/:id", handle(async (req, res) => {
  await removeSignature(await emailWorkspaceAuthority(req), id(req), revision(req.query.revision));
  res.status(204).end();
}));
router.post("/email-workspace/drafts", handle(async (req, res) => res.status(201).json(await saveWorkspaceDraft(await emailWorkspaceAuthority(req), validateDraft(req.body)))));
router.get("/email-workspace/drafts/:id", handle(async (req, res) => res.json(await readWorkspaceDraft(await emailWorkspaceAuthority(req), id(req)))));
router.get("/email-workspace/drafts/:id/preparation", handle(async (req, res) => {
  res.json(await readPreparation(await emailWorkspaceAuthority(req), id(req), revision(req.query.revision)));
}));
router.post("/email-workspace/drafts/:id/preparation/cancel", handle(async (req, res) => {
  res.json(await cancelPreparation(await emailWorkspaceAuthority(req), id(req), revision(req.query.revision)));
}));
router.get("/email-workspace/drafts/:id/images/:attachmentId", handle(async (req, res) => {
  const parsed = PreviewEmailWorkspaceDraftImageParams.safeParse({ draftId: req.params.id, attachmentId: req.params.attachmentId });
  if (!parsed.success) throw new EmailWorkspaceError(400, "Invalid draft image.");
  const image = await previewWorkspaceDraftImage(await emailWorkspaceAuthority(req), parsed.data.draftId, parsed.data.attachmentId);
  res.set({
    "Content-Type": image.contentType,
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  }).send(image.bytes);
}));
router.put("/email-workspace/drafts/:id", handle(async (req, res) => res.json(await saveWorkspaceDraft(await emailWorkspaceAuthority(req), validateDraft(req.body), id(req), revision(req.body.revision)))));
router.delete("/email-workspace/drafts/:id", handle(async (req, res) => {
  await discardWorkspaceDraft(await emailWorkspaceAuthority(req), id(req), revision(req.query.revision));
  res.status(204).end();
}));
router.post("/email-workspace/messages/:messageId/read", handle(async (req, res) => {
  const messageId = req.params.messageId;
  if (typeof messageId !== "string" || !messageId || messageId.length > 2048 || typeof req.body?.isRead !== "boolean") throw new EmailWorkspaceError(400, "Choose a message and read/unread state.");
  res.json(await markWorkspaceRead(await emailWorkspaceAuthority(req), messageId, req.body.isRead));
}));
export default router;
