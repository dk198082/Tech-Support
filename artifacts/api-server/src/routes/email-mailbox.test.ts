import { beforeEach, describe, expect, it, vi } from "vitest";
import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";

const mocks = vi.hoisted(() => {
  class TestPersonalMailboxError extends Error {
    constructor(message: string, readonly code: "not_connected" | "reconnect_required" | "mail_permission_required" | "mailbox_unavailable") {
      super(message);
    }
  }
  return {
    PersonalMailboxError: TestPersonalMailboxError,
    connection: vi.fn(),
    verify: vi.fn(),
    supportToken: vi.fn(),
    supportTriage: vi.fn(),
    personalTriage: vi.fn(),
    supportCases: vi.fn(),
    personalCases: vi.fn(),
    attachedCases: vi.fn(),
    replyCases: vi.fn().mockResolvedValue(new Map()),
    history: vi.fn().mockResolvedValue({ caseHistorySaved: true }),
    analyzeInbound: vi.fn(),
    processInbound: vi.fn(),
    prepareLogos: vi.fn(),
    deliverDraft: vi.fn(),
  };
});
vi.mock("../lib/signature-images.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../lib/signature-images.js")>();
  return { ...actual, prepareSignatureImages: mocks.prepareLogos };
});
vi.mock("../lib/email-workspace-service.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../lib/email-workspace-service.js")>();
  return { ...actual, withWorkspaceDraftDelivery: mocks.deliverDraft };
});

vi.mock("../lib/personal-email-triage-store.js", () => ({
  PersonalMailboxError: mocks.PersonalMailboxError,
  getPersonalMailboxConnection: mocks.connection,
  verifyPersonalMailboxAccess: mocks.verify,
  getPendingPersonalTriageIdsByGraphIds: mocks.personalTriage,
  getPersonalTriageCaseIdsByGraphIds: mocks.personalCases,
  // Remaining exports are required while the complete triage router loads.
  claimPersonalTriageItem: vi.fn(), finishPersonalTriageItem: vi.fn(), getPersonalTriageItem: vi.fn(),
  loadPersonalTriageBody: vi.fn(), markPersonalMessageRead: vi.fn(), movePersonalMessageToDeleted: vi.fn(),
  releasePersonalTriageItem: vi.fn(), syncAndListPersonalTriage: vi.fn(),
}));
vi.mock("../lib/email-triage-store.js", () => ({
  getPendingTriageIdsByGraphIds: mocks.supportTriage,
  getTriageCaseIdsByGraphIds: mocks.supportCases,
  listPendingTriageItems: vi.fn(), getTriageItemById: vi.fn(), acceptTriageItem: vi.fn(), rejectTriageItem: vi.fn(),
}));
vi.mock("../lib/email-attach-store.js", () => ({
  getAttachedCaseIdsByGraphIds: mocks.attachedCases,
}));
vi.mock("../lib/case-email-links.js", () => ({ linkMailboxCaseEmails: mocks.replyCases }));
vi.mock("../lib/case-email-history.js", () => ({ sendWithSharedCaseHistory: mocks.history }));
vi.mock("../lib/email-case-intake.js", () => ({
  analyzeInboundEmail: mocks.analyzeInbound,
  processInboundEmail: mocks.processInbound,
  markEmailProcessed: vi.fn(),
}));
vi.mock("../lib/graph-client.js", () => ({
  getGraphToken: mocks.supportToken,
  GRAPH_BASE: "https://graph.test/v1.0",
}));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/teams-subscriptions.js", () => ({ getLastPersonalMailboxActivity: vi.fn() }));

import emailTriageRouter from "./email-triage.js";

function appForMailboxTests() {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const agentId = req.header("x-test-agent");
    if (agentId) {
      (req as unknown as { user: { id: string } }).user = { id: agentId };
      req.isAuthenticated = (() => true) as Request["isAuthenticated"];
    } else {
      req.isAuthenticated = (() => false) as Request["isAuthenticated"];
    }
    next();
  });
  app.use("/api", emailTriageRouter);
  return app;
}

const app = appForMailboxTests();
const message = {
  id: "graph-1",
  from: { emailAddress: { address: "customer@example.test", name: "Customer" } },
  subject: "Need help",
  receivedDateTime: "2026-08-20T10:00:00.000Z",
  bodyPreview: "A short preview only",
  hasAttachments: false,
  isRead: false,
  // A provider returning body must not cause it to leak through list output.
  body: { content: "<p>full private body</p>" },
};

