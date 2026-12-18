import { Router, type IRouter } from "express";
import { GetGraphStatusResponse } from "@workspace/api-zod";
import { checkGraphHealth } from "../lib/graph-client";
import { getEmailProvider } from "../lib/email-store";
import { getTeamsProvider } from "../lib/teams-store";
import { getKbProvider } from "../lib/kb-store";

/**
 * Microsoft Graph connectivity status endpoint.
 * Reports email (Outlook), Teams, and SharePoint (KB) connectivity.
 * Surfaced in the cockpit nav bar.
 */
const router: IRouter = Router();

// Cache the status response for 30s — the nav bar polls every 15-30s and
// the underlying check requires an OAuth token round-trip to Azure AD.
let _statusCache: { payload: unknown; expires: number } | null = null;

router.get("/graph/status", async (_req, res) => {
  const emailSource = getEmailProvider().source;
  const teamsSource = getTeamsProvider().source;
  const kbProvider  = getKbProvider();
  const sharepointActive = kbProvider.source === "graph" || Boolean(kbProvider.hasSharePointDocuments);

  // When all services use mock (or have no Graph-backed SharePoint active), skip the token round-trip.
  if (emailSource === "mock" && teamsSource === "mock" && !sharepointActive) {
    res.json(
      GetGraphStatusResponse.parse({
        email:      { status: "missing_credentials", error: null },
        teams:      { status: "missing_credentials", error: null },
        sharepoint: { status: "missing_credentials", error: null },
      }),
    );
    return;
  }

  // Return cached status when fresh (30s TTL).
  if (_statusCache && _statusCache.expires > Date.now()) {
    res.json(_statusCache.payload);
    return;
  }

  // At least one live provider is active — acquire a token once and reuse.
  const health = await checkGraphHealth();

  const payload = GetGraphStatusResponse.parse({
    email: emailSource === "mock"
      ? { status: "missing_credentials", error: null }
      : { status: health.status, error: health.error },
    teams: teamsSource === "mock"
      ? { status: "missing_credentials", error: null }
      : { status: health.status, error: health.error },
    sharepoint: !sharepointActive
      ? { status: "missing_credentials", error: null }
      : { status: health.status, error: health.error },
  });
  _statusCache = { payload, expires: Date.now() + 30_000 };
  res.json(payload);
});

export default router;
