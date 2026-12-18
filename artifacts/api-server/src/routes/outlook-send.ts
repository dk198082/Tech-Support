import { Router } from "express";
import { CheckOutlookSendSubjectBody, CheckOutlookSendSubjectResponse } from "@workspace/api-zod";
import { verifyOutlookSendToken } from "../lib/outlook-send-auth.js";
import { checkOutlookSubject } from "../lib/outlook-send-subject.js";
import { OutlookError } from "../lib/outlook-companion.js";
import { getCanonicalAppOrigin } from "../lib/auth.js";

export const outlookSendRouter = Router();
// Office's classic Windows JavaScript-only runtime requires this exact root URL.
outlookSendRouter.get("/.well-known/microsoft-officeaddins-allowed.json", (_req, res) => {
  const origin = getCanonicalAppOrigin();
  res.setHeader("Cache-Control", "no-cache");
  if (!origin) return void res.status(503).json({ error: "Canonical app origin is not configured." });
  res.json({ allowed: [`${origin}/outlook-addin/send-check.js`] });
});

// Mounted before session auth, but this route ONLY accepts a validated Office
// SSO access token for this API audience. Cookies/session bearers do not work.
outlookSendRouter.post("/api/outlook/send/subject", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const input = CheckOutlookSendSubjectBody.safeParse(req.body);
  if (!input.success) return void res.status(400).json({ error: "Invalid Outlook conversation or subject." });
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || token.length > 16000) return void res.status(401).json({ error: "Office single sign-on is required." });
  try {
    const user = await verifyOutlookSendToken(token);
    res.json(CheckOutlookSendSubjectResponse.parse(await checkOutlookSubject(user, input.data)));
  } catch (error) {
    req.log.warn({ errorName: error instanceof Error ? error.name : "Error" }, "Outlook send subject check failed");
    res.status(error instanceof OutlookError ? error.status : 503).json({
      error: error instanceof OutlookError ? error.message : "The case subject could not be checked. Open TechDesk and check your Microsoft connection before sending.",
    });
  }
});
