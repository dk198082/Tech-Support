import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

const AZURE_STORAGE_API_VERSION = "2023-11-03";
const AZURE_STORAGE_SCOPE = "https://storage.azure.com/.default";
const MAX_STREAM_ARCHIVE_BYTES = 150 * 1024 * 1024;

export interface AzureBlobStorageConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  blobEndpoint: string;
  containerName: string;
}

export function getAzureBlobStorageConfig(): AzureBlobStorageConfig | null {
  const tenantId = process.env["AZURE_STORAGE_TENANT_ID"]?.trim();
  const clientId = process.env["AZURE_STORAGE_CLIENT_ID"]?.trim();
  const clientSecret = process.env["AZURE_STORAGE_CLIENT_SECRET"];
  const blobEndpoint = process.env["AZURE_STORAGE_BLOB_ENDPOINT"]?.trim().replace(/\/+$/, "");
  const containerName = process.env["AZURE_STORAGE_CONTAINER_NAME"]?.trim();

  if (!tenantId || !clientId || !clientSecret || !blobEndpoint || !containerName) {
    return null;
  }

  return { tenantId, clientId, clientSecret, blobEndpoint, containerName };
}

export function isAzureBlobStorageConfigured(): boolean {
  return getAzureBlobStorageConfig() !== null;
}

/**
 * Generates a flat, opaque blob key with no directory slashes or per-case folders.
 * All TechDesk files (case uploads, email attachments, signature logos, KB attachments)
 * share one flat container and are organized via Azure PostgreSQL metadata tables.
 */
export function createFlatBlobKey(): string {
  return `blob-${randomUUID()}`;
}

export function isLegacyObjectPath(storageKey: string): boolean {
  return storageKey.startsWith("/objects/");
}

function assertValidBlobKey(blobKey: string): void {
  if (!blobKey || blobKey.includes("/") || blobKey.includes("\\") || blobKey.includes("..")) {
    throw new Error("Invalid flat Azure Blob Storage key");
  }
}

function blobUrlForKey(config: AzureBlobStorageConfig, blobKey: string): string {
  assertValidBlobKey(blobKey);
  return `${config.blobEndpoint}/${encodeURIComponent(config.containerName)}/${encodeURIComponent(blobKey)}`;
}

// ---------------------------------------------------------------------------
// Entra client-credentials token cache
// ---------------------------------------------------------------------------

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
  cacheKey: string;
}

let cachedToken: CachedToken | null = null;
let inflightTokenPromise: Promise<string> | null = null;

