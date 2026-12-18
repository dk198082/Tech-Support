import crypto from "crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { GetMicrosoftAuthStatusResponse } from "@workspace/api-zod";
import type { AuthUser } from "@workspace/api-zod";
import {
  buildAuthorizeUrl,
  deleteMicrosoftTokens,
  exchangeCodeForTokens,
  fetchMicrosoftIdentity,
  generatePkce,
  getDelegatedTokenState,
  isMicrosoftOAuthConfigured,
  saveMicrosoftTokens,
} from "../lib/microsoft-auth";
import { handleNotification } from "../lib/teams-subscriptions";
import { removePersonalMailboxSubscription } from "../lib/teams-subscriptions";

/**
 * Microsoft delegated OAuth routes (Teams integration) + Graph webhook.
 *
 * GET  /auth/microsoft/begin     — start the Authorization Code + PKCE flow
 * GET  /auth/microsoft/callback  — complete the flow, store encrypted tokens
 * GET  /auth/microsoft/status    — connection status for the current agent
 * POST /teams/webhook            — Graph change-notification receiver
 *
 * begin/callback run in a popup opened by the cockpit; the callback page
 * posts `{ type: "microsoft-connected" }` to the opener and closes itself.
 * The webhook must stay public (Graph cannot send session cookies).
 */
const router: IRouter = Router();

const OAUTH_COOKIE_TTL = 10 * 60 * 1000;

function setOauthCookie(res: Response, name: string, value: string) {
  res.cookie(name, value, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: OAUTH_COOKIE_TTL,
  });
}

function getOrigin(req: Request): string {
  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers["x-forwarded-host"] || req.headers["host"] || "localhost";
  return `${proto}://${host}`;
}

/** Escape a string for safe interpolation into HTML text content. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Small HTML page shown at the end of the popup flow. `message` may contain
 * attacker-influenced values (OAuth error_description, tenant display names),
 * so it is always HTML-escaped before rendering.
 */
function popupResultPage(success: boolean, message: string): string {
  const payload = JSON.stringify({ type: success ? "microsoft-connected" : "microsoft-connect-failed" });
  return `<!doctype html><html><body style="font-family:system-ui;padding:2rem;text-align:center">
<p>${escapeHtml(message)}</p>
<script>
  if (window.opener) { window.opener.postMessage(${payload}, window.location.origin); }
  setTimeout(function () { window.close(); }, ${success ? 400 : 4000});
</script>
</body></html>`;
}

router.get("/auth/microsoft/begin", (req: Request, res: Response) => {
  const user = req.user as AuthUser | undefined;
  if (!req.isAuthenticated() || !user?.id) {
    res.status(401).send(popupResultPage(false, "Please log in to the cockpit first."));
    return;
  }
  if (!isMicrosoftOAuthConfigured()) {
    res.status(503).send(popupResultPage(false, "Microsoft Graph credentials are not configured on the server."));
    return;
  }

  const { verifier, challenge } = generatePkce();
  const state = crypto.randomBytes(24).toString("base64url");
  const redirectUri = `${getOrigin(req)}/api/auth/microsoft/callback`;

  const url = buildAuthorizeUrl({ redirectUri, state, codeChallenge: challenge });
  if (!url) {
    res.status(503).send(popupResultPage(false, "Could not build the Microsoft sign-in URL."));
    return;
  }

  setOauthCookie(res, "ms_code_verifier", verifier);
  setOauthCookie(res, "ms_state", state);
  res.redirect(url);
});

