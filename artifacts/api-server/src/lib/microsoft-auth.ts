import crypto from "crypto";
import { db, pool, microsoftTokensTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { readGraphCredentials, GRAPH_BASE } from "./graph-client";
import { logger } from "./logger";

/**
 * Per-agent Microsoft delegated OAuth (Authorization Code + PKCE).
 *
 * Agents log in via Replit Auth; connecting a Microsoft work account is a
 * second, optional step used for Teams and agent-selected Outlook messages.
 * Support sending, background shared-mail processing and SharePoint remain
 * app-only. Outlook-selected support messages use delegated Mail.Read.Shared.
 *
 * Delegated scopes requested: Chat.ReadWrite, ChatMessage.Send, Mail.ReadWrite,
 * Mail.Read.Shared, Mail.Send, User.Read
 * (plus openid/profile/offline_access for identity + refresh tokens).
 *
 * Tokens are stored encrypted (AES-256-GCM keyed off SESSION_SECRET) in the
 * microsoft_tokens table, keyed by Replit user id.
 */

/**
 * Idempotent provisioning of the microsoft_tokens table. Deployed databases
 * are not covered by `drizzle-kit push` (a dev-time tool), so — matching the
 * pattern used by ensureTriageTable/runTechDeskMigration — the table is
 * created at startup with CREATE TABLE IF NOT EXISTS.
 */
export async function ensureMicrosoftTokensTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS microsoft_tokens (
      agent_id varchar PRIMARY KEY,
      access_token_enc text NOT NULL,
      refresh_token_enc text NOT NULL,
      expires_at timestamptz NOT NULL,
      email varchar,
      display_name varchar,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

/** Background jobs discover owners, never token ciphertext or other mailbox credentials. */
export async function listConnectedMicrosoftMailboxOwners(): Promise<Array<{ agentId: string; email: string }>> {
  const result = await pool.query<{ agent_id: string; email: string }>(
    "SELECT agent_id, email FROM microsoft_tokens WHERE NULLIF(TRIM(email), '') IS NOT NULL ORDER BY agent_id",
  );
  return result.rows.map(row => ({ agentId: row.agent_id, email: row.email }));
}

export const MICROSOFT_SCOPES = [
  "openid",
  "profile",
  "offline_access",
  "https://graph.microsoft.com/Chat.ReadWrite",
  "https://graph.microsoft.com/ChatMessage.Send",
  "https://graph.microsoft.com/Mail.ReadWrite",
  "https://graph.microsoft.com/Mail.Read.Shared",
  "https://graph.microsoft.com/Mail.Send",
  "https://graph.microsoft.com/User.Read",
].join(" ");

// ---------------------------------------------------------------------------
// Encryption helpers (AES-256-GCM, key derived from SESSION_SECRET)
// ---------------------------------------------------------------------------

function getKey(): Buffer {
  const secret = process.env["SESSION_SECRET"];
  if (!secret) throw new Error("SESSION_SECRET is required to encrypt Microsoft tokens");
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptToken(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${enc.toString("base64")}`;
}

export function decryptToken(payload: string): string {
  const [ivB64, tagB64, dataB64] = payload.split(".");
  if (!ivB64 || !tagB64 || !dataB64) throw new Error("Malformed encrypted token");
  const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}

// ---------------------------------------------------------------------------
// OAuth endpoints
// ---------------------------------------------------------------------------

function tenantBase(): string | null {
  const creds = readGraphCredentials();
  if (!creds.ok) return null;
  return `https://login.microsoftonline.com/${creds.creds.tenantId}/oauth2/v2.0`;
}

export function isMicrosoftOAuthConfigured(): boolean {
  return readGraphCredentials().ok;
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export function generatePkce(): PkcePair {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function buildAuthorizeUrl(opts: {
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string | null {
  const base = tenantBase();
  const creds = readGraphCredentials();
  if (!base || !creds.ok) return null;
  const params = new URLSearchParams({
    client_id: creds.creds.clientId,
    response_type: "code",
    redirect_uri: opts.redirectUri,
    response_mode: "query",
    scope: MICROSOFT_SCOPES,
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${base}/authorize?${params.toString()}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  error?: string;
  error_description?: string;
}

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse | null> {
  const base = tenantBase();
  if (!base) return null;
  const res = await fetch(`${base}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = (await res.json()) as TokenResponse;
  if (!res.ok || !data.access_token) {
    logger.warn(
      { status: res.status, error: data.error, description: data.error_description },
      "Microsoft token request failed",
    );
    return null;
  }
  return data;
}

export async function exchangeCodeForTokens(opts: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<TokenResponse | null> {
  const creds = readGraphCredentials();
  if (!creds.ok) return null;
  return tokenRequest(
    new URLSearchParams({
      client_id: creds.creds.clientId,
      client_secret: creds.creds.clientSecret,
      grant_type: "authorization_code",
      code: opts.code,
      code_verifier: opts.codeVerifier,
      redirect_uri: opts.redirectUri,
      scope: MICROSOFT_SCOPES,
    }),
  );
}

async function refreshTokens(refreshToken: string): Promise<TokenResponse | null> {
  const creds = readGraphCredentials();
  if (!creds.ok) return null;
  return tokenRequest(
    new URLSearchParams({
      client_id: creds.creds.clientId,
      client_secret: creds.creds.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      scope: MICROSOFT_SCOPES,
    }),
  );
}

// ---------------------------------------------------------------------------
// Token store
// ---------------------------------------------------------------------------

export interface MicrosoftIdentity {
  email: string | null;
  displayName: string | null;
}

/** Fetch /me with a delegated token to learn the agent's Microsoft identity. */
export async function fetchMicrosoftIdentity(accessToken: string): Promise<MicrosoftIdentity> {
  try {
    const res = await fetch(`${GRAPH_BASE}/me?$select=displayName,mail,userPrincipalName`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return { email: null, displayName: null };
    const me = (await res.json()) as { displayName?: string; mail?: string; userPrincipalName?: string };
    return {
      email: me.mail ?? me.userPrincipalName ?? null,
      displayName: me.displayName ?? null,
    };
  } catch {
    return { email: null, displayName: null };
  }
}

export async function saveMicrosoftTokens(
  agentId: string,
  tokens: { access_token: string; refresh_token?: string; expires_in: number },
  identity: MicrosoftIdentity,
): Promise<void> {
  const row = {
    agentId,
    accessTokenEnc: encryptToken(tokens.access_token),
    refreshTokenEnc: encryptToken(tokens.refresh_token ?? ""),
    expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    email: identity.email,
    displayName: identity.displayName,
  };
  await db
    .insert(microsoftTokensTable)
    .values(row)
    .onConflictDoUpdate({
      target: microsoftTokensTable.agentId,
      set: { ...row, updatedAt: new Date() },
    });
}

export async function deleteMicrosoftTokens(agentId: string): Promise<void> {
  await db.delete(microsoftTokensTable).where(eq(microsoftTokensTable.agentId, agentId));
}

export interface DelegatedGraphToken {
  accessToken: string;
  email: string | null;
  displayName: string | null;
}

/**
 * Tri-state delegated-auth result. Distinguishing "never connected" from
 * "connected but the token can no longer be refreshed" matters: a formerly
 * linked agent must NEVER silently drop to the app-only/email-fallback path —
 * they get a reconnect-required error instead.
 */
export type DelegatedTokenState =
  | { status: "none" }
  | { status: "valid"; token: DelegatedGraphToken }
  | { status: "reconnect_required"; email: string | null; displayName: string | null };

/** Refresh window: renew tokens that expire within 5 minutes. */
const REFRESH_WINDOW_MS = 5 * 60 * 1000;

/**
 * Resolve the agent's delegated Graph token, auto-refreshing when within
 * 5 minutes of expiry. The stored row is preserved on refresh failure so the
 * caller can tell the agent to reconnect (state "reconnect_required").
 */
export async function getDelegatedTokenState(agentId: string): Promise<DelegatedTokenState> {
  const [row] = await db
    .select()
    .from(microsoftTokensTable)
    .where(eq(microsoftTokensTable.agentId, agentId));
  if (!row) return { status: "none" };

  const reconnect: DelegatedTokenState = {
    status: "reconnect_required",
    email: row.email,
    displayName: row.displayName,
  };

  let accessToken: string;
  try {
    accessToken = decryptToken(row.accessTokenEnc);
  } catch (err) {
    logger.warn({ err, agentId }, "Failed to decrypt Microsoft access token — reconnect required");
    return reconnect;
  }

  if (row.expiresAt.getTime() - Date.now() > REFRESH_WINDOW_MS) {
    return {
      status: "valid",
      token: { accessToken, email: row.email, displayName: row.displayName },
    };
  }

  // Token expired or expiring — refresh silently.
  let refreshToken = "";
  try {
    refreshToken = decryptToken(row.refreshTokenEnc);
  } catch {
    /* fallthrough to failure below */
  }
  if (!refreshToken) {
    logger.warn({ agentId }, "Microsoft token expired and no refresh token available");
    return reconnect;
  }

  const refreshed = await refreshTokens(refreshToken);
  if (!refreshed) {
    logger.warn({ agentId }, "Microsoft token refresh failed — agent must reconnect");
    return reconnect;
  }

  await saveMicrosoftTokens(
    agentId,
    { ...refreshed, refresh_token: refreshed.refresh_token ?? refreshToken },
    { email: row.email, displayName: row.displayName },
  );
  return {
    status: "valid",
    token: { accessToken: refreshed.access_token, email: row.email, displayName: row.displayName },
  };
}

/** Connection status for the cockpit UI. */
export async function getMicrosoftStatus(agentId: string): Promise<{
  connected: boolean;
  email: string | null;
  displayName: string | null;
}> {
  const [row] = await db
    .select({
      email: microsoftTokensTable.email,
      displayName: microsoftTokensTable.displayName,
    })
    .from(microsoftTokensTable)
    .where(eq(microsoftTokensTable.agentId, agentId));
  if (!row) return { connected: false, email: null, displayName: null };
  return { connected: true, email: row.email, displayName: row.displayName };
}
