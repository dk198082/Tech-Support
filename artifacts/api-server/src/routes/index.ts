import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import entraAuthRouter from "./entra-auth";
import microsoftAuthRouter from "./microsoft-auth";
import crmRouter from "./crm";
import emailRouter from "./email";
import teamsRouter from "./teams";
import kbRouter from "./kb";
import graphRouter from "./graph";
import directoryRouter from "./directory";
import casesRouter from "./cases";
import d365crmRouter from "./d365crm";
import configRouter from "./config";
import emailIntakeRouter from "./email-intake";
import emailTriageRouter from "./email-triage";
import aiBackfillRouter from "./ai-backfill";
import resolutionRouter from "./resolution";
import nextStepRouter from "./next-step";
import caseAttachmentsRouter from "./case-attachments";
import quickStepsRouter from "./quick-steps";
import emailWorkspaceRouter from "./email-workspace";
import { requireAuth } from "../middlewares/requireAuth";
import { outlookAuthRouter } from "./outlook-auth";
import { outlookRouter } from "./outlook";
import { caseCustomerContextRouter } from "./case-customer-context";

const router: IRouter = Router();

// Public endpoints — no auth required
router.use(healthRouter);
router.use(authRouter);
router.use(entraAuthRouter);
// Microsoft OAuth popup flow + Graph webhook. These stay outside requireAuth:
// the OAuth routes render friendly popup pages on missing sessions, and the
// webhook is called by Microsoft Graph itself (no session cookie). Each route
// performs its own auth/validation internally.
router.use(microsoftAuthRouter);
router.use(outlookAuthRouter);

// Protected endpoints — must be authenticated
router.use(requireAuth);
router.use(outlookRouter);
router.use(caseCustomerContextRouter);
router.use(emailWorkspaceRouter);
router.use(configRouter);
router.use(crmRouter);
router.use(emailRouter);
router.use(teamsRouter);
router.use(kbRouter);
router.use(graphRouter);
router.use(directoryRouter);
router.use(casesRouter);
router.use(d365crmRouter);
router.use("/email-intake", emailIntakeRouter);
router.use(emailTriageRouter);
router.use(aiBackfillRouter);
router.use(resolutionRouter);
router.use(nextStepRouter);
router.use(caseAttachmentsRouter);
router.use(quickStepsRouter);

export default router;
