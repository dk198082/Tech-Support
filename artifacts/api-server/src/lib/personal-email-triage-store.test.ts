import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPool: vi.fn(),
  getDelegatedTokenState: vi.fn(),
  query: vi.fn(),
}));

vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: mocks.getPool,
}));

vi.mock("./microsoft-auth.js", () => ({
  getDelegatedTokenState: mocks.getDelegatedTokenState,
}));

vi.mock("./graph-client.js", () => ({
  GRAPH_BASE: "https://graph.microsoft.test/v1.0",
}));

vi.mock("./logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  markPersonalMessageRead,
  movePersonalMessageToDeleted,
  syncAndListPersonalTriage,
  verifyPersonalMailboxAccess,
} from "./personal-email-triage-store.js";

const AGENT_A = "personal-mailbox-agent-a";

const storedRow = {
  id: 71,
  graph_message_id: "agent-a-message",
  from_email: "customer@example.com",
  from_name: "Customer",
  subject: "Printer needs help",
  received_at: "2026-08-19T10:00:00.000Z",
  body_preview: "The printer will not start.",
  body_html: "<p>The printer will not start.</p>",
  has_attachments: false,
  is_read: false,
  status: "pending",
  case_id: null,
  created_at: "2026-08-19T10:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDelegatedTokenState.mockImplementation(async (agentId: string) => ({
    status: "valid" as const,
    token: {
      accessToken: `token-for-${agentId}`,
      email: `${agentId}@example.com`,
      displayName: "Test Agent",
    },
  }));
  mocks.query.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT graph_message_id FROM crm.personal_email_triage_queue")) {
      return { rows: [{ graph_message_id: storedRow.graph_message_id }] };
    }
    if (sql.includes("SELECT * FROM crm.personal_email_triage_queue")) {
      return { rows: [storedRow] };
    }
    return { rows: [] };
  });
  mocks.getPool.mockReturnValue({
    connect: async () => ({
      query: mocks.query,
      release: vi.fn(),
    }),
  });
});

describe("personal-email-triage-store", () => {
  it("uses metadata for known unread messages instead of downloading their bodies again", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          value: [{
            id: "agent-a-message",
            subject: "Printer needs help",
            from: { emailAddress: { address: "customer@example.com", name: "Customer" } },
            receivedDateTime: "2026-08-19T10:00:00.000Z",
            hasAttachments: false,
            isRead: false,
          }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "agent-a-message", hasAttachments: false, isRead: false }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncAndListPersonalTriage(AGENT_A);

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/me/mailFolders/inbox/messages?$filter=isRead eq false"),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer token-for-${AGENT_A}` }),
      }),
    );
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE owner_agent_id = $1 AND status = 'pending'"),
      [AGENT_A],
    );
    expect(result).toEqual({
      mailboxEmail: `${AGENT_A}@example.com`,
      items: [expect.objectContaining({ id: storedRow.id, graphMessageId: storedRow.graph_message_id })],
    });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain(
      expect.stringContaining(`/me/mailFolders/inbox/messages/${storedRow.graph_message_id}?$select=`),
    );
    expect(mocks.query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO"))).toBe(false);

    vi.unstubAllGlobals();
  });

  it("stores only metadata when an unread personal message is newly discovered", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          value: [{
            id: "new-personal-message",
            subject: "New request",
            from: { emailAddress: { address: "new@example.com", name: "New customer" } },
            receivedDateTime: "2026-08-20T10:00:00.000Z",
            hasAttachments: true,
            isRead: false,
            bodyPreview: "New body preview.",
          }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "agent-a-message", hasAttachments: false, isRead: false }),
      });
    vi.stubGlobal("fetch", fetchMock);

    await syncAndListPersonalTriage(AGENT_A);

    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/me/mailFolders/inbox/messages/new-personal-message?$select="),
      expect.anything(),
    );
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO"),
      expect.arrayContaining(["new-personal-message", "New body preview.", ""]),
    );

    vi.unstubAllGlobals();
  });

  it("uses delegated Mail.ReadWrite mutations to mark read and move only the selected message to Deleted Items", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await markPersonalMessageRead("token-for-agent-a", "message/with reserved chars");
    await movePersonalMessageToDeleted("token-for-agent-a", "message/with reserved chars");

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://graph.microsoft.test/v1.0/me/messages/message%2Fwith%20reserved%20chars",
      {
        method: "PATCH",
        headers: {
          Authorization: "Bearer token-for-agent-a",
          "Content-Type": "application/json",
          Prefer: 'IdType="ImmutableId"',
        },
        body: JSON.stringify({ isRead: true }),
      },
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://graph.microsoft.test/v1.0/me/messages/message%2Fwith%20reserved%20chars/move",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-for-agent-a",
          "Content-Type": "application/json",
          Prefer: 'IdType="ImmutableId"',
        },
        body: JSON.stringify({ destinationId: "deleteditems" }),
      },
    );

    vi.unstubAllGlobals();
  });

  it("removes a pending personal item when it was deleted from the Outlook Inbox", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ value: [] }),
      })
      .mockResolvedValueOnce({ ok: false, status: 404 });
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncAndListPersonalTriage(AGENT_A);

    expect(result.items).toEqual([]);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'rejected'"),
      [AGENT_A, storedRow.graph_message_id],
    );

    vi.unstubAllGlobals();
  });

  it("keeps a personal email queued but persists Outlook's current read state", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ value: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: storedRow.graph_message_id, hasAttachments: true, isRead: true }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncAndListPersonalTriage(AGENT_A);

    expect(result.items).toEqual([expect.objectContaining({
      graphMessageId: storedRow.graph_message_id,
      hasAttachments: true,
      isRead: true,
    })]);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("SET has_attachments = $1, is_read = $2"),
      [true, true, AGENT_A, storedRow.graph_message_id],
    );

    vi.unstubAllGlobals();
  });

  it("probes delegated mailbox access and treats revoked Mail.ReadWrite consent as an action-blocking error", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 403,
      text: async () => "Access is denied",
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifyPersonalMailboxAccess("token-for-agent-a")).rejects.toMatchObject({
      code: "mail_permission_required",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://graph.microsoft.test/v1.0/me/mailFolders/inbox?$select=id",
      {
        headers: {
          Authorization: "Bearer token-for-agent-a",
          "Content-Type": "application/json",
          Prefer: 'IdType="ImmutableId"',
        },
      },
    );

    vi.unstubAllGlobals();
  });
});