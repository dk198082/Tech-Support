import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetAzureStorageTokenCacheForTests,
  createFlatBlobKey,
  getAzureBlob,
  headAzureBlob,
  isAzureBlobStorageConfigured,
  isLegacyObjectPath,
  putAzureBlob,
  putAzureBlobStream,
  signUploadToken,
  verifyUploadToken,
} from "./azure-blob-storage.js";
import {
  createCaseFileObjectPath,
  createCaseFileUploadUrl,
  fetchCaseFile,
  verifyCaseFileUpload,
} from "./case-file-storage.js";

const AZURE_ENV = {
  AZURE_STORAGE_TENANT_ID: "tenant-123",
  AZURE_STORAGE_CLIENT_ID: "client-456",
  AZURE_STORAGE_CLIENT_SECRET: "secret-789",
  AZURE_STORAGE_BLOB_ENDPOINT: "https://testacct.blob.core.windows.net/",
  AZURE_STORAGE_CONTAINER_NAME: "techdesk-files",
  SESSION_SECRET: "test-session-secret-for-hmac",
};

function stubAzureEnv() {
  for (const [k, v] of Object.entries(AZURE_ENV)) {
    vi.stubEnv(k, v);
  }
}

describe("azure-blob-storage", () => {
  beforeEach(() => {
    __resetAzureStorageTokenCacheForTests();
  });

  afterEach(() => {
    __resetAzureStorageTokenCacheForTests();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("generates flat opaque blob keys without directory slashes", () => {
    const key = createFlatBlobKey();
    expect(key).toMatch(/^blob-[0-9a-f-]{36}$/);
    expect(key.includes("/")).toBe(false);
    expect(isLegacyObjectPath(key)).toBe(false);
    expect(isLegacyObjectPath("/objects/case-attachments/abc")).toBe(true);
  });

  it("signs and verifies HMAC upload tokens and rejects tampered or expired tokens", () => {
    vi.stubEnv("SESSION_SECRET", "unit-test-secret");
    const key = createFlatBlobKey();
    const token = signUploadToken(key, 60);
    expect(verifyUploadToken(token)).toEqual({ blobKey: key });

    // Tampered signature
    expect(verifyUploadToken(`${token}x`)).toBeNull();

    // Expired token
    const expired = signUploadToken(key, -5);
    expect(verifyUploadToken(expired)).toBeNull();
  });

  it("uploads, verifies via HEAD, and downloads blobs using cached Entra bearer tokens", async () => {
    stubAzureEnv();
    expect(isAzureBlobStorageConfigured()).toBe(true);

    const payload = Buffer.from("calibration-report-bytes", "utf8");
    const expectedSha = createHash("sha256").update(payload).digest("hex");
    let tokenCalls = 0;

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://login.microsoftonline.com/")) {
        tokenCalls++;
        return Response.json({ access_token: "entra-storage-token", expires_in: 3600 });
      }
      const headers = init?.headers as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer entra-storage-token");
      expect(headers["x-ms-version"]).toBe("2023-11-03");

      if (init?.method === "PUT") {
        expect(headers["x-ms-blob-type"]).toBe("BlockBlob");
        expect(headers["x-ms-meta-sha256"]).toBe(expectedSha);
        return new Response(null, { status: 201 });
      }
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: {
            "content-length": String(payload.byteLength),
            "content-type": "application/pdf",
            "x-ms-meta-sha256": expectedSha,
          },
        });
      }
      if (init?.method === "GET") {
        return new Response(payload, {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const key = createCaseFileObjectPath();
    expect(key).toMatch(/^blob-/);

    const uploadUrl = await createCaseFileUploadUrl(key);
    expect(uploadUrl).toMatch(/^\/api\/storage\/upload\//);

    const putResult = await putAzureBlob(key, payload, "application/pdf");
    expect(putResult).toEqual({ sha256: expectedSha, sizeBytes: payload.byteLength });

    const headResult = await headAzureBlob(key);
    expect(headResult).toEqual({
      exists: true,
      contentLength: payload.byteLength,
      contentType: "application/pdf",
      sha256: expectedSha,
    });

    const verified = await verifyCaseFileUpload(key, payload.byteLength);
    expect(verified).toEqual({ sha256: expectedSha });

    const fetched = await getAzureBlob(key);
    expect(fetched.ok).toBe(true);
    expect(Buffer.from(await fetched.arrayBuffer()).toString("utf8")).toBe("calibration-report-bytes");

    // Token was acquired once and reused across PUT, HEAD, verify, and GET.
    expect(tokenCalls).toBe(1);
  });

  it("streams large attachments directly to Azure Blob Storage with exact-size and SHA-256 checks", async () => {
    stubAzureEnv();
    const chunks = [Buffer.from("hello-"), Buffer.from("azure-stream")];
    const full = Buffer.concat(chunks);
    const expectedSha = createHash("sha256").update(full).digest("hex");

    let idx = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (idx >= chunks.length) return controller.close();
        controller.enqueue(chunks[idx++]);
      },
    });

    let uploadedBytes = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://login.microsoftonline.com/")) {
        return Response.json({ access_token: "stream-token", expires_in: 3600 });
      }
      const reader = (init!.body as unknown as ReadableStream<Uint8Array>).getReader();
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          uploadedBytes += next.value.length;
        }
      } finally {
        reader.releaseLock();
      }
      return new Response(null, { status: 201 });
    }));

    const result = await putAzureBlobStream(createFlatBlobKey(), stream, full.byteLength, "application/octet-stream");
    expect(uploadedBytes).toBe(full.byteLength);
    expect(result).toEqual({ sha256: expectedSha, sizeBytes: full.byteLength });
  });

  it("preserves legacy /objects/... read compatibility via the Replit sidecar fallback", async () => {
    stubAzureEnv();
    vi.stubEnv("PRIVATE_OBJECT_DIR", "/legacy-bucket/private");

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/object-storage/signed-object-url")) {
        return Response.json({ signed_url: "https://legacy-gcs.example.test/signed-read" });
      }
      if (url === "https://legacy-gcs.example.test/signed-read") {
        return new Response("legacy-file-bytes", { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchCaseFile("/objects/case-attachments/old-uuid");
    expect(res.ok).toBe(true);
    expect(await res.text()).toBe("legacy-file-bytes");
  });
});
