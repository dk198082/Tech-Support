// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@workspace/api-client-react", () => ({ setAuthTokenGetter: vi.fn() }));
import { api, getSessionToken, restoreAuth, setSessionToken, getCurrentUser } from "./companion-api";
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => setSessionToken(null));
afterEach(() => { vi.unstubAllGlobals(); delete window.Office; });

it("recovers the approved session after losing the panel's in-memory state", async () => {
  window.Office = { context: { mailbox: { userProfile: { emailAddress: "agent@example.invalid" } } } } as typeof window.Office;
  const fetcher = vi.fn().mockResolvedValueOnce(response({ token: "restored" }))
    .mockResolvedValueOnce(response({ user: { id: "agent" } }));
  vi.stubGlobal("fetch", fetcher);
  await restoreAuth();
  expect(fetcher.mock.calls[0][1].body).toBe(JSON.stringify({ account: "agent@example.invalid" }));
  expect(fetcher.mock.calls[0][1].credentials).toBe("include");
  expect(fetcher.mock.calls[1][1].headers.get("Authorization")).toBe("Bearer restored");
  expect(getSessionToken()).toBe("restored");
});
it("keeps the session for an email authorization failure but clears an expired login", async () => {
  setSessionToken("live");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ error: "Unauthorized" }, 401)));
  await expect(api("/outlook/message/context")).rejects.toThrow();
  expect(getSessionToken()).toBe("live");
  expect(await getCurrentUser()).toBeNull();
  expect(getSessionToken()).toBeNull();
});
it("does not restore again when the pane still has its session", async () => {
  setSessionToken("live");
  const fetcher = vi.fn().mockResolvedValue(response({ user: { id: "agent" } }));
  vi.stubGlobal("fetch", fetcher);
  await restoreAuth();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(String(fetcher.mock.calls[0][0])).toContain("/api/auth/user");
});
