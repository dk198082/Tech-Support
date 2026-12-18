import { afterEach, describe, expect, it, vi } from "vitest";
import { attachWorkspaceFiles, isWorkspaceTransfer, listWorkspaceAttachments, transferWorkspaceAttachments, previewWorkspaceAttachment,
  WORKSPACE_ATTACHMENT_LIMIT, WORKSPACE_SIMPLE_LIMIT, WORKSPACE_UPLOAD_CHUNK } from "./email-workspace-attachments.js";
import type { MailAuthority } from "./email-workspace-service.js";

const authority: MailAuthority = { userId: "agent", mode: "personal", mailboxEmail: "agent@example.test", graphOwner: "me", token: "test-delegated" };
const endpoint = "https://graph.microsoft.com/v1.0/me/messages/draft/attachments";
const file = { "@odata.type": "#microsoft.graph.fileAttachment", id: "file", name: "file.txt", contentType: "text/plain", size: 3, isInline: false };
afterEach(() => vi.unstubAllGlobals());

describe("Microsoft working-draft attachment transfer", () => {
  it.each([
    ["image/png", "89504e470d0a1a0a"],
    ["image/jpeg", "ffd8ffe000"],
    ["image/gif", Buffer.from("GIF89a").toString("hex")],
    ["image/webp", Buffer.from("RIFF1234WEBP").toString("hex")],
  ])("previews only verified %s bytes", async (contentType, hex) => {
    const bytes = Buffer.from(hex, "hex");
    const image = { ...file, contentType, size: bytes.length, isInline: true, contentId: "cid-image", contentBytes: bytes.toString("base64") };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ value: [image] })).mockResolvedValueOnce(Response.json(image)));
    const result = await previewWorkspaceAttachment(authority, "draft", file.id);
    expect(result).toEqual({ bytes, contentType });
  });
  it.each(["image/svg+xml", "text/html", "application/pdf", "image/bmp"])("refuses active or unsupported %s without reading bytes", async contentType => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ value: [{ ...file, contentType, isInline: true, contentId: "image" }] }));
    vi.stubGlobal("fetch", fetch);
    await expect(previewWorkspaceAttachment(authority, "draft", file.id)).rejects.toMatchObject({ status: 415 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects HTML masquerading as PNG and files missing from the resolved draft", async () => {
    const image = { ...file, contentType: "image/png", size: 100, isInline: true, contentId: "image", contentBytes: Buffer.from("<svg onload='alert(1)'/>").toString("base64") };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ value: [image] })).mockResolvedValueOnce(Response.json(image)));
    await expect(previewWorkspaceAttachment(authority, "draft", file.id)).rejects.toMatchObject({ status: 415 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ value: [image] })));
    await expect(previewWorkspaceAttachment(authority, "draft", "foreign-file")).rejects.toMatchObject({ status: 404 });
  });
  it("follows bounded same-draft pages using the verified delegated identity", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ value: [file], "@odata.nextLink": `${endpoint}?$skiptoken=next` }))
      .mockResolvedValueOnce(Response.json({ value: [{ ...file, id: "second" }] }));
    vi.stubGlobal("fetch", fetch);
    expect(await listWorkspaceAttachments(authority, "draft")).toHaveLength(2);
    expect(fetch.mock.calls[1]).toEqual([`${endpoint}?$skiptoken=next`, expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer test-delegated" }),
    })]);
  });
  it.each([
    "https://attacker.example/files", "https://graph.microsoft.com/v1.0/users/another/messages/draft/attachments?$skip=1",
    "https://graph.microsoft.com/v1.0/me/messages/other/attachments?$skip=1",
  ])("never follows an attachment continuation outside the owned draft: %s", async next => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ value: [file], "@odata.nextLink": next }));
    vi.stubGlobal("fetch", fetch);
    await expect(listWorkspaceAttachments(authority, "draft")).rejects.toThrow(/Outlook/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    [{ ...file, size: WORKSPACE_ATTACHMENT_LIMIT }, { ...file, id: "second" }],
    [{ ...file, size: -1 }], [{ ...file, size: "3" }],
    [{ ...file, isInline: true }], [{ ...file, isInline: true, contentId: "bad\r\nid" }],
    [file, file],
    Array.from({ length: 101 }, (_, id) => ({ ...file, id: String(id) })),
  ].map(files => ({ files })))("fails closed on invalid or over-budget metadata %#", async ({ files }) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ value: files })));
    await expect(listWorkspaceAttachments(authority, "draft")).rejects.toThrow(/Outlook/);
  });
  it.each(["!!!!", "YWJjZA=="])("rejects malformed or under-reported attachment bytes: %s", async contentBytes => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ value: [file] }))
      .mockResolvedValueOnce(Response.json({ ...file, contentBytes })));
    await expect(transferWorkspaceAttachments(authority, "draft")).rejects.toThrow(/Outlook/);
  });
  it("bounds actual response bytes even if Microsoft metadata understates them", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(" ".repeat(5 * 1024 * 1024 + 1))));
    await expect(listWorkspaceAttachments(authority, "draft")).rejects.toThrow(/Outlook/);
  });
  it("does not silently skip an attachment Microsoft cannot retrieve", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ value: [file] }))
      .mockResolvedValueOnce(new Response(null, { status: 404 })));
    await expect(transferWorkspaceAttachments(authority, "draft")).rejects.toThrow(/unavailable/);
  });
  it("accepts the aggregate budget exactly and rejects one byte more before fetching content", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ value: [
      { ...file, size: WORKSPACE_ATTACHMENT_LIMIT / 2 }, { ...file, id: "second", size: WORKSPACE_ATTACHMENT_LIMIT / 2 },
    ] }));
    vi.stubGlobal("fetch", fetch);
    const files = await transferWorkspaceAttachments(authority, "draft");
    expect(files.every(isWorkspaceTransfer)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(files)).not.toContain("contentBytes");
    fetch.mockResolvedValueOnce(Response.json({ value: [
      { ...file, size: WORKSPACE_ATTACHMENT_LIMIT / 2 }, { ...file, id: "second", size: WORKSPACE_ATTACHMENT_LIMIT / 2 + 1 },
    ] }));
    await expect(transferWorkspaceAttachments(authority, "draft")).rejects.toThrow(/150 MB/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("streams a large inline file through bounded, sequential, preauthenticated upload ranges", async () => {
    const size = WORKSPACE_SIMPLE_LIMIT + 7;
    let uploaded = 0;
    const report = vi.fn(async (progress: { fileBytes: number }) => {
      expect(progress.fileBytes).toBe(uploaded);
    });
    const fetch = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
      if (url === `${endpoint}?$select=id,name,contentType,size,isInline,contentId&$top=100`)
        return Response.json({ value: [{ ...file, size, isInline: true, contentId: "inline-image" }] });
      if (url === `${endpoint}/file/$value`) {
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-delegated");
        let remaining = size;
        return new Response(new ReadableStream({ pull(controller) {
          if (!remaining) return controller.close();
          const count = Math.min(remaining, 17003);
          controller.enqueue(new Uint8Array(count).fill(9)); remaining -= count;
        } }));
      }
      if (url.endsWith("/createUploadSession")) {
        expect(url).toContain("/me/messages/canonical/");
        expect(JSON.parse(String(init?.body)).AttachmentItem).toMatchObject({ size, isInline: true, contentId: "inline-image" });
        return Response.json({ uploadUrl: "https://outlook.office.com/upload?authtoken=opaque" }, { status: 201 });
      }
      expect(url).toBe("https://outlook.office.com/upload?authtoken=opaque");
      expect(init?.redirect).toBe("error");
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBeNull();
      const bytes = init?.body as Buffer;
      expect(bytes.length).toBeLessThanOrEqual(WORKSPACE_UPLOAD_CHUNK);
      expect(bytes.every(byte => byte === 9)).toBe(true);
      expect(headers.get("Content-Range")).toBe(`bytes ${uploaded}-${uploaded + bytes.length - 1}/${size}`);
      uploaded += bytes.length;
      return uploaded === size
        ? new Response(null, { status: 201, headers: { Location: "https://outlook.office.com/api/v2.0/Users('owner')/Messages('canonical')/Attachments('destination-file')" } })
        : Response.json({ nextExpectedRanges: [`${uploaded}-`] });
    });
    vi.stubGlobal("fetch", fetch);
    const files = await transferWorkspaceAttachments(authority, "draft", { check: async () => undefined, report });
    const result = await attachWorkspaceFiles(files, "test-delegated", "me", "canonical");
    expect(uploaded).toBe(size);
    expect(report.mock.calls.map(([p]) => p.fileBytes)).toEqual([
      0, ...Array.from({ length: Math.ceil(size / WORKSPACE_UPLOAD_CHUNK) }, (_, i) => Math.min((i + 1) * WORKSPACE_UPLOAD_CHUNK, size)),
    ]);
    expect(result).toEqual([expect.objectContaining({ id: "destination-file", sizeBytes: size, isInline: true, contentId: "inline-image" })]);
    expect(fetch.mock.calls.some(([url]) => url.includes("/users/"))).toBe(false);
  });
  it("transfers an aggregate of sub-limit files one at a time instead of embedding them in one request", async () => {
    const size = WORKSPACE_SIMPLE_LIMIT / 2;
    let active = false, posts = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("?$select=")) return Response.json({ value: [{ ...file, size }, { ...file, id: "second", size }] });
      if (url.endsWith("/$value")) {
        expect(active).toBe(false); active = true;
        return new Response(Buffer.alloc(size));
      }
      expect(url).toMatch(/\/canonical\/attachments$/);
      expect(init?.method).toBe("POST");
      expect(Buffer.from(JSON.parse(String(init?.body)).contentBytes, "base64")).toHaveLength(size);
      active = false;
      return Response.json({ ...JSON.parse(String(init?.body)), id: `destination-${++posts}` }, { status: 201 });
    }));
    const files = await transferWorkspaceAttachments(authority, "draft");
    expect(files.every(isWorkspaceTransfer)).toBe(true);
    expect(await attachWorkspaceFiles(files, "token", "me", "canonical")).toHaveLength(2);
    expect(posts).toBe(2);
  });
  it.each(["session", "range", "truncated", "overflow", "unacknowledged", "bad-host", "network"])(
    "never completes a transfer on %s failure and cancels the source stream", async failure => {
      const size = WORKSPACE_SIMPLE_LIMIT;
      const cancel = vi.fn();
      let remaining = failure === "truncated" ? size - 1 : failure === "overflow" ? size + 1 : size;
      const fetch = vi.fn(async (url: string): Promise<Response> => {
        if (url.includes("?$select=")) return Response.json({ value: [{ ...file, size }] });
        if (url.endsWith("/$value")) return new Response(new ReadableStream({ pull(controller) {
          if (!remaining) return controller.close();
          const count = Math.min(remaining, WORKSPACE_UPLOAD_CHUNK);
          controller.enqueue(new Uint8Array(count)); remaining -= count;
        }, cancel }));
        if (url.endsWith("/createUploadSession")) return failure === "session" ? new Response(null, { status: 503 }) :
          Response.json({ uploadUrl: failure === "bad-host" ? "https://attacker.test/upload" : "https://outlook.office.com/upload" });
        if (failure === "network") throw new Error("network interrupted");
        if (failure === "range") return new Response(null, { status: 503 });
        if (failure === "unacknowledged") return Response.json({ nextExpectedRanges: ["0-"] });
        const previous = fetch.mock.calls.filter(([address]) => address === "https://outlook.office.com/upload").length;
        return Response.json({ nextExpectedRanges: [`${previous * WORKSPACE_UPLOAD_CHUNK}-`] });
      });
      vi.stubGlobal("fetch", fetch);
      const files = await transferWorkspaceAttachments(authority, "draft");
      await expect(attachWorkspaceFiles(files, "token", "me", "canonical")).rejects.toThrow();
      expect(fetch.mock.calls.some(([url]) => url.endsWith("/send"))).toBe(false);
      if (["session", "range", "unacknowledged", "bad-host", "network"].includes(failure)) expect(cancel).toHaveBeenCalled();
    });
});