router.get("/auth/microsoft/callback", async (req: Request, res: Response) => {
  const user = req.user as AuthUser | undefined;
  if (!req.isAuthenticated() || !user?.id) {
    res.status(401).send(popupResultPage(false, "Your cockpit session expired — please log in and retry."));
    return;
  }

  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const verifier = req.cookies?.ms_code_verifier as string | undefined;
  const expectedState = req.cookies?.ms_state as string | undefined;

  res.clearCookie("ms_code_verifier", { path: "/" });
  res.clearCookie("ms_state", { path: "/" });

  if (req.query.error) {
    const desc = typeof req.query.error_description === "string" ? req.query.error_description : String(req.query.error);
    res.status(400).send(popupResultPage(false, `Microsoft sign-in was not completed: ${desc}`));
    return;
  }
  if (!code || !verifier || !expectedState || state !== expectedState) {
    res.status(400).send(popupResultPage(false, "Sign-in state mismatch — please try connecting again."));
    return;
  }

  const redirectUri = `${getOrigin(req)}/api/auth/microsoft/callback`;
  const tokens = await exchangeCodeForTokens({ code, codeVerifier: verifier, redirectUri });
  if (!tokens) {
    res.status(502).send(popupResultPage(false, "Token exchange with Microsoft failed — please try again."));
    return;
  }

  const identity = await fetchMicrosoftIdentity(tokens.access_token);
  await saveMicrosoftTokens(user.id, tokens, identity);

  res.send(popupResultPage(true, `Microsoft account connected${identity.displayName ? ` as ${identity.displayName}` : ""}.`));
});

router.delete("/auth/microsoft", async (req: Request, res: Response) => {
  const user = req.user as AuthUser | undefined;
  if (!req.isAuthenticated() || !user?.id) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const state = await getDelegatedTokenState(user.id);
  await removePersonalMailboxSubscription(
    user.id,
    state.status === "valid" ? state.token.accessToken : undefined,
  );
  await deleteMicrosoftTokens(user.id);
  res.sendStatus(204);
});

/**
 * Public diagnostic endpoint — no secrets, no auth required.
 * Returns the exact redirect_uri the server will send to Microsoft during the
 * OAuth flow so that an admin can copy it into the Azure AD app registration
 * without having to guess or reverse-engineer the value.
 *
 * Example response:
 *   { "redirectUri": "https://example.replit.app/api/auth/microsoft/callback",
 *     "configured": true,
 *     "note": "Add this URI to your Azure AD app registration → Authentication → Redirect URIs." }
 */
router.get("/auth/microsoft/config", (req: Request, res: Response) => {
  const redirectUri = `${getOrigin(req)}/api/auth/microsoft/callback`;
  res.json({
    redirectUri,
    configured: isMicrosoftOAuthConfigured(),
    note: "Add the redirectUri above to your Azure AD app registration → Authentication → Redirect URIs.",
  });
});

router.get("/auth/microsoft/status", async (req: Request, res: Response) => {
  const user = req.user as AuthUser | undefined;
  if (!req.isAuthenticated() || !user?.id) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  // Uses the tri-state token resolver (refreshing if near expiry) so that a
  // dead refresh token surfaces as reconnectRequired rather than "connected".
  const state = await getDelegatedTokenState(user.id);
  res.json(
    GetMicrosoftAuthStatusResponse.parse({
      connected: state.status === "valid",
      reconnectRequired: state.status === "reconnect_required",
      configured: isMicrosoftOAuthConfigured(),
      email: state.status === "none" ? null : state.status === "valid" ? state.token.email : state.email,
      displayName:
        state.status === "none" ? null : state.status === "valid" ? state.token.displayName : state.displayName,
    }),
  );
});

/**
 * Graph change-notification webhook.
 * On subscription creation Graph sends `?validationToken=...` and expects it
 * echoed back as text/plain within 10 seconds. Real notifications are POSTed
 * as JSON and must be answered with 202 quickly.
 */
router.post("/teams/webhook", async (req: Request, res: Response) => {
  const validationToken = req.query.validationToken;
  if (typeof validationToken === "string") {
    res.status(200).type("text/plain").send(validationToken);
    return;
  }

  const body = req.body as {
    value?: Array<{ subscriptionId?: string; clientState?: string; tenantId?: string; resource?: string }>;
  } | undefined;
  for (const note of body?.value ?? []) {
    if (note.subscriptionId) {
      await handleNotification(note.subscriptionId, note.clientState);
    }
  }
  res.sendStatus(202);
});

export default router;
