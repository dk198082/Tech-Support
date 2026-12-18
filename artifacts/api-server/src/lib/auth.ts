import crypto from 'crypto';
import type { AuthUser } from '@workspace/api-zod';
import { db, sessionsTable } from '@workspace/db';
import { eq } from 'drizzle-orm';
import { type Request, type Response } from 'express';
import * as client from 'openid-client';

export const ISSUER_URL = process.env.ISSUER_URL ?? 'https://replit.com/oidc';
export const SESSION_COOKIE = 'sid';
export const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
export const ENTRA_TENANT_ID = process.env.GRAPH_TENANT_ID ?? '';
export const ENTRA_CLIENT_ID = process.env.GRAPH_CLIENT_ID ?? '';
export const ENTRA_CLIENT_SECRET = process.env.GRAPH_CLIENT_SECRET ?? '';

export interface SessionData {
  user: AuthUser;
  access_token: string;
  refresh_token?: string;
  expires_at?: number;
  provider?: 'replit' | 'entra';
}

let oidcConfig: client.Configuration | null = null;
let entraOidcConfig: client.Configuration | null = null;

export async function getOidcConfig(): Promise<client.Configuration> {
  if (!oidcConfig) {
    oidcConfig = await client.discovery(
      new URL(ISSUER_URL),
      process.env.REPL_ID!,
    );
  }
  return oidcConfig;
}

export function isEntraAuthConfigured(): boolean {
  return Boolean(
    ENTRA_TENANT_ID &&
    ENTRA_CLIENT_ID &&
    ENTRA_CLIENT_SECRET &&
    getCanonicalAppOrigin(),
  );
}

/**
 * Authentication redirects must never be constructed from incoming Host or
 * forwarding headers. Production deployments provide a fixed public origin;
 * Replit's managed HTTPS dev domain is safe only for local development.
 */
export function getCanonicalAppOrigin(): string | null {
  const configured = process.env.PUBLIC_APP_ORIGIN?.trim()
    || (process.env.NODE_ENV === "development" && process.env.REPLIT_DEV_DOMAIN
      ? `https://${process.env.REPLIT_DEV_DOMAIN}`
      : "");
  if (!configured) return null;
  try {
    const url = new URL(configured);
    // if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    //   return null;
    // }
    const isLocalDevelopment =
        process.env.NODE_ENV === "development" &&
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname);

      if (
        (url.protocol !== "https:" && !isLocalDevelopment) ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash
      ) {
        return null;
      }
    return url.origin;
  } catch {
    return null;
  }
}

export function getEntraCallbackUrl(): string | null {
  const origin = getCanonicalAppOrigin();
  return origin ? `${origin}/api/auth/entra/callback` : null;
}

/**
 * Turns an application-local return target into a normalized path. OIDC
 * redirects must not trust a leading slash alone: special URL parsers treat a
 * backslash network path as an external origin, including when the slash is
 * percent encoded.
 */
export function getSafeReturnPath(value: unknown): string {
  const origin = getCanonicalAppOrigin();
  if (!origin || typeof value !== "string" || value.length > 2048) return "/";

  let decoded = value;
  for (let depth = 0; depth < 3; depth++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return "/";
    }
  }
  if (decoded.includes("\\")) return "/";

  try {
    const target = new URL(value, origin);
    if (target.origin !== origin) return "/";
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return "/";
  }
}

export async function getEntraOidcConfig(): Promise<client.Configuration> {
  if (!isEntraAuthConfigured()) {
    throw new Error('Azure Entra authentication is not configured');
  }
  if (!entraOidcConfig) {
    entraOidcConfig = await client.discovery(
      new URL(`https://login.microsoftonline.com/${ENTRA_TENANT_ID}/v2.0`),
      ENTRA_CLIENT_ID,
      ENTRA_CLIENT_SECRET,
    );
  }
  return entraOidcConfig;
}

export async function createSession(data: SessionData): Promise<string> {
  const sid = crypto.randomBytes(32).toString('hex');
  await db.insert(sessionsTable).values({
    sid,
    sess: data as unknown as Record<string, unknown>,
    expire: new Date(Date.now() + SESSION_TTL),
  });
  return sid;
}

export async function getSession(sid: string): Promise<SessionData | null> {
  const [row] = await db
    .select()
    .from(sessionsTable)
    .where(eq(sessionsTable.sid, sid));

  if (!row || row.expire < new Date()) {
    if (row) await deleteSession(sid);
    return null;
  }

  return row.sess as unknown as SessionData;
}

export async function updateSession(
  sid: string,
  data: SessionData,
): Promise<void> {
  await db
    .update(sessionsTable)
    .set({
      sess: data as unknown as Record<string, unknown>,
      expire: new Date(Date.now() + SESSION_TTL),
    })
    .where(eq(sessionsTable.sid, sid));
}

export async function deleteSession(sid: string): Promise<void> {
  await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
}

export async function clearSession(res: Response, sid?: string): Promise<void> {
  if (sid) await deleteSession(sid);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

export function getSessionId(req: Request): string | undefined {
  const authHeader = req.headers['authorization'];
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  return req.cookies?.[SESSION_COOKIE];
}
