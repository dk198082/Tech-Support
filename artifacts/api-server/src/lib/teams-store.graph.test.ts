import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GraphTeamsProvider, TeamsHistoryUnavailableError } from "./teams-store";
import * as graphClient from "./graph-client";
import { saveStoredTeamsThread } from "./teams-thread-store";

// ---------------------------------------------------------------------------
// Mock graph-client (no MSAL, no real HTTP) — delegated tokens are passed in
// directly, so getGraphToken can return null.
// ---------------------------------------------------------------------------

vi.mock("./graph-client", () => ({
  readGraphCredentials: vi.fn(() => ({
    ok: false,
    missing: ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET"],
  })),
  getGraphToken: vi.fn(async () => null),
  GRAPH_BASE: "https://graph.microsoft.com/v1.0",
  checkGraphHealth: vi.fn(async () => ({ status: "missing_credentials", error: null })),
  logger: { info: () => {}, warn: () => {}, error: () => {} },
}));

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";
const AGENT = "dana.agent@contoso.com";
const RECIPIENT = "colleague@contoso.com";

type FetchCall = { url: string; method: string; body?: unknown };

function jsonResponse(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("GraphTeamsProvider delegated first-time send (create → members → post)", () => {
  const calls: FetchCall[] = [];
  const realFetch = global.fetch;

  beforeEach(() => {
    calls.length = 0;
    global.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });

      // 1. chat search under /me/chats → no existing chat
      if (url.startsWith(`${GRAPH_BASE}/me/chats`)) {
        return jsonResponse(200, { value: [] });
      }
      // 2. group chat creation
      if (url === `${GRAPH_BASE}/chats` && method === "POST") {
        return jsonResponse(201, { id: "chat-123" });
      }
      // 3. member listing / add (ensureMember)
      if (url === `${GRAPH_BASE}/chats/chat-123/members` && method === "GET") {
        return jsonResponse(200, {
          value: [
            { id: "m1", displayName: "Dana Agent", email: AGENT },
            { id: "m2", displayName: "Colleague", email: RECIPIENT },
          ],
        });
      }
      if (url === `${GRAPH_BASE}/chats/chat-123/members` && method === "POST") {
        return jsonResponse(201, {});
      }
      // 4. message post
      if (url === `${GRAPH_BASE}/chats/chat-123/messages` && method === "POST") {
        return jsonResponse(201, {
          id: "msg-1",
          from: { user: { displayName: "Dana Agent" } },
          createdDateTime: new Date().toISOString(),
          body: { content: "hello team" },
        });
      }
      throw new Error(`Unexpected fetch in test: ${method} ${url}`);
    }) as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  it("creates the chat with BOTH the agent and the recipient, then posts the message", async () => {
    const provider = new GraphTeamsProvider();
    const msg = await provider.sendMessage(
      "CASE-7777",
      "hello team",
      AGENT,
      RECIPIENT,
      "Dana Agent",
      "delegated-token",
    );

    expect(msg.deliveredVia).toBe("teams");

    const create = calls.find(c => c.url === `${GRAPH_BASE}/chats` && c.method === "POST");
    expect(create).toBeDefined();
    const payload = create!.body as {
      chatType: string;
      members: Array<{ "user@odata.bind": string }>;
    };
    expect(payload.chatType).toBe("group");
    // Graph rejects single-member group chats — both participants required.
    expect(payload.members).toHaveLength(2);
    const binds = payload.members.map(m => m["user@odata.bind"]);
    expect(binds.some(b => b.includes(encodeURIComponent(AGENT)))).toBe(true);
    expect(binds.some(b => b.includes(encodeURIComponent(RECIPIENT)))).toBe(true);

    // The message is posted to the created chat, after creation.
    const postIdx = calls.findIndex(
      c => c.url === `${GRAPH_BASE}/chats/chat-123/messages` && c.method === "POST",
    );
    const createIdx = calls.indexOf(create!);
    expect(postIdx).toBeGreaterThan(createIdx);
    expect(calls[postIdx].body).toMatchObject({ body: { content: "hello team" } });
  });

  it("fails with a clear error (no create attempt) when no chat exists and no recipient is given", async () => {
    const provider = new GraphTeamsProvider();
    await expect(
      provider.sendMessage("CASE-8888", "hi", AGENT, undefined, "Dana Agent", "delegated-token"),
    ).rejects.toThrow(/loop in a colleague/i);
    // No POST /chats attempted with a single member.
    expect(calls.filter(c => c.url === `${GRAPH_BASE}/chats` && c.method === "POST")).toHaveLength(0);
  });

  it("reads return empty (no doomed create) when the chat does not exist yet", async () => {
    const provider = new GraphTeamsProvider();
    const messages = await provider.listMessages("CASE-9999", AGENT, "Dana Agent", "delegated-token");
    expect(messages).toEqual([]);
    expect(calls.filter(c => c.url === `${GRAPH_BASE}/chats` && c.method === "POST")).toHaveLength(0);
  });
});

