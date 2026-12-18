import { vi } from "vitest";
import type { NextFunction, Request, Response } from "express";

/**
 * Inject a fake authenticated agent on every request so existing route tests
 * exercise their real assertions instead of hitting the 401 guard.
 *
 * Individual test suites that need to assert 401 behaviour can vi.mock
 * requireAuth directly inside their own describe block.
 */
vi.mock("../middlewares/authMiddleware", () => ({
  authMiddleware: (req: Request, _res: Response, next: NextFunction) => {
    (req as unknown as Record<string, unknown>).user = {
      id: "test-agent-id",
      email: "test@example.com",
      firstName: "Test",
      lastName: "Agent",
      profileImageUrl: null,
    };
    req.isAuthenticated = function (
      this: Request,
    ): this is Request & { user: NonNullable<Request["user"]> } {
      return true;
    };
    next();
  },
}));
