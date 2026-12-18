import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPool: vi.fn(),
  query: vi.fn(),
}));

vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: mocks.getPool,
}));

vi.mock("./graph-client.js", () => ({
  getGraphToken: vi.fn(),
  GRAPH_BASE: "https://graph.microsoft.test/v1.0",
}));

vi.mock("./logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn() },
}));

import { getGraphToken } from "./graph-client.js";
import { insertTriageItem, listPendingTriageItems, rejectTriageItem } from "./email-triage-store.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.query.mockResolvedValue({ rows: [] });
  vi.mocked(getGraphToken).mockResolvedValue(null);
  mocks.getPool.mockReturnValue({
    connect: async () => ({
      query: mocks.query,
      release: vi.fn(),
    }),
  });
});

describe("email-triage-store", () => {
  it("persists a content-focused preview instead of forwarding headers", async () => {
    await insertTriageItem({
      id: "shared-inbox-message",
      subject: "FW: Device needs help",
      body: `
        <p>Make case to: cases@example.com</p>
        <p>From: Customer &lt;customer@example.com&gt;</p>
        <p>To: Support &lt;cases@example.com&gt;</p>
        <p>The device will not boot. It shows a red light after the update.</p>
      `,
      from: "Forwarder",
      fromEmail: "forwarder@example.com",
      receivedAt: "2026-08-20T10:00:00.000Z",
      hasAttachments: false,
      attachments: [],
    });

    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO"),
      expect.arrayContaining([
        "shared-inbox-message",
        "The device will not boot. It shows a red light after the update.",
      ]),
    );
  });

  it("removes a pending item when it is no longer in the shared Outlook Inbox", async () => {
    const pendingRow = {
      id: 12,
      graph_message_id: "shared-deleted-message",
      from_email: "customer@example.com",
      from_name: "Customer",
      subject: "Deleted from Outlook",
      received_at: "2026-08-20T10:00:00.000Z",
      body_preview: "The device will not boot.",
      body_html: "<p>The device will not boot.</p>",
      has_attachments: false,
      status: "pending",
      case_id: null,
      created_at: "2026-08-20T10:00:00.000Z",
    };
    mocks.query
      .mockResolvedValueOnce({ rows: [pendingRow] })
      .mockResolvedValue({ rows: [] });
    vi.mocked(getGraphToken).mockResolvedValue("shared-token");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));

    const result = await listPendingTriageItems();

    expect(result).toEqual([]);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'rejected'"),
      ["shared-deleted-message"],
    );
    vi.unstubAllGlobals();
  });

  it("refreshes a stale attachment flag from the shared Outlook Inbox", async () => {
    const pendingRow = {
      id: 13,
      graph_message_id: "shared-attachment-message",
      from_email: "customer@example.com",
      from_name: "Customer",
      subject: "Attached diagnostic log",
      received_at: "2026-08-20T10:00:00.000Z",
      body_preview: "Please see the attached log.",
      body_html: "<p>Please see the attached log.</p>",
      has_attachments: false,
      is_read: false,
      status: "pending",
      case_id: null,
      created_at: "2026-08-20T10:00:00.000Z",
    };
    mocks.query.mockResolvedValue({ rows: [pendingRow] });
    vi.mocked(getGraphToken).mockResolvedValue("shared-token");
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: "shared-attachment-message", hasAttachments: true, isRead: true }),
    })));

    const result = await listPendingTriageItems();

    expect(result).toEqual([expect.objectContaining({ hasAttachments: true, isRead: true })]);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("SET has_attachments = $1, is_read = $2"),
      [true, true, "shared-attachment-message"],
    );
    vi.unstubAllGlobals();
  });

  it("keeps the shared inbox item pending when Outlook cannot delete it", async () => {
    vi.mocked(getGraphToken).mockResolvedValue(null);

    await expect(rejectTriageItem(12, "shared-message")).rejects.toThrow(
      "Microsoft could not delete this email",
    );
    expect(mocks.query).not.toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'rejected'"),
      expect.anything(),
    );
  });

  it("moves the shared Outlook message before hiding it in the cockpit", async () => {
    vi.mocked(getGraphToken).mockResolvedValue("shared-token");
    const fetchMock = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await rejectTriageItem(12, "message/with reserved chars");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://graph.microsoft.test/v1.0/users/technicalsupport%40tiniusolsen.com/messages/message%2Fwith%20reserved%20chars/move",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer shared-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ destinationId: "deleteditems" }),
      },
    );
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'rejected'"),
      [12],
    );
    vi.unstubAllGlobals();
  });
});