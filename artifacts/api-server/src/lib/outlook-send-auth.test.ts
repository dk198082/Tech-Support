import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPair, SignJWT } from "jose";
const h = vi.hoisted(() => ({ query: vi.fn(), key: undefined as any }));
vi.mock("@workspace/db", () => ({ pool: { query: h.query } }));
vi.mock("./auth.js", () => ({
  ENTRA_TENANT_ID: "11111111-1111-1111-1111-111111111111",
  ENTRA_CLIENT_ID: "22222222-2222-2222-2222-222222222222",
}));
vi.mock("./outlook-companion.js", () => ({ OutlookError: class extends Error { constructor(public status: number, message: string) { super(message); } } }));
vi.mock("jose", async original => ({
  ...await original<typeof import("jose")>(),
  createRemoteJWKSet: () => async () => h.key,
}));
import { verifyOutlookSendToken } from "./outlook-send-auth.js";
let privateKey: CryptoKey;
const tenant = "11111111-1111-1111-1111-111111111111";
const audience = "22222222-2222-2222-2222-222222222222";
beforeAll(async () => { const pair = await generateKeyPair("RS256"); privateKey = pair.privateKey; h.key = pair.publicKey; });
beforeEach(() => { h.query.mockReset().mockResolvedValue({ rows: [{ id: "existing-user" }] }); });
async function sign(patch: Record<string, any> = {}) {
  return new SignJWT({ tid: tenant, oid: "immutable-object-id", scp: "access_as_user", ...patch })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(patch.iss ?? `https://login.microsoftonline.com/${tenant}/v2.0`)
    .setAudience(patch.aud ?? audience).setIssuedAt().setExpirationTime(patch.exp ?? "5m").sign(privateKey);
}
describe("Office send-check identity", () => {
  it("accepts a correctly signed tenant/audience/scope token and finds the immutable binding", async () => {
    expect(await verifyOutlookSendToken(await sign())).toEqual({ id: "existing-user" });
    expect(h.query.mock.calls[0][1]).toEqual([tenant, "immutable-object-id"]);
  });
  it.each([
    { aud: "https://graph.microsoft.com" }, { iss: "https://attacker.example" },
    { tid: "other-tenant" }, { scp: "Mail.Read" }, { scp: undefined }, { oid: undefined }, { exp: 1 },
  ])("rejects invalid claims without looking up a user: %s", async patch => {
    await expect(verifyOutlookSendToken(await sign(patch))).rejects.toMatchObject({ status: expect.any(Number) });
    expect(h.query).not.toHaveBeenCalled();
  });
  it("rejects forged signatures", async () => {
    const token = await sign();
    const [header, body] = token.split(".");
    await expect(verifyOutlookSendToken(`${header}.${body}.AAAA`)).rejects.toMatchObject({ status: 401 });
  });
  it("rejects browser session IDs", async () => {
    await expect(verifyOutlookSendToken("opaque-session-id")).rejects.toMatchObject({ status: 401 });
  });
  it("does not create users or bind accounts from an email claim", async () => {
    h.query.mockResolvedValue({ rows: [] });
    await expect(verifyOutlookSendToken(await sign({ preferred_username: "existing@example.com" }))).rejects.toMatchObject({ status: 403 });
    expect(h.query.mock.calls[0][0]).not.toContain("INSERT");
  });
});
