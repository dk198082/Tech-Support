import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getCase: vi.fn(),
  pool: vi.fn(),
  connection: vi.fn(),
}));

vi.mock("./case-store.js", () => ({ getCase: h.getCase }));
vi.mock("./d365crm-db.js", () => ({ getD365CrmPool: h.pool }));
vi.mock("./personal-email-triage-store.js", () => ({
  getPersonalMailboxConnection: h.connection,
  PersonalMailboxError: class extends Error {
    constructor(message: string, public code: string) { super(message); }
  },
}));
vi.mock("./support-mailbox.js", () => ({ getSupportMailboxEmail: () => "support@example.com" }));

import { listOutlookCaseReplySources } from "./outlook-reply-sources.js";

describe("listOutlookCaseReplySources", () => {
  const respondingAgent = { id: "agent-responder", email: "responder@example.com" } as Parameters<typeof listOutlookCaseReplySources>[0];

  beforeEach(() => {
    vi.resetAllMocks();
    h.getCase.mockResolvedValue({ id: "CASE-01069", owner: "creator@example.com" });
    h.connection.mockResolvedValue({ mailboxEmail: "responder@example.com", accessToken: "tok" });
  });

  it("allows a different responding agent to see all linked emails and marks another agent's personal mailbox as inaccessible", async () => {
    h.pool.mockReturnValue({
      query: vi.fn().mockResolvedValue({
        rows: [
          {
            graph_message_id: "msg-shared-1",
            mailbox_email: "support@example.com",
            attached_at: "2026-12-15T10:00:00Z",
            message_snapshot: {
              subject: "Load cell drift on H25KT",
              from: "Customer A",
              timestamp: "2026-12-15T09:55:00Z",
            },
          },
          {
            graph_message_id: "msg-creator-personal-2",
            mailbox_email: "creator@example.com",
            attached_at: "2026-12-15T09:00:00Z",
            message_snapshot: {
              subject: "Private follow-up to creator",
              from: "Customer A",
              timestamp: "2026-12-15T08:50:00Z",
            },
          },
          {
            graph_message_id: "msg-responder-personal-3",
            mailbox_email: "responder@example.com",
            attached_at: "2026-12-15T08:00:00Z",
            message_snapshot: {
              subject: "Direct note to responder",
              from: "Customer A",
              timestamp: "2026-12-15T07:50:00Z",
            },
          },
        ],
      }),
    });

    const result = await listOutlookCaseReplySources(respondingAgent, "CASE-01069");
    expect(result.caseId).toBe("CASE-01069");
    expect(result.sources).toHaveLength(3);

    // Shared support mailbox email is accessible to any authorized agent.
    expect(result.sources[0]).toMatchObject({
      messageId: "msg-shared-1",
      mailboxKind: "support",
      accessible: true,
      subject: "Load cell drift on H25KT",
    });

    // Creator's personal mailbox email is NOT accessible to the responding agent.
    expect(result.sources[1]).toMatchObject({
      messageId: "msg-creator-personal-2",
      mailboxKind: "other_personal",
      accessible: false,
    });
    expect(result.sources[1].inaccessibleReason).toContain("another agent's personal mailbox");

    // Responding agent's own personal mailbox email is accessible.
    expect(result.sources[2]).toMatchObject({
      messageId: "msg-responder-personal-3",
      mailboxKind: "personal",
      accessible: true,
    });
  });

  it("returns 404 when the case does not exist", async () => {
    h.getCase.mockResolvedValue(null);
    await expect(listOutlookCaseReplySources(respondingAgent, "CASE-MISSING")).rejects.toMatchObject({ status: 404 });
  });
});
