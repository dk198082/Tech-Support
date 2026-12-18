import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getGraphToken: vi.fn(),
  getDelegatedTokenState: vi.fn(),
  touchStoredTeamsThread: vi.fn(),
}));

vi.mock("./graph-client.js", () => ({
  GRAPH_BASE: "https://graph.microsoft.test/v1.0",
  getGraphToken: mocks.getGraphToken,
}));

vi.mock("./microsoft-auth.js", () => ({
  getDelegatedTokenState: mocks.getDelegatedTokenState,
}));

vi.mock("./teams-thread-store.js", () => ({
  touchStoredTeamsThread: mocks.touchStoredTeamsThread,
}));

vi.mock("./logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  ensurePersonalMailboxSubscription,
  getLastPersonalMailboxActivity,
  handleNotification,
  removePersonalMailboxSubscription,
  renewSubscriptions,
} from "./teams-subscriptions.js";

const originalDeployment = process.env["REPLIT_DEPLOYMENT"];
const originalDomains = process.env["REPLIT_DOMAINS"];

function subscriptionResponse(id: string) {
  return {
    ok: true,
    json: async () => ({
      id,
      expirationDateTime: new Date(Date.now() + 50 * 60_000).toISOString(),
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env["REPLIT_DEPLOYMENT"] = "1";
  process.env["REPLIT_DOMAINS"] = "cockpit.example.test";
  mocks.getGraphToken.mockResolvedValue(null);
  mocks.getDelegatedTokenState.mockResolvedValue({
    status: "valid",
    token: { accessToken: "renewed-delegated-token", email: "agent@example.com", displayName: "Agent" },
  });
});

afterAll(() => {
  if (originalDeployment === undefined) delete process.env["REPLIT_DEPLOYMENT"];
  else process.env["REPLIT_DEPLOYMENT"] = originalDeployment;
  if (originalDomains === undefined) delete process.env["REPLIT_DOMAINS"];
  else process.env["REPLIT_DOMAINS"] = originalDomains;
});

describe("personal Outlook change subscriptions", () => {
  it("records a webhook change only for the subscription's mailbox owner", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(subscriptionResponse("personal-subscription-a"))
      .mockResolvedValueOnce(subscriptionResponse("personal-subscription-b"));
    vi.stubGlobal("fetch", fetchMock);

    await ensurePersonalMailboxSubscription("owner-agent-a", "agent-a@example.com", "token-a");
    await ensurePersonalMailboxSubscription("owner-agent-b", "agent-b@example.com", "token-b");

    const firstRequest = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      changeType: string;
      resource: string;
      clientState: string;
    };
    expect(firstRequest.changeType).toBe("created,updated,deleted");
    expect(firstRequest.resource).toBe("/me/mailFolders('inbox')/messages");

    await handleNotification("personal-subscription-a", firstRequest.clientState);

    expect(getLastPersonalMailboxActivity("owner-agent-a")).toBeGreaterThan(0);
    expect(getLastPersonalMailboxActivity("owner-agent-b")).toBe(0);
    await removePersonalMailboxSubscription("owner-agent-a");
    await removePersonalMailboxSubscription("owner-agent-b");
    vi.unstubAllGlobals();
  });

  it("ignores a notification with a mismatched client state", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(subscriptionResponse("personal-subscription-invalid"));
    vi.stubGlobal("fetch", fetchMock);

    await ensurePersonalMailboxSubscription("owner-agent-invalid", "agent-invalid@example.com", "token");
    await handleNotification("personal-subscription-invalid", "forged-client-state");

    expect(getLastPersonalMailboxActivity("owner-agent-invalid")).toBe(0);
    await removePersonalMailboxSubscription("owner-agent-invalid");
    vi.unstubAllGlobals();
  });

  it("drops a failed renewal so normal polling can recreate the optional subscription", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(subscriptionResponse("personal-subscription-renew"))
      .mockResolvedValueOnce({ ok: false, status: 410 })
      .mockResolvedValueOnce(subscriptionResponse("personal-subscription-recreated"));
    vi.stubGlobal("fetch", fetchMock);

    await ensurePersonalMailboxSubscription("owner-agent-renew", "agent-renew@example.com", "token");
    await renewSubscriptions();
    await ensurePersonalMailboxSubscription("owner-agent-renew", "agent-renew@example.com", "token");

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://graph.microsoft.test/v1.0/subscriptions/personal-subscription-renew",
      expect.objectContaining({ method: "PATCH" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "https://graph.microsoft.test/v1.0/subscriptions",
      expect.objectContaining({ method: "POST" }),
    );
    await removePersonalMailboxSubscription("owner-agent-renew");
    vi.unstubAllGlobals();
  });
});