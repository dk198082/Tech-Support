import { createHash, randomUUID } from "node:crypto";
import {
  createFlatBlobKey,
  getAzureBlob,
  headAzureBlob,
  isAzureBlobStorageConfigured,
  isLegacyObjectPath,
  putAzureBlob,
  putAzureBlobStream,
  signUploadToken,
} from "./azure-blob-storage.js";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

type SignedMethod = "GET" | "PUT" | "HEAD";

function privateObjectLocation(objectPath: string): { bucketName: string; objectName: string } {
  if (!objectPath.startsWith("/objects/")) throw new Error("Invalid private object path");

  const privateDir = process.env["PRIVATE_OBJECT_DIR"];
  if (!privateDir) throw new Error("Private object storage is not configured");

  const normalizedDir = privateDir.startsWith("/") ? privateDir : `/${privateDir}`;
  const parts = normalizedDir.split("/").filter(Boolean);
  if (parts.length < 2) throw new Error("PRIVATE_OBJECT_DIR is invalid");

  return {
    bucketName: parts[0],
    objectName: `${parts.slice(1).join("/")}/${objectPath.slice("/objects/".length)}`,
  };
}

async function signLegacyObjectUrl(objectPath: string, method: SignedMethod, ttlSec: number): Promise<string> {
  const { bucketName, objectName } = privateObjectLocation(objectPath);
  const response = await fetch(`${REPLIT_SIDECAR_ENDPOINT}/object-storage/signed-object-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      bucket_name: bucketName,
      object_name: objectName,
      method,
      expires_at: new Date(Date.now() + ttlSec * 1000).toISOString(),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Could not authorize object storage (${response.status})`);
  const payload = await response.json() as { signed_url?: unknown };
  if (typeof payload.signed_url !== "string") throw new Error("Object storage returned no signed URL");
  return payload.signed_url;
}

export function createCaseFileObjectPath(): string {
  if (isAzureBlobStorageConfigured()) return createFlatBlobKey();
  return `/objects/case-attachments/${randomUUID()}`;
}

export function createCaseEmailAttachmentObjectPath(): string {
  if (isAzureBlobStorageConfigured()) return createFlatBlobKey();
  return `/objects/case-email-attachments/${randomUUID()}`;
}

export function createSignatureUploadObjectPath(id?: string): string {
  if (isAzureBlobStorageConfigured()) return createFlatBlobKey();
  return `/objects/signature-image-uploads/${id ?? randomUUID()}`;
}

export function createSignatureImageObjectPath(): string {
  if (isAzureBlobStorageConfigured()) return createFlatBlobKey();
  return `/objects/signature-images/${randomUUID()}`;
}

export function createKbAttachmentObjectPath(): string {
  if (isAzureBlobStorageConfigured()) return createFlatBlobKey();
  return `/objects/kb-attachments/${randomUUID()}`;
}

export async function createCaseFileUploadUrl(objectPath: string): Promise<string> {
  if (!isLegacyObjectPath(objectPath)) {
    const token = signUploadToken(objectPath, 15 * 60);
    return `/api/storage/upload/${encodeURIComponent(token)}`;
  }
  return signLegacyObjectUrl(objectPath, "PUT", 15 * 60);
}

export async function verifyCaseFileUpload(
  objectPath: string,
  expectedSize: number,
): Promise<{ sha256?: string }> {
  if (!isLegacyObjectPath(objectPath)) {
    const meta = await headAzureBlob(objectPath);
    if (!meta.exists) throw new Error("Uploaded file could not be verified");
    if (meta.contentLength !== undefined && meta.contentLength !== expectedSize) {
      throw new Error("Uploaded file size does not match the requested file");
    }
    return { ...(meta.sha256 ? { sha256: meta.sha256 } : {}) };
  }

  const url = await signLegacyObjectUrl(objectPath, "HEAD", 60);
  const response = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error("Uploaded file could not be verified");
  const storedSize = Number(response.headers.get("content-length"));
  if (Number.isFinite(storedSize) && storedSize !== expectedSize) {
    throw new Error("Uploaded file size does not match the requested file");
  }
  return {};
}

export async function fetchCaseFile(objectPath: string): Promise<Response> {
  if (!isLegacyObjectPath(objectPath)) {
    return getAzureBlob(objectPath);
  }
  const url = await signLegacyObjectUrl(objectPath, "GET", 60);
  return fetch(url, { signal: AbortSignal.timeout(30_000) });
}

export async function storeCaseFile(
  objectPath: string,
  content: Buffer,
  contentType: string,
): Promise<{ sha256: string; sizeBytes: number }> {
  if (!isLegacyObjectPath(objectPath)) {
    return putAzureBlob(objectPath, content, contentType);
  }
  const sha256 = createHash("sha256").update(content).digest("hex");
  const url = await signLegacyObjectUrl(objectPath, "PUT", 15 * 60);
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: content,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`Could not store attachment (${response.status})`);
  return { sha256, sizeBytes: content.byteLength };
}

/** Backpressured server-to-storage copy; never materialize an Outlook file in
 * memory. Signed storage URLs stay request-local and out of propagated errors. */
export async function storeCaseFileStream(
  objectPath: string,
  content: ReadableStream<Uint8Array>,
  expectedSize: number,
  contentType: string,
): Promise<{ sha256?: string }> {
  if (!isLegacyObjectPath(objectPath)) {
    const result = await putAzureBlobStream(objectPath, content, expectedSize, contentType);
    return { sha256: result.sha256 };
  }

  if (!Number.isSafeInteger(expectedSize) || expectedSize < 0 || expectedSize > 150 * 1024 * 1024) {
    await content.cancel();
    throw new Error("Email attachment exceeds the bounded archive size");
  }
  const reader = content.getReader();
  const hash = createHash("sha256");
  let received = 0, complete = false;
  try {
    const url = await signLegacyObjectUrl(objectPath, "PUT", 15 * 60);
    const bounded = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) {
            if (received !== expectedSize) throw new Error("Attachment size mismatch");
            complete = true;
            controller.close();
            return;
          }
          received += next.value.length;
          if (received > expectedSize) throw new Error("Attachment size mismatch");
          hash.update(next.value);
          if (received === expectedSize) {
            if (!(await reader.read()).done) throw new Error("Attachment size mismatch");
            complete = true;
          }
          controller.enqueue(next.value);
          if (complete) controller.close();
        } catch { controller.error(new Error("Could not read the complete email attachment")); }
      },
      cancel: () => reader.cancel(),
    });
    const init: RequestInit & { duplex: "half" } = {
      method: "PUT", duplex: "half", redirect: "error",
      headers: { "Content-Type": contentType, "Content-Length": String(expectedSize) },
      body: bounded as unknown as RequestInit["body"],
      signal: AbortSignal.timeout(10 * 60_000),
    };
    const response = await fetch(url, init);
    if (!response.ok || !complete) throw new Error("Email attachment archive was not completed");
    return { sha256: hash.digest("hex") };
  } catch {
    throw new Error("Could not stream the email attachment into private storage");
  } finally {
    if (!complete) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
