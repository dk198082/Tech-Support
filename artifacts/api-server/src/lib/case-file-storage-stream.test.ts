import { afterEach, expect, it, vi } from "vitest";
import { storeCaseFileStream } from "./case-file-storage.js";

afterEach(() => vi.unstubAllGlobals());

it.each(["complete", "truncated", "overflow", "storage-failure"])("bounds private streamed archival on %s", async outcome => {
  const expected = 6 * 1024 * 1024;
  let remaining = expected + (outcome === "truncated" ? -1 : outcome === "overflow" ? 1 : 0);
  let uploaded = 0;
  const cancel = vi.fn();
  const source = new ReadableStream<Uint8Array>({ pull(controller) {
    if (!remaining) return controller.close();
    const length = Math.min(64 * 1024, remaining);
    controller.enqueue(new Uint8Array(length));
    remaining -= length;
  }, cancel });
  vi.stubEnv("PRIVATE_OBJECT_DIR", "/test-bucket/private");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/signed-object-url")) return Response.json({ signed_url: "https://storage.test/private?secret=opaque" });
    expect(init?.redirect).toBe("error");
    expect((init as RequestInit & { duplex: string }).duplex).toBe("half");
    if (outcome === "storage-failure") throw new Error(`Failed to fetch ${url}`);
    const reader = (init!.body as unknown as ReadableStream<Uint8Array>).getReader();
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        expect(next.value.length).toBeLessThanOrEqual(64 * 1024);
        uploaded += next.value.length;
      }
    } finally { reader.releaseLock(); }
    return new Response(null, { status: 200 });
  }));
  try {
    const result = storeCaseFileStream("/objects/email-test", source, expected, "application/pdf");
    if (outcome === "complete") {
      await result;
      expect(uploaded).toBe(expected);
    } else {
      await expect(result).rejects.toThrow("Could not stream the email attachment into private storage");
      if (outcome === "storage-failure") expect(cancel).toHaveBeenCalled();
    }
  } finally { vi.unstubAllEnvs(); }
});

it("rejects an over-budget archive before signing or reading its contents", async () => {
  const cancel = vi.fn(), fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(storeCaseFileStream("/objects/email-test", new ReadableStream({ cancel }),
    150 * 1024 * 1024 + 1, "application/pdf")).rejects.toThrow(/bounded archive size/);
  expect(cancel).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});
