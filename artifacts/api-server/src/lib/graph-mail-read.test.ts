import { afterEach, describe, expect, it, vi } from "vitest";
import { readGraphMailJson } from "./graph-mail-read.js";

afterEach(() => vi.unstubAllGlobals());
describe("safe Graph mail reads", () => {
  it("retries truncated JSON without treating it as an empty mailbox", async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response('{"value":'))
      .mockResolvedValueOnce(new Response('{"value":[{"id":"reply"}]}'));
    vi.stubGlobal("fetch", request);
    expect(await readGraphMailJson("https://graph.microsoft.com/v1.0/me/messages", {}))
      .toEqual({ value: [{ id: "reply" }] });
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("fails explicitly after repeated malformed responses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { headers: { "request-id": "diagnostic-id" } })));
    await expect(readGraphMailJson("https://graph.microsoft.com/v1.0/me/messages", {}))
      .rejects.toThrow("invalid JSON twice");
  });
  it("does not retry denied access", async () => {
    const request = vi.fn(async () => new Response("", { status: 403 }));
    vi.stubGlobal("fetch", request);
    await expect(readGraphMailJson("https://graph.microsoft.com/v1.0/me/messages", {})).rejects.toThrow("403");
    expect(request).toHaveBeenCalledTimes(1);
  });
});
