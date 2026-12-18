import { ConfidentialClientApplication, type Configuration } from "@azure/msal-node";
import { logger } from "./logger";

/**
 * Shared Microsoft Graph MSAL client.
 *
 * Reads GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET from the
 * environment and acquires app-only tokens via the client-credentials flow.
 * Returns null (never throws) when credentials are absent — callers fall
 * back to mock data in that case.
 *
 * Required Azure AD app permissions (application, not delegated):
 *   Mail.Read, Mail.ReadWrite, Mail.Send, MailboxFolder.Read.All
 *   User.Read.All                    — employee directory
 *   Sites.Read.All, Sites.ReadWrite.All, Sites.Selected — SharePoint KB
 *   Chat.Create, Chat.ReadWrite.All  — create chats and manage members
 *   Chat.Read.All                    — read stored case-thread history for
 *                                      authenticated agents outside a chat
 *
 * Note: there is NO Graph application permission that allows posting messages
 * to live (non-migration) Teams chats with app-only tokens.  Teamwork.Migrate.All
 * only applies to chats created in import/migration mode.  The backend
 * automatically falls back to email when the message post is blocked.
 */

export interface GraphCredentials {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

export function readGraphCredentials():
  | { ok: true; creds: GraphCredentials }
  | { ok: false; missing: string[] } {
  const tenantId = process.env["GRAPH_TENANT_ID"];
  const clientId = process.env["GRAPH_CLIENT_ID"];
  const clientSecret = process.env["GRAPH_CLIENT_SECRET"];
  const missing: string[] = [];
  if (!tenantId) missing.push("GRAPH_TENANT_ID");
  if (!clientId) missing.push("GRAPH_CLIENT_ID");
  if (!clientSecret) missing.push("GRAPH_CLIENT_SECRET");
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, creds: { tenantId: tenantId!, clientId: clientId!, clientSecret: clientSecret! } };
}

let _msalApp: ConfidentialClientApplication | null = null;

function getMsalApp(): ConfidentialClientApplication | null {
  if (_msalApp) return _msalApp;
  const result = readGraphCredentials();
  if (!result.ok) return null;
  const config: Configuration = {
    auth: {
      clientId: result.creds.clientId,
      authority: `https://login.microsoftonline.com/${result.creds.tenantId}`,
      clientSecret: result.creds.clientSecret,
    },
  };
  _msalApp = new ConfidentialClientApplication(config);
  return _msalApp;
}

/** Reset the cached MSAL app (e.g. after credential rotation). */
export function resetGraphClient(): void {
  _msalApp = null;
}

const GRAPH_SCOPE = "https://graph.microsoft.com/.default";

/**
 * Module-level token cache.
 * MSAL has its own internal cache but concurrent callers starting at the same
 * time can still race and both hit Azure AD. A simple TTL cache here prevents
 * duplicate round-trips and makes subsequent calls near-instant.
 */
let _tokenCache: { token: string; expiresAt: number } | null = null;

/** Reset the token cache (e.g. after credential rotation). */
export function resetGraphTokenCache(): void {
  _tokenCache = null;
}

/**
 * Acquire an access token. Returns null when credentials are absent or
 * token acquisition fails — callers should surface a graceful fallback.
 * Tokens are cached until 60s before their expiry to avoid clock-skew issues.
 */
export async function getGraphToken(): Promise<string | null> {
  // Return cached token while it's still fresh (60s buffer before expiry).
  if (_tokenCache && _tokenCache.expiresAt > Date.now()) {
    return _tokenCache.token;
  }
  const app = getMsalApp();
  if (!app) return null;
  try {
    const result = await app.acquireTokenByClientCredential({
      scopes: [GRAPH_SCOPE],
    });
    if (!result?.accessToken) return null;
    // Cache until expiry minus 60s (default 55 min if MSAL omits expiresOn).
    const expiresAt = result.expiresOn
      ? result.expiresOn.getTime() - 60_000
      : Date.now() + 55 * 60 * 1000;
    _tokenCache = { token: result.accessToken, expiresAt };
    return result.accessToken;
  } catch (err) {
    logger.warn({ err }, "Graph token acquisition failed");
    return null;
  }
}

/** Base URL for Graph API calls. */
export const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

export type GraphStatus = "connected" | "missing_credentials" | "error";

export interface GraphHealthCheck {
  status: GraphStatus;
  error: string | null;
}

/**
 * Lightweight connectivity check: attempts to acquire a token and confirms
 * the credential configuration is valid.
 */
export async function checkGraphHealth(): Promise<GraphHealthCheck> {
  const credsResult = readGraphCredentials();
  if (!credsResult.ok) {
    return { status: "missing_credentials", error: `Missing: ${credsResult.missing.join(", ")}` };
  }
  const token = await getGraphToken();
  if (!token) {
    return { status: "error", error: "Token acquisition failed — check credential values." };
  }
  return { status: "connected", error: null };
}
