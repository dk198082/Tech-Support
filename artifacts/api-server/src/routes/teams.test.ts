import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import app from "../app";
import {
  getTeamsProvider,
  setTeamsProvider,
  MockTeamsProvider,
  GraphTeamsProvider,
  activateGraphTeamsIfConfigured,
  formatTeamsCaseTopic,
} from "../lib/teams-store";
import * as graphClient from "../lib/graph-client";

// ---------------------------------------------------------------------------
// Mock Graph client so tests never make real HTTP/MSAL calls
// ---------------------------------------------------------------------------

vi.mock("../lib/graph-client", () => ({
  readGraphCredentials: vi.fn(() => ({
    ok: false,
    missing: ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET"],
  })),
  getGraphToken: vi.fn(async () => null),
  GRAPH_BASE: "https://graph.microsoft.com/v1.0",
  checkGraphHealth: vi.fn(async () => ({ status: "missing_credentials", error: null })),
  logger: { info: () => {}, warn: () => {}, error: () => {} },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function resetProvider() {
  setTeamsProvider(new MockTeamsProvider());
}

describe("Teams case topic formatting", () => {
  it("does not duplicate the CASE prefix", () => {
    expect(formatTeamsCaseTopic("CASE-1064")).toBe("[CASE-1064]");
    expect(formatTeamsCaseTopic("1064")).toBe("[CASE-1064]");
    expect(formatTeamsCaseTopic("case-case-1064")).toBe("[CASE-1064]");
  });
});

// ---------------------------------------------------------------------------
// GET /api/teams/:caseId
// ---------------------------------------------------------------------------

describe("GET /api/teams/:caseId", () => {
  beforeEach(resetProvider);

  it("returns mock messages for a seeded case", async () => {
    const res = await request(app).get("/api/teams/CASE-1042");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0]).toMatchObject({
      id: expect.any(String),
      from: expect.any(String),
      role: expect.any(String),
      direction: expect.stringMatching(/^(inbound|outbound)$/),
      timestamp: expect.any(String),
      body: expect.any(String),
    });
  });

  it("returns an empty array for a case with no messages", async () => {
    const res = await request(app).get("/api/teams/CASE-9999");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("includes both inbound and outbound messages for CASE-1042", async () => {
    const res = await request(app).get("/api/teams/CASE-1042");
    const directions = (res.body as Array<{ direction: string }>).map(m => m.direction);
    expect(directions).toContain("inbound");
    expect(directions).toContain("outbound");
  });
});

// ---------------------------------------------------------------------------
// Multiple case threads
// ---------------------------------------------------------------------------

describe("Teams case threads", () => {
  beforeEach(resetProvider);

  it("keeps a new discussion, its members, and its messages isolated from the legacy thread", async () => {
    const initial = await request(app).get("/api/teams/CASE-1042/threads");
    expect(initial.status).toBe(200);
    expect(initial.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "legacy", isLegacy: true, label: "Case discussion" }),
    ]));

    const created = await request(app)
      .post("/api/teams/CASE-1042/threads")
      .send({
        label: "Engineering escalation",
        recipientEmails: ["engineering@tiniusolsen.com"],
      });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      id: expect.any(String),
      label: "Engineering escalation",
      isLegacy: false,
      participants: [expect.objectContaining({ email: "engineering@tiniusolsen.com" })],
    });
    const threadId = created.body.id as string;

    const sent = await request(app)
      .post(`/api/teams/CASE-1042/threads/${threadId}/message`)
      .send({ body: "Please review the new trace." });
    expect(sent.status).toBe(200);

    const threadMessages = await request(app).get(`/api/teams/CASE-1042/threads/${threadId}`);
    const legacyMessages = await request(app).get("/api/teams/CASE-1042/threads/legacy");
    const members = await request(app).get(`/api/teams/CASE-1042/threads/${threadId}/members`);
    expect(threadMessages.body.map((message: { body: string }) => message.body)).toContain(
      "Please review the new trace.",
    );
    expect(legacyMessages.body.map((message: { body: string }) => message.body)).not.toContain(
      "Please review the new trace.",
    );
    expect(members.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ email: "engineering@tiniusolsen.com" }),
    ]));

    const threads = await request(app).get("/api/teams/CASE-1042/threads");
    expect(threads.body).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: threadId,
        label: "Engineering escalation",
        lastMessagePreview: "Please review the new trace.",
      }),
    ]));
  });

  it("requires both a label and initial colleagues for a new discussion", async () => {
    const noRecipients = await request(app)
      .post("/api/teams/CASE-1042/threads")
      .send({ label: "Engineering escalation", recipientEmails: [] });
    const noLabel = await request(app)
      .post("/api/teams/CASE-1042/threads")
      .send({ label: "", recipientEmails: ["engineering@tiniusolsen.com"] });

    expect(noRecipients.status).toBe(400);
    expect(noLabel.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// POST /api/teams/:caseId/message
// ---------------------------------------------------------------------------

describe("POST /api/teams/:caseId/message", () => {
  beforeEach(resetProvider);

  it("forwards multiple colleague recipients in one request", async () => {
    const provider = new MockTeamsProvider();
    const sendSpy = vi.spyOn(provider, "sendMessage");
    setTeamsProvider(provider);

    const recipients = [
      "engineering@tiniusolsen.com",
      "field.service@tiniusolsen.com",
    ];
    const res = await request(app)
      .post("/api/teams/CASE-1042/message")
      .send({ body: "Please review this case together.", recipientEmails: recipients });

    expect(res.status).toBe(200);
    expect(sendSpy.mock.calls[0]?.[6]).toEqual(recipients);
  });

  it("rejects an empty body", async () => {
    const res = await request(app).post("/api/teams/CASE-1042/message").send({});
    expect(res.status).toBe(400);
  });

  it("rejects a message with an empty string body", async () => {
    const res = await request(app)
      .post("/api/teams/CASE-1042/message")
      .send({ body: "" });
    expect(res.status).toBe(400);
  });

  it("sends a message and returns it in outbound shape", async () => {
    const res = await request(app)
      .post("/api/teams/CASE-1042/message")
      .send({ body: "Quick question about the RMA status." });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: expect.any(String),
      from: "Test Agent",
      role: "You",
      direction: "outbound",
      timestamp: expect.any(String),
      body: "Quick question about the RMA status.",
    });
  });

  it("appends the sent message so a subsequent list includes it", async () => {
    await request(app)
      .post("/api/teams/CASE-9001/message")
      .send({ body: "First message in new chat." });
    const listRes = await request(app).get("/api/teams/CASE-9001");
    expect(listRes.status).toBe(200);
    expect(listRes.body.some((m: { body: string }) => m.body === "First message in new chat.")).toBe(true);
  });

  it("requires a delegated Microsoft connection before Graph sends", async () => {
    // Force the Graph provider to be active and fail
    vi.mocked(graphClient.getGraphToken).mockResolvedValueOnce("fake-token");

    const provider = new GraphTeamsProvider();
    // Override resolveChat to return null to simulate a failure
    vi.spyOn(provider, "resolveChat").mockResolvedValueOnce(null);
    setTeamsProvider(provider);

    const res = await request(app)
      .post("/api/teams/CASE-1042/message")
      .send({ body: "This should fail." });
    expect(res.status).toBe(409);
    expect(res.body).toHaveProperty("error");
  });

  it("creates a new Graph chat with a canonical case topic", async () => {
    vi.mocked(graphClient.getGraphToken).mockResolvedValueOnce("fake-token");
    const provider = new GraphTeamsProvider();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ value: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "chat-1064" }),
      });
    vi.stubGlobal("fetch", fetchMock);

    try {
      await provider.resolveChat(
        "CASE-1064",
        "agent@tiniusolsen.com",
        "delegated-token",
        ["colleague@tiniusolsen.com"],
      );

      const createOptions = fetchMock.mock.calls[1]?.[1] as RequestInit;
      const createBody = JSON.parse(String(createOptions.body)) as { topic: string };
      expect(createBody.topic).toBe("[CASE-1064]");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// ---------------------------------------------------------------------------
// GET /api/graph/status — Teams field
// ---------------------------------------------------------------------------

describe("GET /api/graph/status (teams field)", () => {
  beforeEach(resetProvider);

  it("reports teams: missing_credentials when both providers use mock", async () => {
    const res = await request(app).get("/api/graph/status");
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("teams");
    expect(res.body.teams.status).toBe("missing_credentials");
  });

  it("reports teams: connected when Graph Teams provider is active and token is available", async () => {
    // The /graph/status route calls checkGraphHealth — not readGraphCredentials — so
    // we only mock the health check here to avoid queuing a stale readGraphCredentials
    // mockReturnValueOnce value that would be consumed by later activateGraphTeamsIfConfigured tests.
    vi.mocked(graphClient.checkGraphHealth).mockResolvedValueOnce({
      status: "connected",
      error: null,
    });
    setTeamsProvider(new GraphTeamsProvider());

    const res = await request(app).get("/api/graph/status");
    expect(res.status).toBe(200);
    expect(res.body.teams.status).toBe("connected");
  });
});

// ---------------------------------------------------------------------------
// Provider selection — activateGraphTeamsIfConfigured
// ---------------------------------------------------------------------------

describe("activateGraphTeamsIfConfigured", () => {
  beforeEach(resetProvider);

  it("keeps mock provider when credentials are absent", () => {
    vi.mocked(graphClient.readGraphCredentials).mockReturnValueOnce({
      ok: false,
      missing: ["GRAPH_TENANT_ID"],
    });
    activateGraphTeamsIfConfigured();
    expect(getTeamsProvider().source).toBe("mock");
  });

  it("activates Graph provider when all credentials are present", () => {
    vi.mocked(graphClient.readGraphCredentials).mockReturnValueOnce({
      ok: true,
      creds: {
        tenantId: "t", clientId: "c", clientSecret: "s",
      },
    });
    activateGraphTeamsIfConfigured();
    expect(getTeamsProvider().source).toBe("graph");
    // Restore
    resetProvider();
  });
});
