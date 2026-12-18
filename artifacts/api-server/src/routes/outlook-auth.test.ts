import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import { createHash } from "node:crypto";
import type { Server } from "node:http";

const state = vi.hoisted(() => ({
  rows: new Map<string, { sess: Record<string, string>; expire: Date }>(),
  session: { user: { id: "pilot-agent", email: "agent@example.invalid", firstName: null, lastName: null, profileImageUrl: null }, provider: "entra" },
  createSession: vi.fn(async () => "new-opaque-session"),
  deleteSession: vi.fn(async (_sid: string) => {}),
}));
vi.mock("@workspace/db", () => ({ pool: {
  query: vi.fn(async (sql: string, values: unknown[]) => {
    const key = String(values[0]);
    if (sql.includes("INSERT INTO")) {
      state.rows.set(key, { sess: JSON.parse(String(values[1])), expire: values[2] as Date });
      return { rowCount: 1, rows: [] };
    }
    const row = state.rows.get(key);
    if (!row || row.expire < new Date()) return { rowCount: 0, rows: [] };
    if (sql.includes("UPDATE")) {
      if (row.sess.approvedUser && row.sess.approvedUser !== values[2]) return { rowCount: 0, rows: [] };
      row.sess.approvedSession = String(values[1]);
      row.sess.approvedUser = String(values[2]);
      return { rowCount: 1, rows: [{ sid: key }] };
    }
    if (sql.includes("DELETE") && row.sess.challenge === values[1] && row.sess.approvedSession) {
      state.rows.delete(key);
      return { rowCount: 1, rows: [{ sess: row.sess }] };
    }
    return { rowCount: 0, rows: [] };
  }),
} }));
vi.mock("../lib/auth", () => ({
  getCanonicalAppOrigin: () => "https://techdesk.example",
  getSessionId: (req: express.Request) => req.get("x-test-session"),
  getSession: async (sid: string) => sid === "approved-test-session" ? state.session : null,
  createSession: state.createSession,
  deleteSession: state.deleteSession,
  SESSION_TTL: 604800000,
}));
import { outlookAuthRouter } from "./outlook-auth";

let server: Server;
let origin: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => req.get("x-test-session") === "approved-test-session") as typeof req.isAuthenticated;
    if (req.isAuthenticated()) req.user = state.session.user;
    next();
  });
  app.use(outlookAuthRouter);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());
beforeEach(() => { state.rows.clear(); state.createSession.mockClear(); });
const post = (path: string, data: unknown, headers: Record<string, string> = {}) => fetch(`${origin}/outlook/auth/${path}`, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: "https://techdesk.example", ...headers }, body: JSON.stringify(data),
});
const verifier = "v".repeat(43);
const challenge = createHash("sha256").update(verifier).digest("base64url");
async function start() {
  const response = await post("start", { challenge });
  expect(response.status).toBe(200);
  return (await response.json() as { requestId: string }).requestId;
}
describe("Outlook authentication handoff", () => {
  const cookie = { Cookie: "__Secure-techdesk-outlook=approved-test-session" };
  it("restores only the approved Entra account without extending its session", async () => {
    const result = await post("resume", { account: "AGENT@example.invalid" }, cookie);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ token: "approved-test-session" });
    expect(result.headers.get("set-cookie")).toBeNull();
    expect(state.createSession).not.toHaveBeenCalled();
  });
  it("rejects missing, expired, different-account and foreign-origin restoration", async () => {
    expect((await post("resume", { account: "agent@example.invalid" })).status).toBe(401);
    expect((await post("resume", { account: "agent@example.invalid" }, { Cookie: "__Secure-techdesk-outlook=expired" })).status).toBe(401);
    expect((await post("resume", { account: "other@example.invalid" }, cookie)).status).toBe(401);
    expect((await post("resume", { account: "agent@example.invalid" }, { ...cookie, Origin: "https://evil.example" })).status).toBe(403);
    expect((await post("resume", { account: "agent@example.invalid" }, { ...cookie, Origin: "" })).status).toBe(403);
  });
  it("forgets and revokes the remembered session on disconnect", async () => {
    const result = await post("forget", {}, cookie);
    expect(result.status).toBe(200);
    expect(state.deleteSession).toHaveBeenCalledWith("approved-test-session");
    expect(result.headers.get("set-cookie")).toContain("Expires=Thu, 01 Jan 1970");
  });
  it("rejects invalid challenges and foreign origins", async () => {
    expect((await post("start", { challenge: "wrong" })).status).toBe(400);
    expect((await post("start", { challenge }, { Origin: "https://untrusted.example" })).status).toBe(403);
    expect(state.rows.size).toBe(0);
  });
  it("requires an existing authenticated Entra session to approve", async () => {
    const requestId = await start();
    expect((await post("approve", { requestId })).status).toBe(401);
    expect((await post("exchange", { requestId, verifier })).status).toBe(409);
    expect(state.createSession).not.toHaveBeenCalled();
  });
  it("binds approval to PKCE and exchanges at most once", async () => {
    const requestId = await start();
    expect((await post("approve", { requestId }, { "x-test-session": "approved-test-session" })).status).toBe(200);
    expect((await post("exchange", { requestId, verifier: "x".repeat(43) })).status).toBe(409);
    const result = await post("exchange", { requestId, verifier });
    expect(result.status).toBe(200);
    expect(result.headers.get("set-cookie")).toContain("HttpOnly");
    expect(result.headers.get("set-cookie")).toContain("Secure");
    expect(result.headers.get("set-cookie")).toContain("Partitioned");
    expect(result.headers.get("set-cookie")).toContain("Path=/api/outlook/auth");
    expect(await result.json()).toEqual({ token: "new-opaque-session" });
    expect((await post("exchange", { requestId, verifier })).status).toBe(409);
    expect(state.createSession).toHaveBeenCalledOnce();
  });
  it("does not approve expired requests", async () => {
    const requestId = await start();
    state.rows.get(`outlook:${requestId}`)!.expire = new Date(0);
    expect((await post("approve", { requestId }, { "x-test-session": "approved-test-session" })).status).toBe(410);
    expect((await post("exchange", { requestId, verifier })).status).toBe(409);
  });
});