beforeEach(async () => {
  vi.clearAllMocks();
  const actual = await vi.importActual<typeof import("../lib/signature-images.js")>("../lib/signature-images.js");
  mocks.prepareLogos.mockImplementation(actual.prepareSignatureImages);
  const draftService = await vi.importActual<typeof import("../lib/email-workspace-service.js")>("../lib/email-workspace-service.js");
  mocks.deliverDraft.mockImplementation(draftService.withWorkspaceDraftDelivery);
  mocks.supportToken.mockResolvedValue("support-token");
  mocks.connection.mockImplementation(async (agentId: string) => ({
    accessToken: `delegated-${agentId}`,
    mailboxEmail: `${agentId}@example.test`,
  }));
  mocks.verify.mockResolvedValue(undefined);
  mocks.supportTriage.mockResolvedValue(new Map([["graph-1", 42]]));
  mocks.personalTriage.mockResolvedValue(new Map([["graph-1", 77]]));
  mocks.supportCases.mockResolvedValue(new Map());
  mocks.personalCases.mockResolvedValue(new Map());
  mocks.attachedCases.mockResolvedValue(new Map());
  mocks.analyzeInbound.mockResolvedValue({
    title: "Need help",
    accountId: "account-1",
    contactId: null,
    assetId: null,
    priority: "MEDIUM",
    category: "Hardware",
    description: "Reviewed summary",
    matchedAccount: "Example Customer",
    matchedContact: null,
    matchedAsset: null,
  });
  mocks.processInbound.mockResolvedValue({
    emailId: "personal:agent-b:graph-1",
    caseId: "CASE-READ-1",
    skipped: false,
    matchedAccount: "Example Customer",
    matchedContact: null,
    matchedAsset: null,
  });
});

