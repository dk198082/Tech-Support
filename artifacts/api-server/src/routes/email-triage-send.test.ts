import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  getItem: vi.fn(),
  getToken: vi.fn(),
  accept: vi.fn(),
  processInbound: vi.fn(),
}));

vi.mock("../lib/email-triage-store.js", () => ({
  ensureTriageTable: vi.fn(async () => undefined),
  listPendingTriageItems: vi.fn(async () => []),
  getTriageItemById: mocks.getItem,
  acceptTriageItem: mocks.accept,
  rejectTriageItem: vi.fn(),
}));

vi.mock("../lib/personal-email-triage-store.js", () => ({
  ensurePersonalTriageTable: vi.fn(async () => undefined),
  PersonalMailboxError: class PersonalMailboxError extends Error {},
  claimPersonalTriageItem: vi.fn(),
  finishPersonalTriageItem: vi.fn(),
  getPersonalMailboxConnection: vi.fn(),
  getPersonalTriageItem: vi.fn(),
  markPersonalMessageRead: vi.fn(),
  movePersonalMessageToDeleted: vi.fn(),
  releasePersonalTriageItem: vi.fn(),
  syncAndListPersonalTriage: vi.fn(),
  verifyPersonalMailboxAccess: vi.fn(),
}));

vi.mock("../lib/email-case-intake.js", () => ({
  processInboundEmail: mocks.processInbound,
  markEmailProcessed: vi.fn(),
}));

vi.mock("../lib/graph-client.js", () => ({
  getGraphToken: mocks.getToken,
  readGraphCredentials: vi.fn(() => ({ ok: false, missing: [] })),
  getMailboxUser: vi.fn(() => null),
  checkGraphHealth: vi.fn(async () => ({ status: "missing_credentials", error: null })),
  GRAPH_BASE: "https://graph.microsoft.com/v1.0",
}));

import app from "../app.js";

const pendingItem = {
  id: 7,
  graphMessageId: "graph-message-7",
  fromEmail: "customer@example.com",
  fromName: "Customer",
  subject: "Need help",
  receivedAt: "2026-08-19T10:00:00.000Z",
  bodyPreview: "Please help",
  bodyHtml: "<p>Please help</p>",
  hasAttachments: false,
  status: "pending" as const,
  caseId: null,
  createdAt: "2026-08-19T10:00:00.000Z",
};

describe("POST /api/email-triage/:id/send", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getItem.mockResolvedValue(pendingItem);
    mocks.getToken.mockResolvedValue("app-token");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("sends only through the server-selected support mailbox", async () => {
    const graphFetch = vi.fn(async () => new Response("", { status: 202 }));
    vi.stubGlobal("fetch", graphFetch);

    const response = await request(app)
      .post("/api/email-triage/7/send")
      .send({
        subject: "RE: Need help",
        body: "We are looking into this.",
        toEmail: "customer@example.com",
        senderEmail: "attacker@example.com",
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(graphFetch).toHaveBeenCalledWith(
      "https://graph.microsoft.com/v1.0/users/technicalsupport%40tiniusolsen.com/sendMail",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          message: {
            subject: "RE: Need help",
            body: { contentType: "Text", content: "We are looking into this." },
            toRecipients: [{ emailAddress: { address: "customer@example.com" } }],
          },
          saveToSentItems: true,
        }),
      }),
    );
  });

  it("returns actionable guidance when Microsoft blocks support mailbox sending", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      error: { code: "ErrorAccessDenied", message: "Access is denied." },
    }), { status: 403, headers: { "Content-Type": "application/json" } })));

    const response = await request(app)
      .post("/api/email-triage/7/send")
      .send({
        subject: "RE: Need help",
        body: "We are looking into this.",
        toEmail: "customer@example.com",
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      code: "support_mail_send_permission_required",
      error: expect.stringContaining("Mail.Send application permission"),
    });
    expect(response.body.error).not.toContain("ErrorAccessDenied");
  });

  it("rejects malformed sends before requesting Graph", async () => {
    const response = await request(app)
      .post("/api/email-triage/7/send")
      .send({ subject: "Missing recipient", body: "Body" });

    expect(response.status).toBe(400);
    expect(mocks.getToken).not.toHaveBeenCalled();
  });

  it("rejects comma-only recipients and partial path IDs", async () => {
    const malformedRecipients = await request(app)
      .post("/api/email-triage/7/send")
      .send({ subject: "Bad recipients", body: "Body", toEmail: "," });
    const partialId = await request(app)
      .post("/api/email-triage/7junk/send")
      .send({ subject: "RE: Need help", body: "Body", toEmail: "customer@example.com" });

    expect(malformedRecipients.status).toBe(400);
    expect(partialId.status).toBe(400);
    expect(mocks.getToken).not.toHaveBeenCalled();
  });

  it("does not send messages that are no longer pending triage", async () => {
    mocks.getItem.mockResolvedValue({ ...pendingItem, status: "accepted" });

    const response = await request(app)
      .post("/api/email-triage/7/send")
      .send({ subject: "RE: Need help", body: "Body", toEmail: "customer@example.com" });

    expect(response.status).toBe(409);
    expect(mocks.getToken).not.toHaveBeenCalled();
  });
});

describe("POST /api/email-triage/:id/create", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getItem.mockResolvedValue(pendingItem);
  });

  it("creates and accepts a case when the shared email intake succeeds", async () => {
    mocks.processInbound.mockResolvedValue({
      skipped: false,
      caseId: "CASE-SUPPORT-7",
      matchedAccount: "Technical Support (TO)",
      matchedContact: null,
      matchedAsset: null,
    });

    const response = await request(app)
      .post("/api/email-triage/7/create");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      ok: true,
      caseId: "CASE-SUPPORT-7",
      matchedAccount: "Technical Support (TO)",
      matchedContact: null,
      matchedAsset: null,
    });
    expect(mocks.processInbound).toHaveBeenCalledWith(expect.objectContaining({
      id: pendingItem.graphMessageId,
      subject: pendingItem.subject,
      fromEmail: pendingItem.fromEmail,
    }));
    expect(mocks.accept).toHaveBeenCalledWith(pendingItem.id, "CASE-SUPPORT-7");
  });
});