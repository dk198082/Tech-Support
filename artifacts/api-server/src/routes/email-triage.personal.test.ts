import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";

const mocks = vi.hoisted(() => {
  class TestPersonalMailboxError extends Error {
    constructor(
      message: string,
      readonly code: "not_connected" | "reconnect_required" | "mail_permission_required" | "mailbox_unavailable",
    ) {
      super(message);
    }
  }
  return {
    PersonalMailboxError: TestPersonalMailboxError,
    syncAndList: vi.fn(),
    getItem: vi.fn(),
    claim: vi.fn(),
    finish: vi.fn(),
    release: vi.fn(),
    connection: vi.fn(),
    verifyAccess: vi.fn(),
    markRead: vi.fn(),
    moveToDeleted: vi.fn(),
    processInbound: vi.fn(),
  };
});

vi.mock("../lib/personal-email-triage-store.js", () => ({
  PersonalMailboxError: mocks.PersonalMailboxError,
  syncAndListPersonalTriage: mocks.syncAndList,
  getPersonalTriageItem: mocks.getItem,
  claimPersonalTriageItem: mocks.claim,
  finishPersonalTriageItem: mocks.finish,
  releasePersonalTriageItem: mocks.release,
  getPersonalMailboxConnection: mocks.connection,
  verifyPersonalMailboxAccess: mocks.verifyAccess,
  markPersonalMessageRead: mocks.markRead,
  movePersonalMessageToDeleted: mocks.moveToDeleted,
}));

vi.mock("../lib/email-case-intake.js", () => ({
  processInboundEmail: mocks.processInbound,
  markEmailProcessed: vi.fn(),
}));

vi.mock("../lib/email-triage-store.js", () => ({
  listPendingTriageItems: vi.fn(),
  getTriageItemById: vi.fn(),
  acceptTriageItem: vi.fn(),
  rejectTriageItem: vi.fn(),
}));

vi.mock("../lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import emailTriageRouter from "./email-triage.js";

const AGENT_A = "personal-mailbox-agent-a";
const AGENT_B = "personal-mailbox-agent-b";

const agentAItem = {
  id: 71,
  graphMessageId: "agent-a-message",
  fromEmail: "customer@example.com",
  fromName: "Customer",
  subject: "Printer needs help",
  receivedAt: "2026-08-19T10:00:00.000Z",
  bodyPreview: "The printer will not start.",
  bodyHtml: "<p>The printer will not start.</p>",
  hasAttachments: true,
  status: "pending" as const,
  caseId: null,
  createdAt: "2026-08-19T10:00:00.000Z",
};

function createTestApp() {
  const app = express();
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const agentId = req.header("x-test-agent");
    if (agentId) {
      (req as unknown as { user: { id: string } }).user = { id: agentId };
      req.isAuthenticated = function (
        this: Request,
      ): this is Request & { user: NonNullable<Request["user"]> } {
        return true;
      };
    } else {
      req.isAuthenticated = function (
        this: Request,
      ): this is Request & { user: NonNullable<Request["user"]> } {
        return false;
      };
    }
    next();
  });
  app.use("/api", emailTriageRouter);
  return app;
}

