import { Router, type IRouter, type Request, type Response } from "express";
import { db, entraIdentitiesTable, usersTable } from "@workspace/db";
import type { AuthUser } from "@workspace/api-zod";
import * as oidc from "openid-client";
import { and, eq } from "drizzle-orm";
import { logger } from "../lib/logger";
import {
  createSession,
  ENTRA_CLIENT_ID,
  ENTRA_TENANT_ID,
  getEntraCallbackUrl,
  getEntraOidcConfig,
  getSafeReturnPath,
  isEntraAuthConfigured,
  SESSION_COOKIE,
  SESSION_TTL,
  type SessionData,
} from "../lib/auth";
import { ensureEntraIdentitiesTable } from "../lib/entra-identity-store";

const router: IRouter = Router();
const OIDC_COOKIE_TTL = 10 * 60 * 1000;

function setOidcCookie(res: Response, name: string, value: string) {
  res.cookie(name, value, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: OIDC_COOKIE_TTL,
  });
}

function clearOidcCookies(res: Response) {
  for (const name of ["entra_code_verifier", "entra_nonce", "entra_state", "entra_return_to"]) {
    res.clearCookie(name, { path: "/" });
  }
}

function redirectWithError(res: Response, returnTo: string) {
  const separator = returnTo.includes("?") ? "&" : "?";
  res.redirect(`${returnTo}${separator}authError=entra`);
}

function setSessionCookie(res: Response, sid: string) {
  res.cookie(SESSION_COOKIE, sid, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL,
  });
}

function claimString(claims: Record<string, unknown>, ...names: string[]): string | null {
  for (const name of names) {
    const value = claims[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

type ApprovedMigration = {
  tenantId: string;
  objectId: string;
  email: string;
};

/**
 * Allows an administrator-reviewed legacy account migration to complete from
 * the normal Entra callback. This is intentionally an exact, production
 * configuration allowlist: email-only linking remains disabled.
 *
 * The value is a JSON array so an administrator can approve a small batch
 * before the next deployment. Once a binding exists, this path is no longer
 * used for that principal.
 */
export function isApprovedMigration(tenantId: string, objectId: string, email: string): boolean {
  const raw = process.env.ENTRA_APPROVED_MIGRATIONS?.trim();
  if (!raw) return false;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return false;
    return parsed.some((value): value is ApprovedMigration => {
      if (!value || typeof value !== "object") return false;
      const record = value as Record<string, unknown>;
      return (
        record.tenantId === tenantId &&
        record.objectId === objectId &&
        typeof record.email === "string" &&
        record.email.trim().toLowerCase() === email.trim().toLowerCase()
      );
    });
  } catch (error) {
    logger.error({ err: error }, "Invalid ENTRA_APPROVED_MIGRATIONS configuration");
    return false;
  }
}

async function upsertEntraUser(claims: Record<string, unknown>) {
  const tenantId = claimString(claims, "tid");
  const objectId = claimString(claims, "oid");
  const subject = claimString(claims, "sub");
  if (!tenantId || (!objectId && !subject)) {
    throw new Error("Azure Entra ID token is missing a stable user identifier");
  }
  const email = claimString(claims, "email", "preferred_username")?.toLowerCase() ?? null;
  const firstName = claimString(claims, "given_name");
  const lastName = claimString(claims, "family_name");
  const displayName = claimString(claims, "name");
  const displayParts = displayName?.split(/\s+/) ?? [];
  const userData = {
    id: `entra:${tenantId}:${objectId ?? subject}`,
    email,
    firstName: firstName ?? displayParts[0] ?? null,
    lastName: lastName ?? (displayParts.length > 1 ? displayParts.slice(1).join(" ") : null),
    profileImageUrl: null,
  };

  await ensureEntraIdentitiesTable();
  const [identity] = await db
    .select()
    .from(entraIdentitiesTable)
    .where(and(
      eq(entraIdentitiesTable.tenantId, tenantId),
      eq(entraIdentitiesTable.objectId, objectId ?? subject!),
    ))
    .limit(1);

  if (identity) {
    const [updated] = await db
      .update(usersTable)
      .set({
        email: userData.email,
        firstName: userData.firstName,
        lastName: userData.lastName,
        updatedAt: new Date(),
      })
      .where(eq(usersTable.id, identity.userId))
      .returning();
    return updated;
  }

  // Never attach a new Entra principal to an account by matching a mutable
  // email/UPN. Existing accounts must be linked through an explicit admin
  // migration, preventing reassigned addresses from inheriting case access or
  // delegated Microsoft tokens.
  const [sameEmailUser] = email
    ? await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, email)).limit(1)
    : [];
  if (sameEmailUser) {
    const bindingObjectId = objectId ?? subject!;
    if (!isApprovedMigration(tenantId, bindingObjectId, email!)) {
      throw new Error("This Entra account requires an administrator-managed account migration");
    }

    const [existingUserBinding] = await db
      .select()
      .from(entraIdentitiesTable)
      .where(eq(entraIdentitiesTable.userId, sameEmailUser.id))
      .limit(1);
    if (existingUserBinding && (
      existingUserBinding.tenantId !== tenantId ||
      existingUserBinding.objectId !== bindingObjectId
    )) {
      throw new Error("The existing TechDesk account is already bound to another Entra identity");
    }

    await db
      .insert(entraIdentitiesTable)
      .values({
        tenantId,
        objectId: bindingObjectId,
        userId: sameEmailUser.id,
      })
      .onConflictDoNothing();

    const [binding] = await db
      .select()
      .from(entraIdentitiesTable)
      .where(and(
        eq(entraIdentitiesTable.tenantId, tenantId),
        eq(entraIdentitiesTable.objectId, bindingObjectId),
      ))
      .limit(1);
    if (!binding || binding.userId !== sameEmailUser.id) {
      throw new Error("The approved Entra identity could not be bound to the TechDesk account");
    }

    const [updated] = await db
      .update(usersTable)
      .set({
        email: userData.email,
        firstName: userData.firstName,
        lastName: userData.lastName,
        updatedAt: new Date(),
      })
      .where(eq(usersTable.id, sameEmailUser.id))
      .returning();
    return updated;
  }

  const [user] = await db
    .insert(usersTable)
    .values(userData)
    .onConflictDoUpdate({
      target: usersTable.id,
      set: {
        email: userData.email,
        firstName: userData.firstName,
        lastName: userData.lastName,
        updatedAt: new Date(),
      },
    })
    .returning();
  await db.insert(entraIdentitiesTable).values({
    tenantId,
    objectId: objectId ?? subject!,
    userId: user.id,
  });
  return user;
}

