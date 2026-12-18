import express, { Router, type IRouter } from "express";
import { AzureBlobAlreadyExistsError, putAzureBlob, verifyUploadToken } from "../lib/azure-blob-storage.js";

const MAX_BROWSER_UPLOAD_BYTES = 25 * 1024 * 1024;

/**
 * Signed upload endpoint for browser PUTs into Azure Blob Storage.
 *
 * Browsers obtain a short-lived HMAC-signed token via an authenticated
 * request-upload endpoint (case attachments, signature logos, or KB article
 * attachments) and PUT raw file bytes here. The server validates the token,
 * computes SHA-256, and writes the flat blob to Azure Blob Storage using
 * Entra client-credentials auth (avoiding Azure Storage CORS or SAS keys).
 */
const router: IRouter = Router();

router.put(
  "/storage/upload/:token",
  express.raw({ type: "*/*", limit: MAX_BROWSER_UPLOAD_BYTES }),
  async (req, res) => {
    const token = req.params.token;
    const verified = verifyUploadToken(token);
    if (!verified) {
      res.status(403).json({ error: "Upload URL is invalid or expired" });
      return;
    }

    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (body.byteLength > MAX_BROWSER_UPLOAD_BYTES) {
      res.status(413).json({ error: "Files must be 25 MB or smaller" });
      return;
    }

    const contentType = typeof req.headers["content-type"] === "string" && req.headers["content-type"].trim()
      ? req.headers["content-type"].trim()
      : "application/octet-stream";

    try {
      const result = await putAzureBlob(verified.blobKey, body, contentType, { ifNoneMatch: true });
      res.status(200).json({ ok: true, sizeBytes: result.sizeBytes, sha256: result.sha256 });
    } catch (error) {
      if (error instanceof AzureBlobAlreadyExistsError) {
        res.status(409).json({ error: "This upload URL has already been used" });
        return;
      }
      req.log.error({ err: error }, "Failed to upload file to Azure Blob Storage");
      res.status(503).json({ error: "Could not store uploaded file" });
    }
  },
);

export default router;
