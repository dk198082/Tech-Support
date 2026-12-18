import { Router } from "express";
import { ResumeOutlookAuthenticationBody } from "@workspace/api-zod";
import { createHash, randomBytes } from "node:crypto";
import { pool } from "@workspace/db";
import { BeginOutlookAuthenticationBody, ApproveOutlookAuthenticationBody, ExchangeOutlookAuthenticationBody } from "@workspace/api-zod";
import { createSession, getSession, getSessionId, getCanonicalAppOrigin, deleteSession, SESSION_TTL } from "../lib/auth";
import { requireAuth } from "../middlewares/requireAuth";

export const outlookAuthRouter = Router();
const starts = new Map<string, { count: number; until: number }>();
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const resumeCookie = "__Secure-techdesk-outlook";
const resumeOptions = { httpOnly: true, secure: true, sameSite: "none" as const, partitioned: true, path: "/api/outlook/auth" };

// The cookie is not accepted by the general API auth middleware. It can only
// restore a previously approved session through this same-origin POST.
outlookAuthRouter.post("/outlook/auth/resume", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!getCanonicalAppOrigin() || req.get("origin") !== getCanonicalAppOrigin()) {
    return void res.status(403).json({ error: "Open TechDesk from its approved host." });
  }
  const sid = req.cookies?.[resumeCookie];
  const input = ResumeOutlookAuthenticationBody.safeParse(req.body);
  const account = input.success ? input.data.account.trim().toLowerCase() : "";
  const session = typeof sid === "string" ? await getSession(sid) : null;
  if (!account || !session || session.provider !== "entra" || session.user.email?.toLowerCase() !== account) {
    res.clearCookie(resumeCookie, resumeOptions);
    return void res.status(401).json({ error: "Connect TechDesk to continue." });
  }
  res.json({ token: sid });
});

outlookAuthRouter.post("/outlook/auth/forget", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!getCanonicalAppOrigin() || req.get("origin") !== getCanonicalAppOrigin()) {
    return void res.status(403).json({ error: "Open TechDesk from its approved host." });
  }
  const sid = req.cookies?.[resumeCookie];
  if (typeof sid === "string") await deleteSession(sid);
  res.clearCookie(resumeCookie, resumeOptions);
  res.json({ forgotten: true });
});

outlookAuthRouter.use("/outlook/auth", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  const origin = req.get("origin");
  const canonical = getCanonicalAppOrigin();
  if (origin && (!canonical || origin !== canonical)) {
    res.status(403).json({ error: "Open the sign-in dialog from the TechDesk add-in." });
    return;
  }
  next();
});

outlookAuthRouter.post("/outlook/auth/start", async (req, res) => {
  const input = BeginOutlookAuthenticationBody.safeParse(req.body);
  if (!input.success) return void res.status(400).json({ error: "Invalid authentication challenge." });
  const now = Date.now();
  for (const [key, value] of starts) if (value.until < now) starts.delete(key);
  const key = req.ip ?? "unknown";
  const bucket = starts.get(key) ?? { count: 0, until: now + 600_000 };
  if (bucket.count >= 20 || starts.size >= 10_000) return void res.status(429).json({ error: "Too many sign-in attempts. Try again later." });
  bucket.count++;
  starts.set(key, bucket);
  const requestId = randomBytes(32).toString("hex");
  await pool.query("INSERT INTO techdesk_sessions(sid, sess, expire) VALUES ($1, $2::jsonb, $3)", [
    `outlook:${requestId}`, JSON.stringify({ kind: "outlook-handoff", challenge: input.data.challenge }),
    new Date(now + 600_000),
  ]);
  res.json({ requestId });
});

outlookAuthRouter.post("/outlook/auth/approve", requireAuth, async (req, res) => {
  const input = ApproveOutlookAuthenticationBody.safeParse(req.body);
  const sid = getSessionId(req);
  if (!input.success || !sid) return void res.status(400).json({ error: "Invalid sign-in request." });
  const session = await getSession(sid);
  if (!session || session.provider !== "entra" || session.user.id !== req.user?.id) return void res.status(401).json({ error: "Sign in with your Microsoft work account." });
  const result = await pool.query(
    `UPDATE techdesk_sessions SET sess = sess || jsonb_build_object('approvedSession', $2::text, 'approvedUser', $3::text)
     WHERE sid = $1 AND expire > NOW() AND sess->>'kind' = 'outlook-handoff'
       AND (sess->>'approvedUser' IS NULL OR sess->>'approvedUser' = $3)
     RETURNING sid`,
    [`outlook:${input.data.requestId}`, sid, req.user!.id],
  );
  if (!result.rowCount) return void res.status(410).json({ error: "Sign-in request expired or was already used. Start again from Outlook." });
  res.json({ approved: true });
});

outlookAuthRouter.post("/outlook/auth/exchange", async (req, res) => {
  const input = ExchangeOutlookAuthenticationBody.safeParse(req.body);
  if (!input.success) return void res.status(400).json({ error: "Invalid sign-in exchange." });
  const key = `outlook:${input.data.requestId}`;
  // Delete-and-return makes successful exchanges single-use across processes.
  const result = await pool.query<{ sess: { approvedSession: string } }>(
    `DELETE FROM techdesk_sessions WHERE sid = $1 AND expire > NOW()
       AND sess->>'kind' = 'outlook-handoff' AND sess->>'challenge' = $2
       AND sess->>'approvedSession' IS NOT NULL RETURNING sess`,
    [key, digest(input.data.verifier)],
  );
  if (!result.rows[0]) return void res.status(409).json({ error: "Sign-in is pending, expired, or already completed." });
  const session = await getSession(result.rows[0].sess.approvedSession);
  if (!session || session.provider !== "entra") return void res.status(401).json({ error: "The approving session has expired. Sign in again." });
  // Same Entra identity/session authority as the web application. No Graph
  // token is sent to Office or placed in a URL. JS keeps the bearer in RAM;
  // reload recovery is limited to the scoped HttpOnly, partitioned cookie.
  const token = await createSession(session);
  res.cookie(resumeCookie, token, { ...resumeOptions, maxAge: SESSION_TTL });
  res.json({ token });
});

outlookAuthRouter.use((error: unknown, req: import("express").Request, res: import("express").Response, _next: import("express").NextFunction) => {
  req.log?.warn({ errorName: error instanceof Error ? error.name : "Error" }, "Outlook sign-in handoff failed");
  res.status(503).json({ error: "TechDesk sign-in could not complete. Please try again." });
});