describe("mailbox API", () => {
  it("rejects conflicting source and reply IDs before contacting Microsoft", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await request(app).post("/api/mailbox/send?mode=personal").set("x-test-agent", "agent-b").send({
      subject: "RE: Help", body: "Response", toEmail: "customer@example.test", replyToMessageId: "different", sourceMessageId: "graph-1",
    }).expect(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(["personal", "support"])("shows an automatically admitted reply's durable case badge in %s", async mode => {
    mocks.replyCases.mockResolvedValueOnce(new Map([["graph-1", "CASE-1069"]]));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ value: [message] }), { status: 200 })));
    const response = await request(app).get(`/api/mailbox/messages?mode=${mode}&folder=inbox`).set("x-test-agent", "agent-b").expect(200);
    expect(response.body.items[0].associatedCaseId).toBe("CASE-1069");
  });
  it.each(["personal", "support"])("saves a %s inbox reply to shared history before returning delivery status", async mode => {
    mocks.attachedCases.mockResolvedValue(new Map([["graph-1", "CASE-1069"]]));
    mocks.history.mockResolvedValueOnce({ caseHistorySaved: false });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "graph-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await request(app).post(`/api/mailbox/send?mode=${mode}`).set("x-test-agent", "agent-b").send({
      subject: "RE: Installation", body: "Response", toEmail: "customer@example.test",
      sourceMessageId: "graph-1", replyToMessageId: "graph-1",
    }).expect(200);
    expect(response.body.caseHistorySaved).toBe(false);
    expect(mocks.history).toHaveBeenCalledWith("CASE-1069", expect.objectContaining({
      replyToGraphMessageId: "graph-1", mailboxAccess: expect.objectContaining({
        graphOwner: mode === "personal" ? "me" : expect.stringContaining("users/"),
      }),
    }), "agent-b", expect.anything());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("uses native Outlook replies rather than sendMail for emails not yet associated with a case", async () => {
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/send")
      ? new Response(null, { status: 202 }) : new Response(JSON.stringify({ id: "draft" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await request(app).post("/api/mailbox/send?mode=personal").set("x-test-agent", "agent-b").send({
      subject: "RE: Help", body: "Response", toEmail: "customer@example.test", replyToMessageId: "graph-1",
    }).expect(200);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/me/messages/graph-1/createReply");
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/sendMail"))).toBe(false);
  });
  it("does not expose the retired personal folder intake endpoint", async () => {
    const response = await request(app)
      .post("/api/personal-folder-intake")
      .set("x-test-agent", "agent-a")
      .send({ enabled: true, folder: "any-folder" });

    expect(response.status).toBe(404);
  });
  it("fetches the five server-approved well-known folders and checks Inbox children", async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes("/childFolders?")
        ? { value: [] }
        : {
            displayName: url.includes("/inbox?") ? "Inbox" : "Folder",
            unreadItemCount: 1,
            totalItemCount: 2,
          },
    ), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await request(app).get("/api/mailbox/folders?mode=support");
    expect(response.status).toBe(200);
    expect(response.body.folders.map((folder: { id: string }) => folder.id))
      .toEqual(["inbox", "drafts", "sentitems", "archive", "deleteditems"]);
    const calls = fetchMock.mock.calls as unknown as Array<[string]>;
    expect(calls).toHaveLength(7);
    expect(calls.slice(0, 5).every(([url]) => /\/mailFolders\/(inbox|drafts|sentitems|archive|deleteditems)\?/.test(url))).toBe(true);
    expect(calls[5]?.[0]).toContain("/mailFolders?");
    expect(calls[6]?.[0]).toContain("/mailFolders/inbox/childFolders?");
  });

  it("adds nested support Inbox folders with opaque references and parent relationships", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/mailFolders/inbox/childFolders?")) {
        return new Response(JSON.stringify({
          value: [{
            id: "graph-secret-escalations",
            displayName: "Escalations",
            unreadItemCount: 3,
            totalItemCount: 8,
            childFolderCount: 1,
          }],
        }), { status: 200 });
      }
      if (url.includes("/mailFolders/graph-secret-escalations/childFolders?")) {
        return new Response(JSON.stringify({
          value: [{
            id: "graph-secret-critical",
            displayName: "Critical",
            unreadItemCount: 1,
            totalItemCount: 2,
            childFolderCount: 0,
          }],
        }), { status: 200 });
      }
      if (url.includes("/mailFolders/graph-secret-critical/messages")) {
        return new Response(JSON.stringify({ value: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        displayName: url.includes("/inbox?") ? "Inbox" : "Folder",
        unreadItemCount: 1,
        totalItemCount: 2,
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const foldersResponse = await request(app).get("/api/mailbox/folders?mode=support");
    expect(foldersResponse.status).toBe(200);
    const escalations = foldersResponse.body.folders.find((folder: { displayName: string }) => folder.displayName === "Escalations");
    const critical = foldersResponse.body.folders.find((folder: { displayName: string }) => folder.displayName === "Critical");
    expect(escalations).toMatchObject({ parentId: "inbox", unreadItemCount: 3 });
    expect(escalations.id).not.toContain("graph-secret-escalations");
    expect(critical).toMatchObject({ parentId: escalations.id, unreadItemCount: 1 });
    expect(critical.id).not.toContain("graph-secret-critical");

    const messagesResponse = await request(app)
      .get(`/api/mailbox/messages?mode=support&folder=${encodeURIComponent(critical.id)}&days=30`);
    expect(messagesResponse.status).toBe(200);
    expect(fetchMock.mock.calls.some(([url]) =>
      String(url).includes("/mailFolders/graph-secret-critical/messages")
    )).toBe(true);
  });

  it("adds custom support folders returned at the mailbox root", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/mailFolders?$top=100")) {
        return new Response(JSON.stringify({
          value: [{
            id: "graph-secret-root-folder",
            displayName: "Support Archive",
            unreadItemCount: 2,
            totalItemCount: 5,
            childFolderCount: 0,
          }],
        }), { status: 200 });
      }
      if (url.includes("/mailFolders/inbox/childFolders?")) {
        return new Response(JSON.stringify({ value: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        displayName: url.includes("/inbox?") ? "Inbox" : "Folder",
        unreadItemCount: 0,
        totalItemCount: 0,
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await request(app).get("/api/mailbox/folders?mode=support");
    expect(response.status).toBe(200);
    const rootFolder = response.body.folders.find((folder: { displayName: string }) => folder.displayName === "Support Archive");
    expect(rootFolder).toMatchObject({ unreadItemCount: 2, totalItemCount: 5 });
    expect(rootFolder).not.toHaveProperty("parentId");
    expect(rootFolder.id).not.toContain("graph-secret-root-folder");
  });

  it("probes child folders when Graph omits childFolderCount", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/mailFolders/inbox/childFolders?")) {
        return new Response(JSON.stringify({
          value: [{
            id: "graph-secret-unreported-child",
            displayName: "Unreported Child",
            unreadItemCount: 0,
            totalItemCount: 1,
          }],
        }), { status: 200 });
      }
      if (url.includes("/mailFolders/graph-secret-unreported-child/childFolders?")) {
        return new Response(JSON.stringify({ value: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        displayName: url.includes("/inbox?") ? "Inbox" : "Folder",
        unreadItemCount: 0,
        totalItemCount: 0,
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await request(app).get("/api/mailbox/folders?mode=support");
    expect(response.status).toBe(200);
    expect(response.body.folders).toContainEqual(expect.objectContaining({
      displayName: "Unreported Child",
      parentId: "inbox",
    }));
    expect(response.headers["cache-control"]).toContain("no-store");
  });

  it("keeps the server-owned Inbox entry when Graph metadata is temporarily unavailable", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/mailFolders/inbox?")) {
        return new Response(JSON.stringify({ error: "temporarily unavailable" }), { status: 503 });
      }
      return new Response(JSON.stringify({
        displayName: "Folder",
        unreadItemCount: 1,
        totalItemCount: 2,
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await request(app).get("/api/mailbox/folders?mode=support");

    expect(response.status).toBe(200);
    expect(response.body.folders.find((folder: { id: string }) => folder.id === "inbox"))
      .toEqual({
        id: "inbox",
        displayName: "Inbox",
        unreadItemCount: 0,
        totalItemCount: 0,
      });
  });

  it("adds user-created personal folders with agent-bound opaque references", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/me/mailFolders?$top=100")) {
        return new Response(JSON.stringify({
          value: [{
            id: "graph-secret-finance-folder",
            displayName: "Finance",
            unreadItemCount: 4,
            totalItemCount: 19,
          }],
        }), { status: 200 });
      }
      if (url.includes("/mailFolders/graph-secret-finance-folder/messages")) {
        return new Response(JSON.stringify({ value: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        displayName: url.includes("/inbox?") ? "Inbox" : "Folder",
        unreadItemCount: 1,
        totalItemCount: 2,
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const foldersResponse = await request(app)
      .get("/api/mailbox/folders?mode=personal")
      .set("x-test-agent", "agent-a");
    expect(foldersResponse.status).toBe(200);
    const finance = foldersResponse.body.folders.find((folder: { displayName: string }) => folder.displayName === "Finance");
    expect(finance).toMatchObject({ unreadItemCount: 4, totalItemCount: 19 });
    expect(finance.id).toEqual(expect.any(String));
    expect(finance.id).not.toContain("graph-secret-finance-folder");

    const financeMessages = await request(app)
      .get(`/api/mailbox/messages?mode=personal&folder=${encodeURIComponent(finance.id)}&days=all`)
      .set("x-test-agent", "agent-a");
    expect(financeMessages.status).toBe(200);
    expect(fetchMock.mock.calls.some(([url]) =>
      String(url).includes("/me/mailFolders/graph-secret-finance-folder/messages")
    )).toBe(true);

    const otherAgent = await request(app)
      .get(`/api/mailbox/messages?mode=personal&folder=${encodeURIComponent(finance.id)}&days=all`)
      .set("x-test-agent", "agent-b");
    expect(otherAgent.status).toBe(400);
  });

  it("rejects arbitrary folders before any Graph request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await request(app).get("/api/mailbox/messages?mode=support&folder=../../users&days=30");
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("moves a support message using the server-owned shared mailbox and well-known destination", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "graph-1" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await request(app)
      .post("/api/mailbox/messages/graph-1/move?mode=support")
      .send({ destinationFolder: "archive" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, folderId: "archive" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://graph.test/v1.0/users/technicalsupport%40tiniusolsen.com/messages/graph-1/move",
      expect.objectContaining({
        method: "POST",
        headers: {
          Authorization: "Bearer support-token",
          "Content-Type": "application/json",
          Prefer: 'IdType="ImmutableId"',
        },
        body: JSON.stringify({ destinationId: "archive" }),
      }),
    );
  });

  it("explains when Microsoft has not authorized support mailbox sending", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      error: { code: "ErrorAccessDenied", message: "Access is denied." },
    }), { status: 403, headers: { "Content-Type": "application/json" } })));

    const response = await request(app)
      .post("/api/mailbox/send?mode=support")
      .send({
        subject: "RE: Need help",
        body: "We are looking into this.",
        toEmail: "customer@example.test",
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      code: "support_mail_send_permission_required",
      error: expect.stringContaining("Mail.Send application permission"),
    });
    expect(response.body.error).not.toContain("ErrorAccessDenied");
  });

  it("moves a personal message through the agent-bound opaque folder reference", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/me/mailFolders?$top=100")) {
        return new Response(JSON.stringify({
          value: [{ id: "graph-secret-finance-folder", displayName: "Finance", unreadItemCount: 0, totalItemCount: 1 }],
        }), { status: 200 });
      }
      if (url.includes("/mailFolders/")) {
        return new Response(JSON.stringify({
          displayName: "Folder",
          unreadItemCount: 0,
          totalItemCount: 1,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: "graph-1" }), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const foldersResponse = await request(app)
      .get("/api/mailbox/folders?mode=personal")
      .set("x-test-agent", "agent-a");
    const finance = foldersResponse.body.folders.find((folder: { displayName: string }) => folder.displayName === "Finance");

    const response = await request(app)
      .post("/api/mailbox/messages/graph-1/move?mode=personal")
      .set("x-test-agent", "agent-a")
      .send({ destinationFolder: finance.id });

    expect(response.status).toBe(200);
    const fetchCalls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    const moveCall = fetchCalls.find(([url]) => String(url).endsWith("/messages/graph-1/move"));
    expect(moveCall?.[0]).toBe("https://graph.test/v1.0/me/messages/graph-1/move");
    expect(moveCall?.[1]).toMatchObject({
      headers: { Authorization: "Bearer delegated-agent-a", "Content-Type": "application/json" },
      body: JSON.stringify({ destinationId: "graph-secret-finance-folder" }),
    });
  });

  it("rejects an expired or unissued destination reference without moving the message", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await request(app)
      .post("/api/mailbox/messages/graph-1/move?mode=personal")
      .set("x-test-agent", "agent-a")
      .send({ destinationFolder: "graph-secret-finance-folder" });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/invalid or expired destination folder/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires an authenticated identity for personal mode and resolves delegated identity server-side", async () => {
    const unauthenticated = await request(app).get("/api/mailbox/messages?mode=personal&folder=inbox&days=all");
    expect(unauthenticated.status).toBe(401);

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ value: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await request(app)
      .get("/api/mailbox/messages?mode=personal&folder=inbox&days=all")
      .set("x-test-agent", "agent-a");
    expect(response.status).toBe(200);
    expect(mocks.connection).toHaveBeenCalledWith("agent-a");
    const calls = fetchMock.mock.calls as unknown as Array<[string, { headers: Record<string, string> }]>;
    expect(calls[0]?.[0]).toContain("/me/mailFolders/inbox/messages");
    expect(calls[0]?.[1]?.headers.Authorization).toBe("Bearer delegated-agent-a");
    expect(response.body.mailboxEmail).toBe("agent-a@example.test");
  });

  it("returns metadata-only pages, creates opaque cursors, and binds/rejects replayed cursors", async () => {
    const graphNextLink = "https://graph.test/v1.0/users/secret/messages?$skiptoken=secret";
    const fetchMock = vi.fn(async (url: string) => {
      if (url === graphNextLink) return new Response(JSON.stringify({ value: [] }), { status: 200 });
      return new Response(JSON.stringify({ value: [message], "@odata.nextLink": graphNextLink }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const first = await request(app).get("/api/mailbox/messages?mode=support&folder=inbox&days=30");
    expect(first.status).toBe(200);
    expect(fetchMock.mock.calls[0]?.[0]).toContain("$top=1000");
    expect(fetchMock.mock.calls[0]?.[0]).toContain("$select=id,from,sender,subject,receivedDateTime,bodyPreview,hasAttachments,isRead");
    expect(first.body).not.toHaveProperty("@odata.nextLink");
    expect(first.body.nextCursor).toEqual(expect.any(String));
    expect(first.body.nextCursor).not.toContain("skiptoken");
    expect(first.body.items[0]).toMatchObject({ graphMessageId: "graph-1", bodyPreview: "A short preview only", triageId: 42 });
    expect(first.body.items[0]).not.toHaveProperty("body");

    const wrongBinding = await request(app)
      .get(`/api/mailbox/messages?mode=support&folder=archive&days=30&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    expect(wrongBinding.status).toBe(400);
    const second = await request(app)
      .get(`/api/mailbox/messages?mode=support&folder=inbox&days=30&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    expect(second.status).toBe(200);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(graphNextLink);
    const replay = await request(app)
      .get(`/api/mailbox/messages?mode=support&folder=inbox&days=30&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    expect(replay.status).toBe(400);
  });

  it.each(["support", "personal"] as const)("searches %s mail on Microsoft Graph, not just the visible page", async mode => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ value: [message] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await request(app).get("/api/mailbox/messages")
      .query({ mode, folder: "inbox", days: "all", search: "pump 332340" }).set("x-test-agent", "agent-b");
    expect(response.status).toBe(200);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(JSON.parse(url.searchParams.get("$search")!)).toBe("(pump 332340)");
    expect(url.searchParams.has("$filter")).toBe(false);
    expect(url.searchParams.has("$orderby")).toBe(false);
    expect(url.pathname).toContain(mode === "personal" ? "/me/mailFolders/inbox/messages" : "/mailFolders/inbox/messages");
    expect(response.body.items[0]).toMatchObject({ graphMessageId: "graph-1" });
    expect(response.body.items[0]).not.toHaveProperty("body");
  });

  it("keeps the selected date range inside the Graph search expression", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ value: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await request(app).get("/api/mailbox/messages").query({ mode: "support", folder: "inbox", days: "90", search: "machine" }).expect(200);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    const expression = JSON.parse(url.searchParams.get("$search")!);
    const cutoff = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
    expect(expression).toBe(`(machine) AND received>=${cutoff}`);
  });

  it("binds search pagination to both the query and personal mailbox owner", async () => {
    const next = "https://graph.test/v1.0/me/mailFolders/inbox/messages?$skiptoken=search-page-two";
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ value: [message], "@odata.nextLink": next }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const params = { mode: "personal", folder: "inbox", days: "all", search: "pump" };
    const first = await request(app).get("/api/mailbox/messages").query(params).set("x-test-agent", "agent-b").expect(200);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    await request(app).get("/api/mailbox/messages").query({ ...params, search: "different", cursor: first.body.nextCursor }).set("x-test-agent", "agent-b").expect(400);
    await request(app).get("/api/mailbox/messages").query({ ...params, cursor: first.body.nextCursor }).set("x-test-agent", "agent-c").expect(400);
    await request(app).get("/api/mailbox/messages").query({ ...params, cursor: first.body.nextCursor }).set("x-test-agent", "agent-b").expect(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(next);
  });

  it.each(["x".repeat(257), "bad\nsearch", '""', ["one", "two"]])("rejects malformed search input %j", async search => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await request(app).get("/api/mailbox/messages").query({ mode: "support", folder: "inbox", search }).expect(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps search failures recoverable by clearing the query", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Unavailable", { status: 503 })));
    const response = await request(app).get("/api/mailbox/messages").query({ mode: "support", folder: "inbox", search: "pump" }).expect(503);
    expect(response.body.error).toMatch(/search.*clear/i);
  });

  it("loads the Technical Support Inbox from the last 30 days by default", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ value: [message] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await request(app).get("/api/mailbox/messages?mode=support&folder=inbox");

    expect(response.status).toBe(200);
    const graphUrl = String((fetchMock.mock.calls as unknown as Array<[string]>)[0]?.[0]);
    expect(graphUrl).toContain(
      "/users/technicalsupport%40tiniusolsen.com/mailFolders/inbox/messages",
    );
    expect(graphUrl).toContain("receivedDateTime%20ge%20");
    expect(response.body.mailboxEmail).toBe("technicalsupport@tiniusolsen.com");
  });

  it("only performs triage lookup and exposes triageId for inbox pages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ value: [message] }), { status: 200 })));
    const response = await request(app).get("/api/mailbox/messages?mode=support&folder=sentitems&days=all");
    expect(response.status).toBe(200);
    expect(mocks.supportTriage).not.toHaveBeenCalled();
    expect(response.body.items[0]).not.toHaveProperty("triageId");
  });

  it("returns the durable case number for an associated mailbox message", async () => {
    mocks.supportCases.mockResolvedValue(new Map([["graph-1", "CASE-2048"]]));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ value: [message] }), { status: 200 })));
    const response = await request(app).get("/api/mailbox/messages?mode=support&folder=inbox&days=all");
    expect(response.status).toBe(200);
    expect(response.body.items[0]).toMatchObject({
      graphMessageId: "graph-1",
      associatedCaseId: "CASE-2048",
    });
  });

  it("fetches HTML only from the explicit lazy body endpoint", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      body: { content: "<p>full body on demand</p>" },
      bodyPreview: "preview",
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await request(app).get("/api/mailbox/messages/graph-1/body?mode=personal").set("x-test-agent", "agent-b");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ bodyHtml: "<p>full body on demand</p>", bodyPreview: "preview" });
    const calls = fetchMock.mock.calls as unknown as Array<[string, { headers: Record<string, string> }]>;
    expect(calls[0]?.[0]).toContain("/me/messages/graph-1?$select=body,bodyPreview");
    expect(calls[0]?.[1]?.headers.Authorization).toBe("Bearer delegated-agent-b");
  });

  it("lists attachments for a personal mailbox message without requiring a triage record", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      value: [{
        id: "att-1",
        name: "inspection-report.pdf",
        size: 4096,
        contentType: "application/pdf",
        isInline: false,
      }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await request(app)
      .get("/api/mailbox/messages/graph-1/attachments?mode=personal")
      .set("x-test-agent", "agent-b");

    expect(response.status).toBe(200);
    expect(response.body.attachments).toEqual([{
      id: "att-1",
      name: "inspection-report.pdf",
      sizeBytes: 4096,
      contentType: "application/pdf",
      isInline: false,
    }]);
    const calls = fetchMock.mock.calls as unknown as Array<[string, { headers: Record<string, string> }]>;
    expect(calls[0]?.[0]).toContain("/me/messages/graph-1/attachments?");
    expect(calls[0]?.[1]?.headers.Authorization).toBe("Bearer delegated-agent-b");
  });

  it("analyzes and creates a reviewed case from a read message without a triage record", async () => {
    const readMessage = {
      ...message,
      isRead: true,
      body: { content: "<p>full read message</p>" },
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(readMessage), { status: 200 })));

    const analysis = await request(app)
      .post("/api/mailbox/messages/graph-1/analyze?mode=personal")
      .set("x-test-agent", "agent-b");
    expect(analysis.status).toBe(200);
    expect(analysis.body).toMatchObject({ title: "Need help", accountId: "account-1" });
    expect(mocks.analyzeInbound).toHaveBeenCalledWith(expect.objectContaining({
      id: "personal:agent-b:graph-1",
      sourceGraphMessageId: "graph-1",
      isRead: true,
    }));

    const reviewed = {
      title: "Need help",
      accountId: "account-1",
      contactId: null,
      assetId: null,
      priority: "MEDIUM",
      category: "Hardware",
      description: "Agent reviewed",
      owner: "agent-b@example.test",
      assignedTo: "agent-b@example.test",
    };
    const created = await request(app)
      .post("/api/mailbox/messages/graph-1/create?mode=personal")
      .set("x-test-agent", "agent-b")
      .send(reviewed);
    expect(created.status).toBe(200);
    expect(created.body.caseId).toBe("CASE-READ-1");
    expect(mocks.processInbound).toHaveBeenCalledWith(
      expect.objectContaining({ id: "personal:agent-b:graph-1", sourceGraphMessageId: "graph-1" }),
      reviewed,
    );
  });

  it.each(["support", "personal"])("embeds server-authorized signature logos in new %s mailbox messages", async mode => {
    mocks.prepareLogos.mockResolvedValue({
      html: '<p>Hello</p><img src="cid:test-logo">',
      attachments: [{ id: "test-logo", name: "signature-logo.png", contentType: "image/png", contentBytes: "cG5n", sizeBytes: 3, isInline: true, contentId: "test-logo" }],
    });
    const graph = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", graph);
    const response = await request(app).post(`/api/mailbox/send?mode=${mode}`).set("x-test-agent", "agent-b").send({
      subject: "Logo", body: "Hello", bodyHtml: "<p>Original</p>", toEmail: "outside@example.test",
      fileAttachments: [{ contentBytes: "attacker-input", isInline: true }],
    });
    expect(response.status).toBe(200);
    expect(mocks.prepareLogos).toHaveBeenCalledWith(expect.objectContaining({
      userId: "agent-b", mode, mailboxEmail: mode === "personal" ? "agent-b@example.test" : "technicalsupport@tiniusolsen.com",
    }), "<p>Original</p>");
    const payload = JSON.parse(String(graph.mock.calls[0]?.[1]?.body));
    expect(payload.message.body.content).toContain('src="cid:test-logo"');
    expect(payload.message.attachments).toEqual([expect.objectContaining({ isInline: true, contentId: "test-logo", contentBytes: "cG5n" })]);
  });
  it("attaches inline signature logos before dispatching a native mailbox reply", async () => {
    mocks.prepareLogos.mockResolvedValue({
      html: '<img src="cid:test-logo">',
      attachments: [{ id: "test-logo", name: "signature-logo.png", contentType: "image/png", contentBytes: "cG5n", sizeBytes: 3, isInline: true, contentId: "test-logo" }],
    });
    const graph = vi.fn(async (url: string, _init?: RequestInit) => url.endsWith("/createReply") ? Response.json({ id: "logo-reply" }) : new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", graph);
    const response = await request(app).post("/api/mailbox/send?mode=personal").set("x-test-agent", "agent-b").send({
      subject: "Logo", body: "Hello", bodyHtml: "<p>Original</p>", toEmail: "outside@example.test", replyToMessageId: "graph-1",
    });
    expect(response.status).toBe(200);
    const attachmentIndex = graph.mock.calls.findIndex(([url]) => url.endsWith("/attachments"));
    expect(attachmentIndex).toBeGreaterThan(0);
    expect(attachmentIndex).toBeLessThan(graph.mock.calls.findIndex(([url]) => url.endsWith("/send")));
    expect(JSON.parse(String(graph.mock.calls[attachmentIndex][1]?.body))).toMatchObject({ isInline: true, contentId: "test-logo" });
  });
  it.each(["new", "reply", "linked"])("retains both Outlook files and signature logos for a %s mailbox send", async action => {
    const outlookFile = { id: "outlook-file", name: "report.pdf", contentType: "application/pdf", contentBytes: "cGRm", sizeBytes: 3 };
    const logo = { id: "logo", name: "signature-logo.png", contentType: "image/png", contentBytes: "cG5n", sizeBytes: 3, isInline: true, contentId: "logo" };
    const beforeDispatch = vi.fn(async () => undefined);
    mocks.prepareLogos.mockResolvedValue({ html: '<img src="cid:logo">', attachments: [logo] });
    mocks.deliverDraft.mockImplementationOnce(async (_input, _scope, operation) => operation([outlookFile], beforeDispatch));
    if (action === "linked") mocks.attachedCases.mockResolvedValue(new Map([["graph-1", "CASE-10001"]]));
    const graph = vi.fn(async (url: string, _init?: RequestInit) => url.endsWith("/createReply") || url.endsWith("/messages")
      ? Response.json({ id: "mixed-reply" }) : new Response(null, { status: url.includes("?$select=") ? 200 : 202 }));
    vi.stubGlobal("fetch", graph);
    const response = await request(app).post("/api/mailbox/send?mode=personal").set("x-test-agent", "agent-b").send({
      subject: "Files and logo", body: "Hello", bodyHtml: "<p>Hello</p>", toEmail: "outside@example.test",
      ...(action !== "new" ? { replyToMessageId: "graph-1" } : {}),
    });
    expect(response.status).toBe(200);
    if (action === "linked") {
      expect(mocks.history).toHaveBeenCalledWith("CASE-10001",
        expect.objectContaining({ fileAttachments: [outlookFile, logo], beforeDispatch }), "agent-b", expect.anything());
    } else {
      const files = graph.mock.calls.filter(([url]) => url.endsWith("/attachments")).map(([, init]) => JSON.parse(String(init?.body)));
      expect(files).toHaveLength(2);
      expect(files).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "report.pdf", contentBytes: "cGRm" }),
        expect.objectContaining({ isInline: true, contentId: "logo", contentBytes: "cG5n" }),
      ]));
      expect(beforeDispatch).toHaveBeenCalledOnce();
    }
  });
  it("sends sanitized rich HTML while retaining native reply identity", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/createReply")) return Response.json({ id: "rich-reply-draft" });
      return new Response(null, { status: init?.method === "PATCH" ? 200 : 202 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await request(app).post("/api/mailbox/send?mode=personal").set("x-test-agent", "agent-b").send({
      subject: "RE: Need help", body: "Readable fallback", bodyHtml: '<p><b>Rich text</b><script>bad()</script></p>',
      toEmail: "outside@example.test", sourceMessageId: "graph-1", replyToMessageId: "graph-1",
    });
    expect(response.status).toBe(200);
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body)).body).toEqual({ contentType: "HTML", content: "<p><b>Rich text</b></p>" });
    expect(fetchMock.mock.calls[0]?.[0]).toContain("/me/messages/graph-1/createReply");
  });
  it("uses a native forward to retain original attachments from an unlinked inbox message", async () => {
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/createForward") ? Response.json({ id: "forward-draft" }) : new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await request(app).post("/api/mailbox/send?mode=personal").set("x-test-agent", "agent-b").send({
      subject: "FW: Need help", body: "Forwarded file", toEmail: "any.valid-address@example.test", sourceMessageId: "graph-1",
    });
    expect(response.status).toBe(200);
    expect(fetchMock.mock.calls[0]?.[0]).toContain("/me/messages/graph-1/createForward");
    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain("/messages/forward-draft/send");
  });
  it("blocks direct mailbox case creation when the email is already associated", async () => {
    mocks.attachedCases.mockResolvedValue(new Map([["graph-1", "CASE-2048"]]));
    const response = await request(app)
      .post("/api/mailbox/messages/graph-1/analyze?mode=support");
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ caseId: "CASE-2048" });
    expect(mocks.analyzeInbound).not.toHaveBeenCalled();
  });
});