const app = createTestApp();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.connection.mockImplementation(async (agentId: string) => ({
    accessToken: `token-for-${agentId}`,
    mailboxEmail: `${agentId}@example.com`,
  }));
  mocks.finish.mockResolvedValue(undefined);
  mocks.release.mockResolvedValue(undefined);
  mocks.verifyAccess.mockResolvedValue(undefined);
  mocks.markRead.mockResolvedValue(undefined);
  mocks.moveToDeleted.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("personal email triage", () => {
  it("uses the authenticated agent identity to list only that agent's unread mailbox queue", async () => {
    mocks.syncAndList.mockImplementation(async (agentId: string) => ({
      mailboxEmail: `${agentId}@example.com`,
      items: agentId === AGENT_A
        ? [agentAItem]
        : [{ ...agentAItem, id: 72, graphMessageId: "agent-b-message", subject: "Agent B only" }],
    }));

    const response = await request(app)
      .get("/api/personal-email-triage")
      .set("x-test-agent", AGENT_A);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      mailboxEmail: `${AGENT_A}@example.com`,
      items: [expect.objectContaining({ id: agentAItem.id, graphMessageId: agentAItem.graphMessageId })],
    });
    expect(mocks.syncAndList).toHaveBeenCalledWith(AGENT_A);
    expect(response.body.items).not.toContainEqual(expect.objectContaining({ graphMessageId: "agent-b-message" }));
  });

  it("denies another agent both the queued email body and its destructive action", async () => {
    mocks.getItem.mockImplementation(async (agentId: string, id: number) =>
      agentId === AGENT_A && id === agentAItem.id ? agentAItem : null,
    );
    mocks.claim.mockResolvedValue(null);

    const body = await request(app)
      .get(`/api/personal-email-triage/${agentAItem.id}/body`)
      .set("x-test-agent", AGENT_B);
    const reject = await request(app)
      .post(`/api/personal-email-triage/${agentAItem.id}/reject`)
      .set("x-test-agent", AGENT_B);

    expect(body.status).toBe(404);
    expect(body.body).toEqual({ error: "Email not found" });
    expect(reject.status).toBe(409);
    expect(mocks.getItem).toHaveBeenCalledWith(AGENT_B, agentAItem.id);
    expect(mocks.claim).toHaveBeenCalledWith(AGENT_B, agentAItem.id);
    expect(mocks.moveToDeleted).not.toHaveBeenCalled();
    expect(mocks.processInbound).not.toHaveBeenCalled();
  });

  it("lists attachment metadata only for the authenticated owner's email", async () => {
    mocks.getItem.mockImplementation(async (agentId: string, id: number) =>
      agentId === AGENT_A && id === agentAItem.id ? agentAItem : null,
    );
    const graphFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        value: [{
          id: "attachment-1",
          name: "printer-log.pdf",
          size: 2048,
          contentType: "application/pdf",
          isInline: false,
        }],
      }),
    });
    vi.stubGlobal("fetch", graphFetch);

    const ownerResponse = await request(app)
      .get(`/api/personal-email-triage/${agentAItem.id}/attachments`)
      .set("x-test-agent", AGENT_A);
    const otherAgentResponse = await request(app)
      .get(`/api/personal-email-triage/${agentAItem.id}/attachments`)
      .set("x-test-agent", AGENT_B);

    expect(ownerResponse.status).toBe(200);
    expect(ownerResponse.body).toEqual({
      attachments: [{
        id: "attachment-1",
        name: "printer-log.pdf",
        sizeBytes: 2048,
        contentType: "application/pdf",
        isInline: false,
      }],
    });
    expect(otherAgentResponse.status).toBe(404);
    expect(graphFetch).toHaveBeenCalledTimes(1);
    expect(graphFetch.mock.calls[0][0]).toContain(`/me/messages/${agentAItem.graphMessageId}/attachments`);
  });

  it("does not claim, create, or move a message when Microsoft denies mailbox access", async () => {
    mocks.verifyAccess.mockRejectedValue(
      new mocks.PersonalMailboxError("Reconnect Microsoft and approve mailbox access.", "mail_permission_required"),
    );

    const createResponse = await request(app)
      .post(`/api/personal-email-triage/${agentAItem.id}/create`)
      .set("x-test-agent", AGENT_A);
    const rejectResponse = await request(app)
      .post(`/api/personal-email-triage/${agentAItem.id}/reject`)
      .set("x-test-agent", AGENT_A);

    expect(createResponse.status).toBe(409);
    expect(createResponse.body).toMatchObject({ code: "mail_permission_required" });
    expect(rejectResponse.status).toBe(409);
    expect(rejectResponse.body).toMatchObject({ code: "mail_permission_required" });
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.processInbound).not.toHaveBeenCalled();
    expect(mocks.moveToDeleted).not.toHaveBeenCalled();
  });

  it("probes consent before processing, creates one case during concurrent requests, and marks the owner's message read", async () => {
    let resolveIntake: ((value: {
      skipped: boolean;
      caseId: string;
      matchedAccount: string | null;
      matchedContact: string | null;
      matchedAsset: string | null;
    }) => void) | undefined;
    const intakePromise = new Promise<{
      skipped: boolean;
      caseId: string;
      matchedAccount: string | null;
      matchedContact: string | null;
      matchedAsset: string | null;
    }>(resolve => {
      resolveIntake = resolve;
    });

    let claimed = false;
    mocks.claim.mockImplementation(async (agentId: string, id: number) => {
      if (agentId !== AGENT_A || id !== agentAItem.id || claimed) return null;
      claimed = true;
      return agentAItem;
    });
    mocks.processInbound.mockReturnValue(intakePromise);

    const firstCreate = request(app)
      .post(`/api/personal-email-triage/${agentAItem.id}/create`)
      .set("x-test-agent", AGENT_A)
      .then(response => response);

    await vi.waitFor(() => expect(mocks.claim).toHaveBeenCalledTimes(1));

    const secondCreate = await request(app)
      .post(`/api/personal-email-triage/${agentAItem.id}/create`)
      .set("x-test-agent", AGENT_A);

    resolveIntake?.({
      skipped: false,
      caseId: "CASE-PERSONAL-71",
      matchedAccount: "Acme",
      matchedContact: null,
      matchedAsset: null,
    });
    const firstResponse = await firstCreate;

    expect(firstResponse.status).toBe(200);
    expect(firstResponse.body.caseId).toBe("CASE-PERSONAL-71");
    expect(secondCreate.status).toBe(409);
    expect(mocks.processInbound).toHaveBeenCalledTimes(1);
    expect(mocks.connection.mock.invocationCallOrder[0]).toBeLessThan(mocks.claim.mock.invocationCallOrder[0]);
    expect(mocks.verifyAccess.mock.invocationCallOrder[0]).toBeLessThan(mocks.claim.mock.invocationCallOrder[0]);
    expect(mocks.markRead).toHaveBeenCalledWith(`token-for-${AGENT_A}`, agentAItem.graphMessageId);
    expect(mocks.finish).toHaveBeenCalledWith(AGENT_A, agentAItem.id, "accepted", "CASE-PERSONAL-71");
  });

  it("moves a rejected message to Deleted Items with only its owner's delegated token", async () => {
    mocks.claim.mockImplementation(async (agentId: string, id: number) =>
      agentId === AGENT_A && id === agentAItem.id ? agentAItem : null,
    );

    const response = await request(app)
      .post(`/api/personal-email-triage/${agentAItem.id}/reject`)
      .set("x-test-agent", AGENT_A);

    expect(response.status).toBe(200);
    expect(mocks.connection).toHaveBeenCalledWith(AGENT_A);
    expect(mocks.moveToDeleted).toHaveBeenCalledWith(`token-for-${AGENT_A}`, agentAItem.graphMessageId);
    expect(mocks.finish).toHaveBeenCalledWith(AGENT_A, agentAItem.id, "rejected");
  });
});