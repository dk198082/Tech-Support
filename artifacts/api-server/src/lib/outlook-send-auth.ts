import { createRemoteJWKSet, jwtVerify } from "jose";
import { pool } from "@workspace/db";
import type { AuthUser } from "@workspace/api-zod";
import { ENTRA_CLIENT_ID, ENTRA_TENANT_ID } from "./auth.js";
import { OutlookError } from "./outlook-companion.js";

// Fixed tenant endpoint; never choose issuer, keys or audience from a token.
const keys = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
export async function verifyOutlookSendToken(token: string): Promise<AuthUser> {
  if (!ENTRA_CLIENT_ID || !/^[0-9a-f-]{36}$/i.test(ENTRA_TENANT_ID)) {
    throw new OutlookError(503, "Office single sign-on is not configured for the subject check.");
  }
  let jwks = keys.get(ENTRA_TENANT_ID);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${ENTRA_TENANT_ID}/discovery/v2.0/keys`),
      { timeoutDuration: 4000 });
    keys.set(ENTRA_TENANT_ID, jwks);
  }
  let payload;
  try {
    ({ payload } = await jwtVerify(token, jwks, {
      algorithms: ["RS256"],
      issuer: `https://login.microsoftonline.com/${ENTRA_TENANT_ID}/v2.0`,
      audience: ENTRA_CLIENT_ID,
      requiredClaims: ["exp", "iat", "tid", "oid", "scp"],
      clockTolerance: 30,
    }));
  } catch {
    throw new OutlookError(401, "Outlook could not validate your work account. Open TechDesk and reconnect before sending.");
  }
  if (payload.tid !== ENTRA_TENANT_ID || typeof payload.oid !== "string"
    || typeof payload.scp !== "string" || !payload.scp.split(" ").includes("access_as_user")) {
    throw new OutlookError(403, "This token is not authorized for TechDesk's Outlook subject check.");
  }
  // Reuse immutable tenant/object bindings. Never link users from an email
  // claim, create accounts at send time, or accept a Microsoft Graph token.
  const result = await pool.query<AuthUser>(
    `SELECT u.id, u.email, u.first_name AS "firstName", u.last_name AS "lastName", u.profile_image_url AS "profileImageUrl"
       FROM entra_identities e JOIN users u ON u.id = e.user_id
      WHERE e.tenant_id = $1 AND e.object_id = $2`,
    [ENTRA_TENANT_ID, payload.oid],
  );
  if (!result.rows[0]) throw new OutlookError(403, "Sign in to TechDesk with this work account before sending case replies.");
  return result.rows[0];
}
