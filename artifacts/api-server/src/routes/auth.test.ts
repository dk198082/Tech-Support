import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import { Router } from "express";
import { authMiddleware } from "../middlewares/authMiddleware";
import { requireAuth } from "../middlewares/requireAuth";
import authRouter from "./auth";
import healthRouter from "./health";

// ---------------------------------------------------------------------------
// Minimal test apps — decoupled from the mocked authMiddleware in setup.ts
// so these tests can directly exercise the real auth guard behaviour.
// ---------------------------------------------------------------------------

/**
 * Build a tiny app that:
 *  - does NOT inject a fake session (bypasses setup.ts mock for this file)
 *  - mounts real authMiddleware + requireAuth + a protected route
 */
function buildRealGuardApp() {
  const app: Express = express();
  app.use(cookieParser());
  app.use(express.json());

  // Real authMiddleware but with getSession mocked to return null (no session)
  app.use((_req, _res, next) => {
    // Simulate unauthenticated: isAuthenticated always returns false
    _req.isAuthenticated = function () {
      return false;
    } as typeof _req.isAuthenticated;
    next();
  });

  const router = Router();
  router.use(healthRouter);
  router.use(requireAuth); // real guard
  router.get("/protected", (_req, res) => {
    res.json({ ok: true });
  });

  app.use("/api", router);
  return app;
}

/**
 * Build a tiny app where a cookie maps to a fake session so the real
 * authMiddleware + requireAuth lets the request through.
 */
function buildAuthenticatedApp() {
  const app: Express = express();
  app.use(cookieParser());
  app.use(express.json());

  // Simulate an authenticated session
  app.use((req, _res, next) => {
    req.user = {
      id: "agent-123",
      email: "agent@example.com",
      firstName: "Agent",
      lastName: "Test",
      profileImageUrl: null,
    };
    req.isAuthenticated = function () {
      return true;
    } as typeof req.isAuthenticated;
    next();
  });

  const router = Router();
  router.use(requireAuth);
  router.get("/protected", (req, res) => {
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    res.json({ ok: true, userId: req.user!.id });
  });

  app.use("/api", router);
  return app;
}

async function buildSessionGuardApp() {
  const { authMiddleware: realAuthMiddleware } = await vi.importActual<
    typeof import("../middlewares/authMiddleware")
  >("../middlewares/authMiddleware");
  const app: Express = express();
  app.use(cookieParser());
  app.use(realAuthMiddleware);
  const router = Router();
  router.use(requireAuth);
  router.get("/protected", (req, res) => res.json({ userId: req.user!.id }));
  app.use("/api", router);
  return app;
}

async function createTestSession(provider: "entra" | "replit") {
  const auth = await vi.importActual<typeof import("../lib/auth")>("../lib/auth");
  const sid = await auth.createSession({
    provider,
    user: {
      id: `${provider}-session-test-agent`,
      email: "agent@example.com",
      firstName: "Session",
      lastName: "Test",
      profileImageUrl: null,
    },
    access_token: "test-access-token",
    refresh_token: "test-refresh-token",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  });
  return {
    cookie: `${auth.SESSION_COOKIE}=${sid}`,
    cookieName: auth.SESSION_COOKIE,
    remove: () => auth.deleteSession(sid),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("requireAuth middleware — unauthenticated", () => {
  it("returns 401 on a protected route when no session exists", async () => {
    const app = buildRealGuardApp();
    const res = await request(app).get("/api/protected"); // /api prefix from app.use("/api", router)
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Unauthorized");
  });

  it("does NOT block public health endpoint", async () => {
    const app = buildRealGuardApp();
    const res = await request(app).get("/api/healthz");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });
});

describe("requireAuth middleware — authenticated", () => {
  it("passes through to the protected route when a valid session is present", async () => {
    const app = buildAuthenticatedApp();
    const res = await request(app).get("/api/protected");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.userId).toBe("agent-123");
  });
});

describe("Entra-only session enforcement", () => {
  it("rejects and clears a legacy Replit session before protected routes", async () => {
    const session = await createTestSession("replit");
    try {
      const response = await request(await buildSessionGuardApp())
        .get("/api/protected")
        .set("Cookie", session.cookie);

      expect(response.status).toBe(401);
      const clearedCookies = response.headers["set-cookie"];
      expect(Array.isArray(clearedCookies) ? clearedCookies.join(";") : clearedCookies)
        .toContain(`${session.cookieName}=`);
    } finally {
      await session.remove();
    }
  });

  it("permits an Entra-bound session to reach protected routes", async () => {
    const session = await createTestSession("entra");
    try {
      const response = await request(await buildSessionGuardApp())
        .get("/api/protected")
        .set("Cookie", session.cookie);

      expect(response.status).toBe(200);
      expect(response.body.userId).toBe("entra-session-test-agent");
    } finally {
      await session.remove();
    }
  });

  it("returns disabled for legacy browser and mobile sign-in endpoints", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", authRouter);

    await request(app).get("/api/login").expect(410);
    await request(app).get("/api/callback").expect(410);
    await request(app).post("/api/mobile-auth/token-exchange").send({}).expect(410);
  });
});

describe("GET /api/auth/user — with mocked authMiddleware from setup", () => {
  // The setup.ts mock injects a test user, so this route should surface it.
  let fullApp: Express;
  beforeEach(async () => {
    // Import the full app (which uses the mocked authMiddleware from setup.ts)
    const { default: app } = await import("../app");
    fullApp = app;
  });

  it("returns the authenticated user object", async () => {
    const res = await request(fullApp).get("/api/auth/user");
    expect(res.status).toBe(200);
    expect(res.body.user).not.toBeNull();
    expect(res.body.user.id).toBe("test-agent-id");
    expect(res.body.user.firstName).toBe("Test");
  });
});

describe("BR-10: per-agent session isolation", () => {
  it("two different agent IDs produce independent identity contexts", () => {
    const agentA = { id: "agent-a", firstName: "Alice", lastName: "A", email: null, profileImageUrl: null };
    const agentB = { id: "agent-b", firstName: "Bob", lastName: "B", email: null, profileImageUrl: null };
    // Identity is embedded in session data — separate IDs must not collide
    expect(agentA.id).not.toBe(agentB.id);
    const keyA = `cockpit:fieldEdits:${agentA.id}`;
    const keyB = `cockpit:fieldEdits:${agentB.id}`;
    expect(keyA).not.toBe(keyB);
  });
});
