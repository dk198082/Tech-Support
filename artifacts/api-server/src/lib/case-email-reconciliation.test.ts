import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { isMailboxContinuation, reconcileCaseEmailReplies } from "./case-email-reconciliation.js";
import type { AttachRecord } from "./email-attach-store.js";

type Cursor = {
  owner_key: string; mailbox_email: string; window_start: string;
  window_end: string | null; next_link: string | null; completed: boolean;
  covered_through: string | null; history_start: string | null; checked: number;
};
const h = vi.hoisted(() => ({
  records: [] as AttachRecord[], cursors: new Map<string, Cursor>(),
  owners: [] as { agentId: string; email: string }[],
  state: vi.fn(), token: vi.fn(), assign: vi.fn(), customer: vi.fn(), activity: vi.fn(), archive: vi.fn(),
  query: vi.fn(), release: vi.fn(), locked: true,
  evidence: [] as { mailbox_email: string }[],
}));
vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: () => ({ query: h.query, connect: async () => ({ query: h.query, release: h.release }) }),
}));
vi.mock("./microsoft-auth.js", () => ({
  listConnectedMicrosoftMailboxOwners: async () => h.owners, getDelegatedTokenState: h.state,
}));
vi.mock("./support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.com" }));
vi.mock("./graph-client.js", () => ({
  GRAPH_BASE: "https://graph.test/v1.0", getGraphToken: h.token, readGraphCredentials: () => ({ ok: false, missing: [] }),
}));
vi.mock("./case-store.js", () => ({
  getCase: async (id: string) => id === "CASE-1069" ? { id } : null,
  assignOwnerAfterCustomerReply: h.assign, recordCaseActivity: h.activity,
  assignCustomerAfterOutlookSend: h.customer,
}));
vi.mock("./case-email-attachment-store.js", () => ({ archiveGraphEmailAttachments: h.archive }));
vi.mock("./email-attach-store.js", () => ({
  getEmailLinkAnchors: async () => h.records.map(record => ({
    caseId: record.caseId, graphMessageId: record.graphMessageId,
    mailboxEmail: record.mailboxEmail, snapshot: record.snapshot,
  })),
  getAttachRecords: async () => [...h.records],
  upsertAttachment: async (record: Omit<AttachRecord, "id">) => {
    const found = h.records.find(saved => saved.caseId === record.caseId && saved.graphMessageId === record.graphMessageId);
    if (found) { Object.assign(found, record); return found; }
    const saved = { ...record, id: `saved-${h.records.length}` };
    h.records.push(saved);
    return saved;
  },
}));

const reply = {
  id: "reply", subject: "Changed subject", conversationId: "support-thread",
  internetMessageId: "<reply@customer.example>", isRead: true, isDraft: false,
  internetMessageHeaders: [{ name: "In-Reply-To", value: "<parent@support.example>" }],
  from: { emailAddress: { address: "customer@example.com" } },
};
const html = "<p>Customer response</p><blockquote>Complete older conversation</blockquote>";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const next = (owner: string, n: number) => `https://graph.test/v1.0/${owner}/messages?$skiptoken=${n}`;
const reconciled = async () => Boolean(await reconcileCaseEmailReplies());