describe("GraphTeamsProvider distinct case threads", () => {
  const realFetch = global.fetch;

  afterEach(() => {
    global.fetch = realFetch;
  });

  it("creates a separately labelled case chat and never exposes its Graph chat ID", async () => {
    global.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url === `${GRAPH_BASE}/chats` && method === "POST") {
        return jsonResponse(201, { id: "graph-chat-engineering" });
      }
      if (url === `${GRAPH_BASE}/chats/graph-chat-engineering/members`) {
        return jsonResponse(200, {
          value: [
            { id: "agent", displayName: "Dana Agent", email: AGENT },
            { id: "eng", displayName: "Engineering", email: RECIPIENT },
          ],
        });
      }
      if (url.startsWith(`${GRAPH_BASE}/chats/graph-chat-engineering/messages`)) {
        return jsonResponse(200, { value: [] });
      }
      throw new Error(`Unexpected fetch in test: ${method} ${url}`);
    }) as typeof fetch;

    const provider = new GraphTeamsProvider();
    const thread = await provider.createThread(
      "CASE-7788",
      "Engineering escalation",
      [RECIPIENT],
      AGENT,
      "Dana Agent",
      "delegated-token",
    );

    const createCall = vi.mocked(global.fetch).mock.calls.find(
      ([url, init]) => String(url) === `${GRAPH_BASE}/chats` && init?.method === "POST",
    );
    const body = JSON.parse(String((createCall?.[1] as RequestInit).body)) as { topic: string };
    expect(body.topic).toBe("[CASE-7788] · Engineering escalation");
    expect(thread).toMatchObject({
      id: expect.stringMatching(/^thread-/),
      label: "Engineering escalation",
      isLegacy: false,
    });
    expect(thread.id).not.toBe("graph-chat-engineering");
  });

  it("assigns opaque IDs to every additional discovered legacy chat", async () => {
    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith(`${GRAPH_BASE}/me/chats`)) {
        return jsonResponse(200, {
          value: [
            { id: "graph-chat-primary", topic: "[CASE-7799]", lastUpdatedDateTime: "2026-08-20T12:00:00Z" },
            { id: "graph-chat-secondary", topic: "CASE-7799", lastUpdatedDateTime: "2026-08-20T11:00:00Z" },
          ],
        });
      }
      if (url.includes("/members")) return jsonResponse(200, { value: [] });
      if (url.includes("/messages")) return jsonResponse(200, { value: [] });
      throw new Error(`Unexpected fetch in test: ${url}`);
    }) as typeof fetch;

    const provider = new GraphTeamsProvider();
    const threads = await provider.listThreads("CASE-7799", AGENT, "Dana Agent", "delegated-token");

    expect(threads).toHaveLength(2);
    expect(threads[0]?.id).toBe("legacy");
    expect(threads.map(thread => thread.id)).not.toContain("graph-chat-primary");
    expect(threads.map(thread => thread.id)).not.toContain("graph-chat-secondary");
    expect(threads[1]?.id).toMatch(/^thread-/);
  });
});

