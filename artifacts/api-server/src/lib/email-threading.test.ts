import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { GraphEmailProvider } from "./email-store.js";
import { __resetStoreForTests, upsertAttachment } from "./email-attach-store.js";

vi.mock("./d365crm-db.js", () => ({ getD365CrmPool: () => null }));
vi.mock("./graph-client.js", () => ({
  getGraphToken: async () => "fake-token", GRAPH_BASE: "https://graph.test/v1.0", readGraphCredentials: () => ({ ok: false, missing: [] }),
}));
const access = { accessToken: "fake-personal-token", graphOwner: "me", mailboxEmail: "agent@example.com" };
const input = { mailboxAccess: access, senderEmail: access.mailboxEmail, subject: "RE: [CASE-1069] Case - 1069 Installation", body: "Response", toEmail: "customer@example.com" };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
beforeEach(() => { __resetStoreForTests(); vi.clearAllMocks(); });
afterEach(() => vi.unstubAllGlobals());

describe("native Graph case replies", () => {
  it.each([
    { graphOwner: "me", mailboxEmail: "agent@example.com" },
    { graphOwner: "users/support%40example.com", mailboxEmail: "support@example.com" },
  ])("finds moved replies without a case subject in $mailboxEmail", async mailbox => {
    await upsertAttachment({
      caseId: "CASE-1069", graphMessageId: "parent", mailboxEmail: mailbox.mailboxEmail,
      attachedBy: "agent", attachedAt: "2026-10-12T12:00:00Z",
      snapshot: {
        id: "parent", from: "Customer", fromEmail: "customer@example.com", direction: "inbound",
        subject: "Original", body: "Original", timestamp: "2026-10-12T12:00:00Z",
        isRead: true, ...{ conversationId: "known-thread" },
      },
    });
    const request = vi.fn(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(`/${mailbox.graphOwner}/messages`)
        && parsed.searchParams.get("$filter")?.includes("conversationId")) {
        return json({ value: [
          { id: "moved-reply", subject: "Changed subject", conversationId: "known-thread",
            from: { emailAddress: { address: "customer@example.com" } },
            receivedDateTime: "2026-10-13T12:00:00Z", body: { content: "<p>Moved reply</p>" } },
          { id: "moved-sent", subject: "Changed subject", conversationId: "known-thread",
            from: { emailAddress: { address: mailbox.mailboxEmail } },
            sentDateTime: "2026-10-14T12:00:00Z", body: { content: "<p>Moved sent reply</p>" } },
          { id: "unsent", isDraft: true, conversationId: "known-thread", subject: "Draft" },
        ] });
      }
      return json({ value: [] });
    });
    vi.stubGlobal("fetch", request);
    const messages = await new GraphEmailProvider().listMessages("CASE-1069", mailbox.mailboxEmail,
      { ...mailbox, accessToken: "test" });
    expect(messages.map(message => [message.id, message.direction])).toEqual([
      ["moved-reply", "inbound"], ["moved-sent", "outbound"],
    ]);
    expect(messages[0]?.body).toBe("<p>Moved reply</p>");
  });
  it("does not delete the message after an ambiguous send result", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.endsWith("/send")) throw new Error("Connection dropped after dispatch");
      return json({ id: "draft", conversationId: "thread" }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(new GraphEmailProvider().sendMessage("CASE-1069", input)).rejects.toThrow("Check Sent Items before retrying");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/send"))).toHaveLength(1);
  });
  it("does not dispatch an email if its durable thread metadata cannot be saved", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "DELETE" ? new Response(null, { status: 204 }) : json({ id: "draft", conversationId: "thread" }, 201));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new GraphEmailProvider().sendMessage("CASE-1069", {
      ...input, onDraftPrepared: async () => { throw new Error("History unavailable"); },
    })).rejects.toThrow("History unavailable");
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/send"))).toBe(false);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  });
  it("creates an actual reply, preserves metadata before send, and never duplicates the case reference", async () => {
    const prepared = vi.fn();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/createReply")) return json({ id: "draft", conversationId: "same-thread", internetMessageId: "<sent@example.com>" }, 201);
      if (url.endsWith("/send")) { expect(prepared).toHaveBeenCalled(); return new Response(null, { status: 202 }); }
      if (init?.method === "PATCH") {
        expect(JSON.parse(String(init.body))).toMatchObject({ subject: "RE: [CASE-1069] Installation" });
        expect(JSON.parse(String(init.body))).not.toHaveProperty("internetMessageHeaders");
        return new Response(null, { status: 200 });
      }
      return json({ id: "draft", conversationId: "same-thread", internetMessageId: "<sent@example.com>" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const sent = await new GraphEmailProvider().sendMessage("CASE-1069", { ...input, replyToGraphMessageId: "original/id", onDraftPrepared: prepared });
    expect(String(fetchMock.mock.calls[0][0])).toContain("/me/messages/original%2Fid/createReply");
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/sendMail"))).toBe(false);
    expect(prepared).toHaveBeenCalledWith({ sourceGraphMessageId: "draft", conversationId: "same-thread", smtpMessageId: "<sent@example.com>" });
    expect(sent).toMatchObject({ subject: "RE: [CASE-1069] Installation", conversationId: "same-thread", sourceGraphMessageId: "draft" });
  });
  it("attaches simple files through the reply draft attachment endpoint, not message PATCH", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/createReply")) return json({ id: "draft", conversationId: "thread" }, 201);
      if (init?.method === "PATCH") {
        expect(JSON.parse(String(init.body))).not.toHaveProperty("attachments");
        return new Response(null, { status: 200 });
      }
      if (url.endsWith("/send")) return new Response(null, { status: 202 });
      return json({ id: "draft", conversationId: "thread" });
    });
    vi.stubGlobal("fetch", fetchMock);
    await new GraphEmailProvider().sendMessage("CASE-1069", {
      ...input, replyToGraphMessageId: "original",
      fileAttachments: [{ id: "file", name: "guide.pdf", contentBytes: "YWJj", contentType: "application/pdf", sizeBytes: 3 }],
    });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/draft/attachments"))).toHaveLength(1);
  });
  it("does not report a failed send or retry when accepted delivery's metadata lookup fails", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.endsWith("/messages")) return json({ id: "draft", conversationId: "new-thread" }, 201);
      if (url.endsWith("/send")) return new Response(null, { status: 202 });
      throw new Error("Metadata temporarily unavailable");
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(new GraphEmailProvider().sendMessage("CASE-1069", input)).resolves.toMatchObject({ conversationId: "new-thread" });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/send"))).toHaveLength(1);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });
});

