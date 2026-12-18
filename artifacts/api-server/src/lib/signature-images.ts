import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { pool } from "@workspace/db";
import {
  createCaseFileUploadUrl,
  createSignatureImageObjectPath,
  createSignatureUploadObjectPath,
  fetchCaseFile,
  storeCaseFile,
} from "./case-file-storage.js";
import { syncFileAttachmentPointerBestEffort } from "./file-attachment-store.js";
import { ensureEmailWorkspaceSchema, type WorkspaceScope } from "./email-workspace-store.js";
import { EmailWorkspaceError, sanitizeEmailHtml } from "./email-workspace-model.js";
import type { NewEmailAttachment } from "./email-store.js";

export const SIGNATURE_IMAGE_SOURCE = /^\/api\/email-workspace\/signature-images\/([a-f0-9-]{36})\?mode=(support|personal)$/;
const MAX_BYTES = 2 * 1024 * 1024;
const scopeArgs = (s: WorkspaceScope) => [s.userId, s.mode, s.mailboxEmail.toLowerCase()];
const source = (id: string, mode: string) => `/api/email-workspace/signature-images/${id}?mode=${mode}`;

export async function requestSignatureImage(s: WorkspaceScope, input: { size?: unknown; contentType?: unknown }) {
  if (!Number.isInteger(input.size) || Number(input.size) < 1 || Number(input.size) > MAX_BYTES ||
      !["image/png", "image/jpeg"].includes(String(input.contentType))) {
    throw new EmailWorkspaceError(400, "Choose a PNG or JPEG logo up to 2 MB.");
  }
  await ensureEmailWorkspaceSchema();
  const count = await pool.query("SELECT count(*) FROM email_workspace_signature_images WHERE user_id=$1 AND created_at > now() - interval '1 day'", [s.userId]);
  if (Number(count.rows[0].count) >= 100) throw new EmailWorkspaceError(429, "Too many logo uploads today. Try again tomorrow.");
  const id = randomUUID(), objectPath = createSignatureUploadObjectPath(id);
  const uploadURL = await createCaseFileUploadUrl(objectPath);
  await pool.query(`INSERT INTO email_workspace_signature_images(id,user_id,mode,mailbox_email,upload_path,size_bytes,content_type)
    VALUES($4,$1,$2,$3,$5,$6,$7)`, [...scopeArgs(s), id, objectPath, input.size, input.contentType]);
  return { id, uploadURL };
}

async function imageRow(s: WorkspaceScope, id: string) {
  await ensureEmailWorkspaceSchema();
  const r = await pool.query("SELECT * FROM email_workspace_signature_images WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4", [...scopeArgs(s), id]);
  if (!r.rowCount) throw new EmailWorkspaceError(404, "This logo is not available to your account and sender.");
  return r.rows[0];
}

async function boundedBytes(response: Response): Promise<Buffer> {
  if (!response.ok || !response.body) throw new EmailWorkspaceError(400, "Logo upload is missing. Upload it again.");
  const reader = response.body.getReader(), chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) throw new EmailWorkspaceError(400, "Choose a logo up to 2 MB.");
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks);
}

export async function completeSignatureImage(s: WorkspaceScope, id: string) {
  const row = await imageRow(s, id);
  if (row.object_path) return { id, src: source(id, s.mode) };
  if (Date.now() - new Date(row.created_at).getTime() > 60 * 60 * 1000) throw new EmailWorkspaceError(400, "This upload expired. Choose the logo again.");
  const bytes = await boundedBytes(await fetchCaseFile(row.upload_path));
  if (bytes.length !== row.size_bytes) throw new EmailWorkspaceError(400, "Uploaded logo size does not match. Choose the file again.");
  let png: Buffer;
  try {
    const image = sharp(bytes, { limitInputPixels: 16_000_000, animated: false });
    const metadata = await image.metadata();
    if (!["png", "jpeg"].includes(metadata.format ?? "") || (metadata.pages ?? 1) > 1 ||
        (metadata.format === "png" ? "image/png" : "image/jpeg") !== row.content_type) throw new Error("Unsupported image");
    png = await image.rotate().resize({ width: 600, height: 200, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  } catch { throw new EmailWorkspaceError(400, "This file is not a valid PNG or JPEG logo. Choose another image."); }
  // The browser's replayable PUT URL can never overwrite the validated image.
  const objectPath = createSignatureImageObjectPath();
  const stored = await storeCaseFile(objectPath, png, "image/png");
  await pool.query("UPDATE email_workspace_signature_images SET object_path=$5 WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 AND object_path IS NULL", [...scopeArgs(s), id, objectPath]);
  await syncFileAttachmentPointerBestEffort({
    id,
    entityType: "signature_image",
    entityId: `${s.userId}:${s.mode}:${s.mailboxEmail.toLowerCase()}`,
    storageKey: objectPath,
    originalFilename: "signature-logo.png",
    contentType: "image/png",
    sizeBytes: png.byteLength,
    ...(stored?.sha256 ? { sha256: stored.sha256 } : {}),
    uploadedBy: s.userId,
    status: "ready",
  });
  return { id, src: source(id, s.mode) };
}

export async function readSignatureImage(s: WorkspaceScope, id: string): Promise<Buffer> {
  const row = await imageRow(s, id);
  if (!row.object_path) throw new EmailWorkspaceError(404, "Logo upload has not been completed.");
  return boundedBytes(await fetchCaseFile(row.object_path));
}

function imageRefs(html: string) {
  // Work only on sanitized HTML: src attributes are canonical, double-quoted.
  return [...html.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g)]
    .map(m => m[1].replace(/&amp;/g, "&")).filter(src => SIGNATURE_IMAGE_SOURCE.test(src));
}

export async function authorizeSignatureImages(s: WorkspaceScope, html: string) {
  const refs = [...new Set(imageRefs(html))];
  if (refs.length > 4) throw new EmailWorkspaceError(400, "Use at most four uploaded logos per email or signature.");
  for (const src of refs) {
    const match = src.match(SIGNATURE_IMAGE_SOURCE)!;
    if (match[2] !== s.mode || !(await imageRow(s, match[1])).object_path) throw new EmailWorkspaceError(403, "Choose a completed logo owned by your account and this sender.");
  }
  return refs;
}

export async function prepareSignatureImages(s: WorkspaceScope, value?: string): Promise<{ html?: string; attachments: NewEmailAttachment[] }> {
  if (value === undefined) return { attachments: [] };
  let html = sanitizeEmailHtml(value);
  const refs = await authorizeSignatureImages(s, html), attachments: NewEmailAttachment[] = [];
  for (const src of refs) {
    const id = src.match(SIGNATURE_IMAGE_SOURCE)![1], contentId = `techdesk-logo-${id}`;
    const bytes = await readSignatureImage(s, id);
    attachments.push({ id, name: "signature-logo.png", contentType: "image/png", contentBytes: bytes.toString("base64"), sizeBytes: bytes.length, isInline: true, contentId });
    html = html.split(`src="${src.replace(/&/g, "&amp;")}"`).join(`src="cid:${contentId}"`);
  }
  return { html, attachments };
}
