import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import app from "../app.js";
import {
  __resetAzureStorageTokenCacheForTests,
  createFlatBlobKey,
  signUploadToken,
} from "../lib/azure-blob-storage.js";

const AZURE_ENV = {
  AZURE_STORAGE_TENANT_ID: "tenant-upload-test",
  AZURE_STORAGE_CLIENT_ID: "client-upload-test",
  AZURE_STORAGE_CLIENT_SECRET: "secret-upload-test",
  AZURE_STORAGE_BLOB_ENDPOINT: "https://uploadtest.blob.core.windows.net",
  AZURE_STORAGE_CONTAINER_NAME: "techdesk-files",
  SESSION_SECRET: "storage-upload-route-test-secret",
};

describe("PUT /api/storage/upload/:token", () => {
  beforeEach(() => {
    __resetAzureStorageTokenCacheForTests();
    for (const [k, v] of Object.entries(AZURE_ENV)) vi.stubEnv(k, v);
  });

  afterEach(() => {
    __resetAzureStorageTokenCacheForTests();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    {
      label: "valid application/json",
      contentType: "application/json",
      payload: Buffer.from('{"diagnostic":"ok","values":[1,2,3]}\n', "utf8"),
    },
    {
      label: "non-JSON / JSONL bytes with application/json content-type",
      contentType: "application/json",
      payload: Buffer.from('{"line":1}\n{"line":2}\nnot-json-tail', "utf8"),
    },
    {
      label: "application/x-www-form-urlencoded",
      contentType: "application/x-www-form-urlencoded",
      payload: Buffer.from("a=1&b=hello+world&raw=%25", "utf8"),
    },
    {
      label: "binary application/octet-stream",
      contentType: "application/octet-stream",
      payload: Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x42, 0x7a]),
    },
  ])("preserves raw bytes and exact SHA-256 for $label", async ({ contentType, payload }) => {
    const key = createFlatBlobKey();
    const token = signUploadToken(key, 60);
    const expectedSha = createHash("sha256").update(payload).digest("hex");

    const captured: { body: Buffer | null; ifNoneMatch?: string } = { body: null };

    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://login.microsoftonline.com/")) {
        return Response.json({ access_token: "route-test-token", expires_in: 3600 });
      }
      const headers = init?.headers as Record<string, string>;
      captured.ifNoneMatch = headers["If-None-Match"];
      captured.body = Buffer.isBuffer(init?.body) ? init.body : Buffer.from(init?.body as Uint8Array);
      return new Response(null, { status: 201 });
    }));

    const res = await request(app)
      .put(`/api/storage/upload/${encodeURIComponent(token)}`)
      .set("Content-Type", contentType)
      .serialize((data: unknown) => data as string)
      .send(payload);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, sizeBytes: payload.byteLength, sha256: expectedSha });
    expect(captured.ifNoneMatch).toBe("*");
    expect(captured.body?.equals(payload)).toBe(true);
  });

  it("returns 409 when replaying a token for an already-uploaded blob", async () => {
    const token = signUploadToken(createFlatBlobKey(), 60);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.startsWith("https://login.microsoftonline.com/")) {
        return Response.json({ access_token: "route-test-token", expires_in: 3600 });
      }
      return new Response(null, { status: 412 });
    }));

    const res = await request(app)
      .put(`/api/storage/upload/${encodeURIComponent(token)}`)
      .set("Content-Type", "text/plain")
      .send(Buffer.from("second-write", "utf8"));

    expect(res.status).toBe(409);
  });

  it("rejects invalid or tampered tokens with 403", async () => {
    const res = await request(app)
      .put("/api/storage/upload/invalid.token")
      .set("Content-Type", "application/json")
      .send(Buffer.from("{}", "utf8"));

    expect(res.status).toBe(403);
  });
});
