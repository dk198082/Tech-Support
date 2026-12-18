import { Router, type IRouter } from "express";

/**
 * Server configuration flags surfaced to the authenticated cockpit UI.
 * This lets the frontend know which optional integrations are available
 * without exposing credentials or internal env-var names.
 */
const router: IRouter = Router();

router.get("/config", (_req, res) => {
  res.json({
    sharedMailboxConfigured: true,
  });
});

export default router;