describe("GraphTeamsProvider cross-member history reads", () => {
  const realFetch = global.fetch;
  const CASE_ID = "CASE-CROSS-MEMBER";
  const THREAD_ID = "thread-cross-member";
  const CHAT_ID = "graph-chat-cross-member";
  const NON_MEMBER = "reader@contoso.com";

  beforeEach(async () => {
    vi.mocked(graphClient.getGraphToken).mockReset();
    await saveStoredTeamsThread({
      id: THREAD_ID,
      caseId: CASE_ID,
      chatId: CHAT_ID,
      label: "Engineering escalation",
      isLegacy: false,
    });
  });

  afterEach(() => {
    global.fetch = realFetch;
    vi.mocked(graphClient.getGraphToken).mockReset();
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(null);
  });

  it("uses app-only access for a stored chat when a non-member's delegated token is denied, with every page of history", async () => {
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("app-only-token");
    global.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const token = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (token === "Bearer delegated-reader-token") return jsonResponse(403, {});
      if (url === `${GRAPH_BASE}/chats/${CHAT_ID}/members`) {
        return jsonResponse(200, {
          value: [{ id: "member-1", displayName: "Case Owner", email: AGENT }],
        });
      }
      if (url.startsWith(`${GRAPH_BASE}/chats/${CHAT_ID}/messages?`)) {
        return jsonResponse(200, {
          value: [{
            id: "newest",
            messageType: "message",
            createdDateTime: "2026-08-20T12:01:00Z",
            from: { user: { displayName: "Case Owner", userPrincipalName: AGENT } },
            body: { content: "Newest update" },
          }],
          "@odata.nextLink": `${GRAPH_BASE}/next-page`,
        });
      }
      if (url === `${GRAPH_BASE}/next-page`) {
        return jsonResponse(200, {
          value: [{
            id: "oldest",
            messageType: "message",
            createdDateTime: "2026-08-20T12:00:00Z",
            from: { user: { displayName: "Case Owner", userPrincipalName: AGENT } },
            body: { content: "Original update" },
          }],
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const provider = new GraphTeamsProvider();
    const threads = await provider.listThreads(
      CASE_ID,
      NON_MEMBER,
      "Read-only agent",
      "delegated-reader-token",
    );
    const messages = await provider.listMessages(
      CASE_ID,
      NON_MEMBER,
      "Read-only agent",
      "delegated-reader-token",
      THREAD_ID,
    );

    expect(threads).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: THREAD_ID, canSend: false }),
    ]));
    expect(messages.map(message => message.body)).toEqual(["Original update", "Newest update"]);
    expect(vi.mocked(graphClient.getGraphToken)).toHaveBeenCalled();
  });

  it("reports denied history instead of pretending a stored discussion is empty", async () => {
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("app-only-token");
    global.fetch = vi.fn(async () => jsonResponse(403, {})) as typeof fetch;

    const provider = new GraphTeamsProvider();
    await expect(
      provider.listMessages(CASE_ID, NON_MEMBER, "Read-only agent", "delegated-reader-token", THREAD_ID),
    ).rejects.toBeInstanceOf(TeamsHistoryUnavailableError);
  });

  it("does not let a non-member post through the app-only history path", async () => {
    global.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const token = (init?.headers as Record<string, string> | undefined)?.Authorization;
      expect(token).toBe("Bearer delegated-reader-token");
      if (url === `${GRAPH_BASE}/chats/${CHAT_ID}/members`) {
        return jsonResponse(200, {
          value: [{ id: "member-1", displayName: "Case Owner", email: AGENT }],
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const provider = new GraphTeamsProvider();
    await expect(
      provider.sendMessage(
        CASE_ID,
        "Can I send?",
        NON_MEMBER,
        undefined,
        "Read-only agent",
        "delegated-reader-token",
        [],
        THREAD_ID,
      ),
    ).rejects.toThrow(/only its members can send/i);
  });

  it("does not use app-only access to discover an untracked legacy chat", async () => {
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("app-only-token");
    global.fetch = vi.fn(async () => {
      throw new Error("App-only discovery must not call Graph");
    }) as typeof fetch;

    const provider = new GraphTeamsProvider();
    await expect(
      provider.listThreads("CASE-NOT-STORED", NON_MEMBER, "Read-only agent"),
    ).resolves.toEqual([]);
    await expect(
      provider.listMessages("CASE-NOT-STORED", NON_MEMBER, "Read-only agent"),
    ).resolves.toEqual([]);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("rejects app-only thread creation before it reaches Graph", async () => {
    global.fetch = vi.fn() as typeof fetch;
    const provider = new GraphTeamsProvider();

    await expect(
      provider.createThread(CASE_ID, "New escalation", [RECIPIENT], AGENT, "Dana Agent"),
    ).rejects.toThrow(/connect your Microsoft account/i);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("does not let the legacy resolver create a chat with an app-only token", async () => {
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("app-only-token");
    global.fetch = vi.fn() as typeof fetch;
    const provider = new GraphTeamsProvider();

    await expect(
      provider.resolveChat("CASE-NOT-STORED", AGENT, undefined, [RECIPIENT]),
    ).rejects.toThrow(/connect your Microsoft account/i);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