export async function getAzureStorageToken(): Promise<string> {
  const config = getAzureBlobStorageConfig();
  if (!config) {
    throw new Error("Azure Blob Storage is not configured");
  }

  const cacheKey = `${config.tenantId}:${config.clientId}`;
  if (cachedToken && cachedToken.cacheKey === cacheKey && cachedToken.expiresAtMs - 60_000 > Date.now()) {
    return cachedToken.accessToken;
  }

  if (inflightTokenPromise) {
    return inflightTokenPromise;
  }

  inflightTokenPromise = (async () => {
    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`;
    const response = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: config.clientId,
        client_secret: config.clientSecret,
        scope: AZURE_STORAGE_SCOPE,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      throw new Error(`Could not authenticate with Azure Blob Storage (${response.status})`);
    }

    const payload = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof payload.access_token !== "string" || !payload.access_token) {
      throw new Error("Azure Storage token response missing access_token");
    }

    const expiresInSec = typeof payload.expires_in === "number" && payload.expires_in > 0
      ? payload.expires_in
      : 3599;

    cachedToken = {
      accessToken: payload.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000,
      cacheKey,
    };
    return payload.access_token;
  })().finally(() => {
    inflightTokenPromise = null;
  });

  return inflightTokenPromise;
}

export function __resetAzureStorageTokenCacheForTests(): void {
  cachedToken = null;
  inflightTokenPromise = null;
}

function storageHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "x-ms-version": AZURE_STORAGE_API_VERSION,
    "x-ms-date": new Date().toUTCString(),
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Blob operations
// ---------------------------------------------------------------------------

export interface AzureBlobUploadResult {
  sha256: string;
  sizeBytes: number;
}

export class AzureBlobAlreadyExistsError extends Error {
  constructor() {
    super("Blob already exists");
    this.name = "AzureBlobAlreadyExistsError";
  }
}

export async function putAzureBlob(
  blobKey: string,
  content: Buffer,
  contentType: string,
  options?: { ifNoneMatch?: boolean },
): Promise<AzureBlobUploadResult> {
  const config = getAzureBlobStorageConfig();
  if (!config) throw new Error("Azure Blob Storage is not configured");
  const token = await getAzureStorageToken();
  const sha256 = createHash("sha256").update(content).digest("hex");

  const response = await fetch(blobUrlForKey(config, blobKey), {
    method: "PUT",
    headers: storageHeaders(token, {
      "x-ms-blob-type": "BlockBlob",
      "Content-Type": contentType || "application/octet-stream",
      "Content-Length": String(content.byteLength),
      "x-ms-meta-sha256": sha256,
      ...(options?.ifNoneMatch ? { "If-None-Match": "*" } : {}),
    }),
    body: content,
    signal: AbortSignal.timeout(60_000),
  });

  if (response.status === 412 && options?.ifNoneMatch) {
    throw new AzureBlobAlreadyExistsError();
  }
  if (!response.ok) {
    throw new Error(`Could not store blob in Azure Storage (${response.status})`);
  }

  return { sha256, sizeBytes: content.byteLength };
}

/**
 * Backpressured server-to-Azure streaming upload for large email attachments.
 * Enforces exact byte size (up to 150 MB) and computes SHA-256 incrementally
 * without materializing the attachment in memory.
 */
export async function putAzureBlobStream(
  blobKey: string,
  content: ReadableStream<Uint8Array>,
  expectedSize: number,
  contentType: string,
): Promise<AzureBlobUploadResult> {
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 0 || expectedSize > MAX_STREAM_ARCHIVE_BYTES) {
    await content.cancel();
    throw new Error("Email attachment exceeds the bounded archive size");
  }

  const config = getAzureBlobStorageConfig();
  if (!config) {
    await content.cancel();
    throw new Error("Azure Blob Storage is not configured");
  }

  const reader = content.getReader();
  const hash = createHash("sha256");
  let received = 0;
  let complete = false;

  try {
    const token = await getAzureStorageToken();
    const url = blobUrlForKey(config, blobKey);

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
        } catch {
          controller.error(new Error("Could not read the complete email attachment"));
        }
      },
      cancel: () => reader.cancel(),
    });

    const init: RequestInit & { duplex: "half" } = {
      method: "PUT",
      duplex: "half",
      redirect: "error",
      headers: storageHeaders(token, {
        "x-ms-blob-type": "BlockBlob",
        "Content-Type": contentType || "application/octet-stream",
        "Content-Length": String(expectedSize),
      }),
      body: bounded as unknown as RequestInit["body"],
      signal: AbortSignal.timeout(10 * 60_000),
    };

    // const response = await fetch(url, init);
    // if (!response.ok || !complete) {
    //   throw new Error("Email attachment archive was not completed");
    // }

    // return { sha256: hash.digest("hex"), sizeBytes: received };
    // } catch {
    // throw new Error("Could not stream the email attachment into private storage");
    // } 
    const response = await fetch(url, init);

    if (!response.ok) {
      const azureErrorCode = response.headers.get("x-ms-error-code");
      throw new Error(
        `Azure Blob upload failed: HTTP ${response.status}` +
        (azureErrorCode ? `, Azure code: ${azureErrorCode}` : ""),
      );
    }

    if (!complete) {
      throw new Error(
        `Azure Blob upload incomplete: received ${received} of ${expectedSize} bytes`,
      );
    }

    return { sha256: hash.digest("hex"), sizeBytes: received };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown upload error";
      throw new Error(`Could not stream the email attachment into private storage: ${reason}`);
    }
    
    finally {
    if (!complete) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
    }
}

export interface AzureBlobMetadata {
  exists: boolean;
  contentLength?: number;
  contentType?: string;
  sha256?: string;
}

export async function headAzureBlob(blobKey: string): Promise<AzureBlobMetadata> {
  const config = getAzureBlobStorageConfig();
  if (!config) throw new Error("Azure Blob Storage is not configured");
  const token = await getAzureStorageToken();

  const response = await fetch(blobUrlForKey(config, blobKey), {
    method: "HEAD",
    headers: storageHeaders(token),
    signal: AbortSignal.timeout(30_000),
  });

  if (response.status === 404) {
    return { exists: false };
  }
  if (!response.ok) {
    throw new Error(`Could not verify blob in Azure Storage (${response.status})`);
  }

  const rawLength = response.headers.get("content-length");
  const parsedLength = rawLength !== null ? Number(rawLength) : undefined;
  return {
    exists: true,
    ...(parsedLength !== undefined && Number.isFinite(parsedLength) ? { contentLength: parsedLength } : {}),
    ...(response.headers.get("content-type") ? { contentType: response.headers.get("content-type")! } : {}),
    ...(response.headers.get("x-ms-meta-sha256") ? { sha256: response.headers.get("x-ms-meta-sha256")! } : {}),
  };
}

export async function getAzureBlob(blobKey: string): Promise<Response> {
  const config = getAzureBlobStorageConfig();
  if (!config) throw new Error("Azure Blob Storage is not configured");
  const token = await getAzureStorageToken();

  return fetch(blobUrlForKey(config, blobKey), {
    method: "GET",
    headers: storageHeaders(token),
    signal: AbortSignal.timeout(60_000),
  });
}

// ---------------------------------------------------------------------------
// Short-lived HMAC-signed upload tokens for browser PUTs via TechDesk API
// ---------------------------------------------------------------------------

let ephemeralFallbackSecret: string | null = null;

function getUploadSigningSecret(): string {
  const envSecret = process.env["SESSION_SECRET"]?.trim();
  if (envSecret) return envSecret;
  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = randomBytes(32).toString("hex");
  }
  return ephemeralFallbackSecret;
}

export function signUploadToken(blobKey: string, ttlSec = 15 * 60): string {
  assertValidBlobKey(blobKey);
  const payload = Buffer.from(
    JSON.stringify({ k: blobKey, exp: Date.now() + ttlSec * 1000 }),
    "utf8",
  ).toString("base64url");
  const sig = createHmac("sha256", getUploadSigningSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyUploadToken(token: string): { blobKey: string } | null {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);

  const expectedSig = createHmac("sha256", getUploadSigningSecret())
    .update(payload)
    .digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      k?: unknown;
      exp?: unknown;
    };
    if (typeof decoded.k !== "string" || typeof decoded.exp !== "number") return null;
    if (decoded.exp < Date.now()) return null;
    assertValidBlobKey(decoded.k);
    return { blobKey: decoded.k };
  } catch {
    return null;
  }
}