describe("case history recovery", () => {
  it("finds replies by conversation when the customer has removed the case number", async () => {
    await upsertAttachment({
      caseId: "CASE-1069", graphMessageId: "parent", mailboxEmail: access.mailboxEmail, attachedBy: "agent",
      attachedAt: "2026-10-12T12:00:00Z", snapshot: {
        id: "parent", from: "Agent", fromEmail: access.mailboxEmail, direction: "outbound", timestamp: "2026-10-12T12:00:00Z",
        subject: "[CASE-1069] Installation", body: "Earlier message", isRead: true, conversationId: "thread",
      } as Parameters<typeof upsertAttachment>[0]["snapshot"],
    });
    const fetchMock = vi.fn(async (url: string) => {
      const query = new URL(url).searchParams.get("$filter") ?? "";
      return json({ value: query.includes("conversationId eq") && !url.includes("SentItems") ? [{
        id: "reply", subject: "Re: New details", conversationId: "thread", internetMessageId: "<reply@example.com>",
        from: { emailAddress: { address: "customer@example.com" } }, receivedDateTime: "2026-10-12T13:00:00Z",
        body: { content: "<p>Response</p><blockquote>Earlier email</blockquote>" },
      }] : [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const messages = await new GraphEmailProvider().listMessages("CASE-1069", access.mailboxEmail, access);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ id: "reply", subject: "Re: New details", body: "<p>Response</p><blockquote>Earlier email</blockquote>" });
  });
});