router.get("/auth/entra/config", (req: Request, res: Response) => {
  res.json({
    configured: isEntraAuthConfigured(),
    redirectUri: getEntraCallbackUrl(),
  });
});

router.get("/auth/entra/login", async (req: Request, res: Response) => {
  if (!isEntraAuthConfigured()) {
    res.status(503).send("Azure Entra sign-in is not configured on the server.");
    return;
  }

  const returnTo = getSafeReturnPath(req.query.returnTo);
  const callbackUrl = getEntraCallbackUrl();
  if (!callbackUrl) {
    res.status(503).send("Azure Entra requires a valid PUBLIC_APP_ORIGIN configured with an HTTPS URL.");
    return;
  }
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);

  try {
    const config = await getEntraOidcConfig();
    const redirectTo = oidc.buildAuthorizationUrl(config, {
      redirect_uri: callbackUrl,
      scope: "openid profile email offline_access",
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      prompt: "select_account",
      state,
      nonce,
    });

    setOidcCookie(res, "entra_code_verifier", codeVerifier);
    setOidcCookie(res, "entra_nonce", nonce);
    setOidcCookie(res, "entra_state", state);
    setOidcCookie(res, "entra_return_to", returnTo);
    res.redirect(redirectTo.href);
  } catch (error) {
    logger.error({ err: error }, "Could not build Azure Entra login URL");
    res.status(503).send("Azure Entra sign-in is temporarily unavailable.");
  }
});

router.get("/auth/entra/callback", async (req: Request, res: Response) => {
  const returnTo = getSafeReturnPath(req.cookies?.entra_return_to);
  const codeVerifier = req.cookies?.entra_code_verifier;
  const nonce = req.cookies?.entra_nonce;
  const expectedState = req.cookies?.entra_state;
  clearOidcCookies(res);

  const callbackUrl = getEntraCallbackUrl();
  if (req.query.error || !callbackUrl || !codeVerifier || !nonce || !expectedState || req.query.state !== expectedState) {
    logger.warn(
      { hasCodeVerifier: Boolean(codeVerifier), hasNonce: Boolean(nonce), hasState: Boolean(expectedState) },
      "Azure Entra callback rejected",
    );
    redirectWithError(res, returnTo);
    return;
  }

  try {
    const config = await getEntraOidcConfig();
    const currentUrl = new URL(
      `${callbackUrl}?${new URL(req.url, `http://${req.headers.host}`).searchParams}`,
    );
    const tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
      pkceCodeVerifier: codeVerifier,
      expectedNonce: nonce,
      expectedState,
      idTokenExpected: true,
    });
    const claims = tokens.claims() as Record<string, unknown> | undefined;
    if (!claims) {
      redirectWithError(res, returnTo);
      return;
    }
    if (claimString(claims, "tid") !== ENTRA_TENANT_ID) {
      logger.warn({ tenant: claimString(claims, "tid") }, "Azure Entra callback tenant mismatch");
      redirectWithError(res, returnTo);
      return;
    }

    const dbUser = await upsertEntraUser(claims);
    const now = Math.floor(Date.now() / 1000);
    const sessionData: SessionData = {
      user: {
        id: dbUser.id,
        email: dbUser.email,
        firstName: dbUser.firstName,
        lastName: dbUser.lastName,
        profileImageUrl: dbUser.profileImageUrl,
      } satisfies AuthUser,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: tokens.expiresIn() ? now + tokens.expiresIn()! : claims.exp as number | undefined,
      provider: "entra",
    };
    const sid = await createSession(sessionData);
    setSessionCookie(res, sid);
    res.redirect(returnTo);
  } catch (error) {
    logger.warn({ err: error }, "Azure Entra authorization code exchange failed");
    redirectWithError(res, returnTo);
  }
});

export default router;