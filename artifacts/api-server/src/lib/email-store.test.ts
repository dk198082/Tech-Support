/**
 * Unit tests for GraphEmailProvider — normalization, deduplication, and
 * chronological ordering. Isolated from the route tests so vi.mock hoisting
 * doesn't interfere with named class imports.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GraphEmailProvider, normalizeGraphMessage } from "./email-store";
import { __resetStoreForTests, upsertAttachment } from "./email-attach-store.js";

vi.mock("./d365crm-db.js", () => ({ getD365CrmPool: () => null }));
beforeEach(async () => {
  __resetStoreForTests();
  for (const caseId of ["CASE-9000", "CASE-9001", "CASE-9002"]) {
    await upsertAttachment({
      caseId, graphMessageId: `anchor-${caseId}`, mailboxEmail: "agent@example.com",
      attachedBy: "agent", attachedAt: "2024-01-01T00:00:00Z",
      snapshot: { id: `anchor-${caseId}`, from: "Sender", fromEmail: "s@s.com",
        direction: "inbound", subject: `[${caseId}] Original`, body: "", timestamp: "2024-01-01T00:00:00Z", isRead: true,
        ...{ conversationId: `thread-${caseId}` } },
    });
  }
});

describe("rich case email bodies", () => {
  it("preserves complete native HTML including quoted replies", () => {
    const body = '<p style="font-weight:bold">Readable paragraphs</p><table><tr><td>Values</td></tr></table><blockquote>Earlier reply</blockquote>';
    expect(normalizeGraphMessage({ id: "html-message", body: { contentType: "HTML", content: body } }, "inbound").body).toBe(body);
  });

  it("follows Graph pages with HTML requested so earlier case emails are not omitted", async () => {
    const original = globalThis.fetch;
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Prefer")).toContain('outlook.body-content-type="html"');
      expect(new Headers(init?.headers).get("Prefer")).toContain('IdType="ImmutableId"');
      const address = String(url);
      const message = (id: string, date: string) => ({ id, from: { emailAddress: { address: "s@s.com" } }, subject: "[CASE-9000] Issue", receivedDateTime: date, body: { content: `<p>${id}</p>` } });
      return new Response(JSON.stringify(address.includes("SentItems") ? { value: [] }
        : address.includes("skiptoken") ? { value: [message("older", "2026-08-01T10:00:00Z")] }
        : { value: [message("newer", "2026-08-02T10:00:00Z")], "@odata.nextLink": "https://graph.microsoft.com/v1.0/users/agent%40example.com/mailFolders/inbox/messages?skiptoken=next" }), { status: 200 });
    });
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      const messages = await new GraphEmailProvider().listMessages("CASE-9000", "agent@example.com");
      expect(messages.map(message => message.id)).toEqual(["older", "newer"]);
      expect(messages[0].body).toBe("<p>older</p>");
      expect(fetchMock).toHaveBeenCalledTimes(7);
    } finally {
      globalThis.fetch = original;
    }
  });
});

// ---------------------------------------------------------------------------
// Mock graph-client so tests never make real HTTP/MSAL calls
// ---------------------------------------------------------------------------

vi.mock("./graph-client", () => ({
  readGraphCredentials: vi.fn(() => ({
    ok: false,
    missing: ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET", "GRAPH_MAILBOX_USER"],
  })),
  getGraphToken: vi.fn(async () => "fake-token"),
  getMailboxUser: vi.fn(() => "agent@example.com"),
  GRAPH_BASE: "https://graph.microsoft.com/v1.0",
  checkGraphHealth: vi.fn(async () => ({ status: "missing_credentials", error: null })),
}));

import * as graphClient from "./graph-client";

// ---------------------------------------------------------------------------
// Helpers — build a minimal Graph API message shape
// ---------------------------------------------------------------------------

function makeGraphMsg(overrides: {
  id: string;
  from?: string;
  fromAddr?: string;
  subject: string;
  receivedDateTime?: string | null;
  sentDateTime?: string | null;
  body?: string;
  isRead?: boolean;
  hasAttachments?: boolean;
}) {
  return {
    id: overrides.id,
    subject: overrides.subject,
    from: { emailAddress: { name: overrides.from ?? "Sender", address: overrides.fromAddr ?? "s@s.com" } },
    receivedDateTime: overrides.receivedDateTime ?? null,
    sentDateTime: overrides.sentDateTime ?? null,
    body: { content: overrides.body ?? "Body text" },
    isRead: overrides.isRead ?? false,
    hasAttachments: overrides.hasAttachments ?? false,
  };
}

function mockFetch(
  inboxItems: ReturnType<typeof makeGraphMsg>[],
  sentItems: ReturnType<typeof makeGraphMsg>[],
) {
  globalThis.fetch = vi.fn()
    .mockResolvedValueOnce({
      ok: true, json: async () => ({ value: inboxItems }),
    } as unknown as Response)
    .mockResolvedValueOnce({
      ok: true, json: async () => ({ value: sentItems }),
    } as unknown as Response)
    .mockImplementation(async () => new Response(JSON.stringify({ value: [] })));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const TEST_USER = "agent@example.com";

describe("GraphEmailProvider — deduplication", () => {
  afterEach(() => vi.restoreAllMocks());

  it("deduplicates a message that appears in both Inbox and SentItems", async () => {
    const sharedMsg = makeGraphMsg({
      id: "msg-overlap-1",
      subject: "[CASE-9001] Overlap",
      receivedDateTime: "2024-01-10T09:00:00Z",
    });
    mockFetch([sharedMsg], [sharedMsg]);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9001", TEST_USER);

    expect(msgs).toHaveLength(1);
    expect(msgs[0].id).toBe("msg-overlap-1");
  });

  it("keeps distinct messages from Inbox and SentItems", async () => {
    const inMsg = makeGraphMsg({ id: "in1", subject: "[CASE-9001] Inbound", receivedDateTime: "2024-01-10T08:00:00Z" });
    const outMsg = makeGraphMsg({ id: "out1", subject: "[CASE-9001] Outbound", sentDateTime: "2024-01-10T10:00:00Z" });
    mockFetch([inMsg], [outMsg]);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9001", TEST_USER);

    expect(msgs).toHaveLength(2);
    const ids = msgs.map(m => m.id);
    expect(ids).toContain("in1");
    expect(ids).toContain("out1");
  });
});

describe("GraphEmailProvider — timestamp normalization", () => {
  afterEach(() => vi.restoreAllMocks());

  it("uses receivedDateTime for inbound messages", async () => {
    const inMsg = makeGraphMsg({
      id: "in1", subject: "[CASE-9002] Inbound",
      receivedDateTime: "2024-03-01T08:00:00Z", sentDateTime: null,
    });
    mockFetch([inMsg], []);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9002", TEST_USER);

    expect(msgs).toHaveLength(1);
    expect(msgs[0].direction).toBe("inbound");
    // Timestamp must include the date from receivedDateTime (March 1, 2024)
    expect(msgs[0].timestamp).toContain("Mar");
  });

  it("uses sentDateTime for outbound messages", async () => {
    const outMsg = makeGraphMsg({
      id: "out1", subject: "[CASE-9002] Outbound",
      receivedDateTime: null, sentDateTime: "2024-03-01T10:30:00Z",
    });
    mockFetch([], [outMsg]);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9002", TEST_USER);

    expect(msgs).toHaveLength(1);
    expect(msgs[0].direction).toBe("outbound");
    expect(msgs[0].timestamp).toContain("Mar");
  });

  it("sorts chronologically by direction-appropriate timestamp", async () => {
    // inbound received at 08:00, outbound sent at 10:00 — should be inbound first
    const inMsg = makeGraphMsg({
      id: "in1", subject: "[CASE-9002] Inbound",
      receivedDateTime: "2024-03-01T08:00:00Z", sentDateTime: null,
    });
    const outMsg = makeGraphMsg({
      id: "out1", subject: "[CASE-9002] Outbound",
      receivedDateTime: null, sentDateTime: "2024-03-01T10:00:00Z",
    });
    mockFetch([inMsg], [outMsg]);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9002", TEST_USER);

    expect(msgs).toHaveLength(2);
    expect(msgs[0].direction).toBe("inbound");
    expect(msgs[1].direction).toBe("outbound");
  });

  it("does not leak __isoTime onto returned messages", async () => {
    const inMsg = makeGraphMsg({
      id: "in1", subject: "[CASE-9002] Inbound",
      receivedDateTime: "2024-03-01T08:00:00Z",
    });
    mockFetch([inMsg], []);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9002", TEST_USER);

    expect((msgs[0] as unknown as Record<string, unknown>)["__isoTime"]).toBeUndefined();
  });
});

describe("GraphEmailProvider — token and user guards", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns empty array when token is null", async () => {
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(null);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9003");
    expect(msgs).toEqual([]);
  });

  it("returns empty array when graph token is null (no credentials)", async () => {
    vi.mocked(graphClient.getGraphToken).mockResolvedValueOnce(null);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9004");
    expect(msgs).toEqual([]);
  });

  it("returns empty array (does not throw) when a folder fetch fails", async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 403 } as unknown as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ value: [] }) } as unknown as Response);

    const provider = new GraphEmailProvider();
    const msgs = await provider.listMessages("CASE-9005");
    expect(msgs).toEqual([]);
  });
});

describe("GraphEmailProvider — forwarded attachments", () => {
  afterEach(() => vi.restoreAllMocks());

  it("uploads forwarded files larger than Graph's simple-attachment limit before sending the draft", async () => {
    const graphToken = vi.mocked(graphClient.getGraphToken);
    graphToken.mockReset();
    graphToken.mockResolvedValue("fake-token");
    expect(await graphToken()).toBe("fake-token");
    const largeContent = Buffer.alloc((3 * 1024 * 1024) + 1, 1).toString("base64");
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/attachments/original-file")) {
        return {
          ok: true,
          json: async () => ({
            name: "machine-diagnostics.zip",
            contentType: "application/zip",
            contentBytes: largeContent,
          }),
        } as unknown as Response;
      }
      if (url.endsWith("/messages")) {
        return { ok: true, json: async () => ({ id: "draft-1" }) } as unknown as Response;
      }
      if (url.endsWith("/attachments/createUploadSession")) {
        return { ok: true, json: async () => ({ uploadUrl: "https://upload.example.test/session-1" }) } as unknown as Response;
      }
      if (url === "https://upload.example.test/session-1") {
        return { ok: true, status: 201 } as unknown as Response;
      }
      if (url.endsWith("/messages/draft-1/send")) {
        return { ok: true, status: 202 } as unknown as Response;
      }
      throw new Error(`Unexpected Graph request: ${url}`);
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const provider = new GraphEmailProvider();
    await provider.sendMessage("CASE-9006", {
      toEmail: "customer@example.com",
      subject: "FW: Diagnostics",
      body: "Forwarding the requested diagnostics.",
      senderEmail: TEST_USER,
      originalAttachments: [{
        sourceMessageId: "source-1",
        attachmentId: "original-file",
        name: "machine-diagnostics.zip",
        sourceMailboxEmail: "shared-support@example.com",
      }],
    });

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(expect.arrayContaining([
      expect.stringContaining("/users/shared-support%40example.com/messages/source-1/attachments/original-file"),
      expect.stringContaining("/messages/draft-1/attachments/createUploadSession"),
      "https://upload.example.test/session-1",
      expect.stringContaining("/messages/draft-1/send"),
    ]));
    expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain(
      expect.stringContaining("/sendMail"),
    );
  });

  it("discards a draft when its large attachment upload cannot start", async () => {
    vi.mocked(graphClient.getGraphToken).mockReset();
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("fake-token");
    const largeContent = Buffer.alloc((3 * 1024 * 1024) + 1, 1).toString("base64");
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/attachments/original-file")) {
        return {
          ok: true,
          json: async () => ({ name: "machine-diagnostics.zip", contentBytes: largeContent }),
        } as unknown as Response;
      }
      if (url.endsWith("/messages")) {
        return { ok: true, json: async () => ({ id: "draft-cleanup-1" }) } as unknown as Response;
      }
      if (url.endsWith("/attachments/createUploadSession")) {
        return { ok: false, status: 503, text: async () => "Service unavailable" } as unknown as Response;
      }
      if (url.endsWith("/messages/draft-cleanup-1") && init?.method === "DELETE") {
        return { ok: true, status: 204 } as unknown as Response;
      }
      throw new Error(`Unexpected Graph request: ${url}`);
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const provider = new GraphEmailProvider();
    await expect(provider.sendMessage("CASE-9007", {
      toEmail: "customer@example.com",
      subject: "FW: Diagnostics",
      body: "Forwarding the requested diagnostics.",
      senderEmail: TEST_USER,
      originalAttachments: [{ sourceMessageId: "source-1", attachmentId: "original-file" }],
    })).rejects.toThrow("Graph attachment upload session failed (503)");

    expect(fetchMock.mock.calls.some(([url, init]) =>
      String(url).endsWith("/messages/draft-cleanup-1") && (init as RequestInit | undefined)?.method === "DELETE",
    )).toBe(true);
  });
});