beforeEach(() => {
  vi.clearAllMocks();
  h.cursors.clear();
  h.owners = [];
  h.locked = true;
  h.evidence = [];
  h.records = [{
    id: "saved-parent", caseId: "CASE-1069", graphMessageId: "parent", mailboxEmail: "support@example.com",
    attachedBy: "agent", attachedAt: "2026-10-12T12:00:00Z",
    snapshot: {
      id: "parent", from: "Support", fromEmail: "support@example.com", direction: "outbound",
      subject: "[CASE-1069] Installation", body: "<p>Instructions</p>", timestamp: "2026-10-12T12:00:00Z",
      isRead: true, conversationId: "support-thread", smtpMessageId: "<parent@support.example>",
      toRecipients: [{ address: "customer@example.com" }],
    } as AttachRecord["snapshot"],
  }];
  h.token.mockResolvedValue("app-token");
  h.state.mockResolvedValue({ status: "valid", token: { accessToken: "owner-token", email: "agent@example.com" } });
  h.assign.mockResolvedValue(null);
  h.activity.mockResolvedValue(undefined);
  h.archive.mockResolvedValue(undefined);
  let transactionRecords: AttachRecord[] | undefined;
  h.query.mockImplementation(async (sql: string, args: unknown[] = []) => {
    if (sql === "BEGIN") transactionRecords = structuredClone(h.records);
    if (sql === "ROLLBACK" && transactionRecords) h.records = transactionRecords;
    if (sql === "COMMIT" || sql === "ROLLBACK") transactionRecords = undefined;
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: h.locked }] };
    if (sql.startsWith("INSERT INTO crm.case_email_reconciliation")) {
      const [key, email, start] = args as string[];
      if (!h.cursors.has(key!)) h.cursors.set(key!, {
        owner_key: key!, mailbox_email: email!, window_start: start!,
        window_end: null, next_link: null, completed: false,
        covered_through: null, history_start: start!, checked: 0,
      });
      else if (!h.cursors.get(key!)!.history_start || h.cursors.get(key!)!.mailbox_email !== email) Object.assign(h.cursors.get(key!)!, {
        mailbox_email: email!, window_start: start!, history_start: start!, window_end: null, next_link: null,
        covered_through: null, completed: false,
      });
    } else if (sql.includes("SELECT DISTINCT lower(trim(e.mailbox_email))")) {
      return { rows: h.evidence };
    } else if (sql.startsWith("SELECT * FROM crm.case_email_reconciliation")) {
      const rows = [...h.cursors.values()].filter(cursor => !args.length || (args[0] as string[]).includes(cursor.owner_key))
        .sort((a, b) => a.checked - b.checked);
      return { rows: (args.length ? rows.slice(0, Number(args[1])) : rows).map(cursor => ({ ...cursor })) };
    } else if (sql.includes("count(*)")) {
      return { rows: [{ count: String([...h.cursors.values()].filter(cursor =>
        (args[0] as string[]).includes(cursor.owner_key) && (!cursor.completed || cursor.next_link
          || !cursor.covered_through || cursor.covered_through < String(args[1]))).length) }] };
    } else if (sql.startsWith("UPDATE crm.case_email_reconciliation")) {
      const cursor = h.cursors.get(String(args[0]))!;
      if (sql.includes("SET window_start")) {
        cursor.window_start = String(args[1]); cursor.window_end = null; cursor.next_link = null; cursor.completed = true;
        cursor.covered_through = String(args[2]);
      } else if (sql.includes("SET window_end")) {
        cursor.window_end = String(args[1]); cursor.next_link = String(args[2]);
      } else if (sql.includes("SET completed_at = NULL")) cursor.completed = false;
      else if (sql.includes("SET next_link = NULL")) cursor.next_link = null;
      else if (sql.includes("SET checked_at")) cursor.checked = Date.now();
    }
    return { rows: [] };
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("offline case reply reconciliation", () => {
  it.each(["support", "personal"])("hands off an Outlook customer send from the %s mailbox exactly once", async mode => {
    if (mode === "personal") h.owners = [{ agentId: "owner-agent", email: "agent@example.com" }];
    const email = mode === "personal" ? "agent@example.com" : "support@example.com";
    const sent = {
      ...reply, from: { emailAddress: { address: email } },
      conversationId: "support-thread", internetMessageId: "<outlook-send@example.com>",
      sentDateTime: "2026-10-13T12:00:00Z",
      toRecipients: [{ emailAddress: { address: "dummy-customer@example.test" } }],
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (mode === "personal" && !url.includes("/me/")) return json({ value: [] });
      return json(url.includes("/messages/reply?") ? {
        ...sent, body: { contentType: "html", content: html },
      } : { value: [sent] });
    }));
    await reconciled();
    expect(h.customer).toHaveBeenCalledWith("CASE-1069", sent.sentDateTime, expect.any(Object));
    expect(h.assign).not.toHaveBeenCalled();
    await reconciled();
    expect(h.customer).toHaveBeenCalledOnce();
  });

  it("rolls back the email receipt if its outgoing handoff cannot be saved, so catch-up can retry", async () => {
    const sent = {
      ...reply, from: { emailAddress: { address: "support@example.com" } },
      sentDateTime: "2026-10-13T12:00:00Z",
      toRecipients: [{ emailAddress: { address: "dummy-customer@example.test" } }],
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => json(
      url.includes("/messages/reply?") ? { ...sent, body: { content: html } } : { value: [sent] },
    )));
    h.customer.mockRejectedValueOnce(new Error("Temporary database failure"));
    expect(await reconciled()).toBe(false);
    expect(h.records).toHaveLength(1);
    expect(h.query.mock.calls.some(([sql]) => sql === "ROLLBACK")).toBe(true);
    h.customer.mockResolvedValue(null);
    expect(await reconciled()).toBe(true);
    expect(h.records).toHaveLength(2);
  });

  it("admits a read customer reply without an inbox request, preserving HTML/files and recording activity once", async () => {
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.headers).toMatchObject({ Authorization: "Bearer app-token" });
      if (url.includes("/messages/reply?")) return json({ ...reply,
        receivedDateTime: "2026-10-13T12:00:00Z", body: { contentType: "html", content: html },
        hasAttachments: true, attachments: [{ id: "file", name: "trace.pdf", size: 10, contentType: "application/pdf" }],
      });
      expect(url).not.toContain("isRead");
      return json({ value: [reply, { ...reply, id: "draft", isDraft: true },
        { ...reply, id: "unrelated", conversationId: "unrelated", internetMessageHeaders: [], internetMessageId: "<unrelated>" }] });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await reconciled()).toBe(true);
    expect(h.records.find(record => record.graphMessageId === "reply")?.snapshot).toMatchObject({
      body: html, attachments: [{ id: "file", name: "trace.pdf" }],
    });
    expect(h.assign).toHaveBeenCalledWith("CASE-1069", "customer@example.com", expect.any(Object));
    expect(h.activity).toHaveBeenCalledWith("CASE-1069", expect.any(Object));
    expect(h.archive).toHaveBeenCalledWith(expect.objectContaining({
      caseId: "CASE-1069", graphOwner: "users/support%40example.com", token: "app-token",
    }));
    expect(await reconciled()).toBe(true);
    expect(h.assign).toHaveBeenCalledOnce();
    expect(h.activity).toHaveBeenCalledOnce();
    expect(h.records).toHaveLength(2);
    expect(h.query.mock.calls.some(([sql]) => /triage|INSERT INTO crm\.techdesk_case\b/.test(sql))).toBe(false);
    expect(fetch.mock.calls.every(([, options]) => !options.method)).toBe(true);
  });

  it("uses only the verified owner's /me token, including cross-mailbox SMTP reply matches", async () => {
    h.owners = [{ agentId: "owner-agent", email: "agent@example.com" }];
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      if (!url.includes("/me/")) return json({ value: [] });
      expect(options.headers).toMatchObject({ Authorization: "Bearer owner-token" });
      return json(url.includes("/messages/reply?") ? {
        ...reply, conversationId: "personal-thread", body: { content: html },
      } : { value: [{ ...reply, conversationId: "personal-thread" }] });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await reconciled()).toBe(true);
    expect(h.state).toHaveBeenCalledWith("owner-agent");
    expect(h.records.find(record => record.graphMessageId === "reply")?.mailboxEmail).toBe("agent@example.com");
  });

  it.each(["none", "reconnect_required", "wrong_identity"])("never falls back to app-only personal access for %s", async status => {
    h.owners = [{ agentId: "owner-agent", email: "agent@example.com" }];
    h.state.mockResolvedValue(status === "wrong_identity"
      ? { status: "valid", token: { email: "other@example.com", accessToken: "other-token" } } : { status });
    const fetch = vi.fn(async (_url: string) => json({ value: [] }));
    vi.stubGlobal("fetch", fetch);
    expect(await reconciled()).toBe(false);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]![0]).toContain("/users/support%40example.com/");
  });

  it("bounds each pass and resumes durable paging before allowing closure", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-15T00:00:00Z"));
    const owner = "users/support%40example.com";
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ value: [], "@odata.nextLink": next(owner, 1) }))
      .mockResolvedValueOnce(json({ value: [], "@odata.nextLink": next(owner, 2) }))
      .mockResolvedValueOnce(json({ value: [] }))
      .mockResolvedValueOnce(json({ value: [] }));
    vi.stubGlobal("fetch", fetch);
    expect(await reconciled()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    const cursor = h.cursors.get("support")!;
    expect(cursor.next_link).toBe(next(owner, 2));
    const start = cursor.window_start;
    vi.setSystemTime(new Date("2026-10-15T00:01:00Z"));
    // Finishing yesterday's persisted window is not coverage of today's
    // closure decision; the following pass must scan the gap too.
    expect(await reconciled()).toBe(false);
    expect(fetch.mock.calls[2]![0]).toBe(next(owner, 2));
    expect(cursor.next_link).toBeNull();
    expect(new Date(cursor.window_start).getTime()).toBeGreaterThan(new Date(start).getTime());
    expect(await reconciled()).toBe(true);
  });

  it("retains its watermark after throttling and retries the failed page", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({}, 429)).mockResolvedValueOnce(json({ value: [] })));
    expect(await reconciled()).toBe(false);
    const start = h.cursors.get("support")!.window_start;
    expect(h.cursors.get("support")!.completed).toBe(false);
    expect(await reconciled()).toBe(true);
    expect(new Date(h.cursors.get("support")!.window_start).getTime()).toBeGreaterThan(new Date(start).getTime());
  });

  it("rolls back a failed activity update and never advances that page", async () => {
    h.activity.mockRejectedValueOnce(new Error("database unavailable"));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => json(url.includes("/messages/reply?")
      ? { ...reply, body: { content: html } } : { value: [reply] })));
    expect(await reconciled()).toBe(false);
    expect(h.query).toHaveBeenCalledWith("ROLLBACK");
    expect(h.cursors.get("support")!.completed).toBe(false);
    expect(h.records).toHaveLength(1);
    expect(await reconciled()).toBe(true);
    expect(h.records).toHaveLength(2);
    expect(h.query).toHaveBeenCalledWith("SELECT id FROM crm.techdesk_case WHERE id = $1 FOR UPDATE", ["CASE-1069"]);
  });

  it("coalesces concurrent scans and does not work when another server holds the lock", async () => {
    h.locked = false;
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const first = reconcileCaseEmailReplies();
    expect(reconcileCaseEmailReplies()).toBe(first);
    expect(await first).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("bootstraps all historical mail and invalidates the old seven-day checkpoint", async () => {
    h.cursors.set("support", {
      owner_key: "support", mailbox_email: "support@example.com",
      window_start: "2026-10-08T00:00:00Z", window_end: null, next_link: null,
      completed: true, covered_through: null, history_start: null, checked: 0,
    });
    const fetch = vi.fn(async (url: string) => {
      if (url.includes("/messages/reply?")) {
        return json({ ...reply, receivedDateTime: "2026-01-01T00:00:00Z", body: { content: html } });
      }
      if (!url.includes("$skiptoken")) {
        expect(decodeURIComponent(url)).toContain("lastModifiedDateTime ge 1970-01-01T00:00:00.000Z");
      }
      return json({ value: url.includes("$skiptoken") ? [] : [reply],
        "@odata.nextLink": next("users/support%40example.com", 1) });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await reconciled()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(h.records.find(record => record.graphMessageId === "reply")?.snapshot?.body).toBe(html);
    expect(h.cursors.get("support")!.history_start).toBe("1970-01-01T00:00:00.000Z");
  });

  it("keeps a disconnected owner's mailbox in the closure gate after token-row deletion", async () => {
    h.owners = [{ agentId: "owner-agent", email: "agent@example.com" }];
    vi.stubGlobal("fetch", vi.fn(async () => json({ value: [] })));
    expect(await reconciled()).toBe(true);
    h.owners = [];
    h.state.mockResolvedValue({ status: "none" });
    expect(await reconciled()).toBe(false);
    expect(h.state).toHaveBeenLastCalledWith("owner-agent");
    expect(h.cursors.get("agent:owner-agent")!.completed).toBe(false);
  });

  it("defers for open-case personal evidence predating installation when its owner is disconnected", async () => {
    h.evidence = [{ mailbox_email: "disconnected@example.com" }];
    const fetch = vi.fn(async () => json({ value: [] }));
    vi.stubGlobal("fetch", fetch);
    expect(await reconciled()).toBe(false);
    expect(fetch).toHaveBeenCalledOnce();
    expect(h.state).not.toHaveBeenCalled();
    expect(h.cursors.has("unavailable:disconnected@example.com")).toBe(true);
  });

  it("does not mark the old mailbox covered when an owner reconnects with a different address", async () => {
    h.owners = [{ agentId: "owner-agent", email: "agent@example.com" }];
    vi.stubGlobal("fetch", vi.fn(async () => json({ value: [] })));
    expect(await reconciled()).toBe(true);
    h.owners = [{ agentId: "owner-agent", email: "changed@example.com" }];
    h.state.mockResolvedValue({
      status: "valid", token: { email: "changed@example.com", accessToken: "changed-token" },
    });
    expect(await reconciled()).toBe(false);
    expect(h.cursors.has("unavailable:agent@example.com")).toBe(true);
    expect(h.cursors.get("agent:owner-agent")!.mailbox_email).toBe("changed@example.com");
  });

  it("does not treat another mailbox's recent completion as coverage for this closure decision", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-15T00:00:00Z"));
    h.owners = Array.from({ length: 10 }, (_, i) => ({ agentId: `owner-${i}`, email: `owner-${i}@example.com` }));
    h.state.mockImplementation(async (id: string) => ({
      status: "valid", token: { email: `${id}@example.com`, accessToken: "owner-token" },
    }));
    const fetch = vi.fn(async () => json({ value: [] }));
    vi.stubGlobal("fetch", fetch);
    expect(await reconciled()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(10);
    vi.setSystemTime(new Date("2026-10-15T00:01:00Z"));
    expect(await reconciled()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(20);
    const gate = h.query.mock.calls.filter(([sql]) => sql.includes("count(*)")).at(-1)!;
    expect(gate[0]).toContain("covered_through < $2::timestamptz");
    expect(gate[1][1]).toBe("2026-10-15T00:01:00.000Z");
  });
});

describe("continuation ownership", () => {
  it("accepts only the exact Graph origin and owner path", () => {
    expect(isMailboxContinuation(next("me", 1), "me")).toBe(true);
    expect(isMailboxContinuation(next("users/support@example.com", 1), "users/support%40example.com")).toBe(true);
    for (const url of [
      next("users/other", 1), "https://evil.example/v1.0/me/messages",
      "https://graph.test/v1.0/me/messages/../users/other/messages",
      "https://user:password@graph.test/v1.0/me/messages",
    ]) expect(isMailboxContinuation(url, "me")).toBe(false);
    expect(isMailboxContinuation(next("users/support%40example.com%2Fmessages", 1), "users/support%40example.com")).toBe(false);
  });
});
