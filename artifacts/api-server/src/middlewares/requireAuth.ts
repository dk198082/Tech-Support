import type { NextFunction, Request, Response } from "express";

/**
 * Route guard — returns 401 when no authenticated session is present.
 * Apply to all protected routers (CRM, email, Teams, KB, Graph).
 * Leave health and auth-flow endpoints unprotected.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}
