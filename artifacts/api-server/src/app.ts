import path from "path";
import fs from "fs";
import express, { type Express } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { pool } from "@workspace/db";
import { handleIdleDatabaseErrors } from "./lib/db-pool-errors";
import router from "./routes";
import storageUploadRouter from "./routes/storage-upload";
import { outlookSendRouter } from "./routes/outlook-send.js";
import { logger } from "./lib/logger";
import { activateGraphEmailIfConfigured } from "./lib/email-store";
import { activateGraphTeamsIfConfigured } from "./lib/teams-store";
import { activateKbProviderIfConfigured } from "./lib/kb-store";
import { authMiddleware } from "./middlewares/authMiddleware";
import { activateD365DbProviderIfConfigured } from "./lib/crm-d365db";
import { runTechDeskMigration } from "./lib/crm-techdesk-migrate";
import { startResolutionAutoCloseJob } from "./lib/resolution-auto-close.js";
import { ensureCaseEmailReconciliationTable } from "./lib/case-email-reconciliation.js";
import { runLatestUpdateBackfill } from "./lib/ai-backfill";
import { startEmailPoller } from "./lib/email-poller";
import { ensureTriageTable } from "./lib/email-triage-store";
import { ensurePersonalTriageTable } from "./lib/personal-email-triage-store";
import { startSubscriptionRenewalJob } from "./lib/teams-subscriptions";
import { ensureMicrosoftTokensTable } from "./lib/microsoft-auth";
import { ensureEntraIdentitiesTable } from "./lib/entra-identity-store";
import { ensureTeamsThreadTable } from "./lib/teams-thread-store";
import { ensureQuickStepShortcutsTable } from "./lib/quick-steps-store";
import { ensureEmailWorkspaceSchema } from "./lib/email-workspace-store";
import { retirePersonalFolderIntake } from "./lib/personal-folder-intake-retirement";
import { runEmailAttachmentBackfill, startEmailAttachmentBackfillJob } from "./lib/case-email-attachment-store";

handleIdleDatabaseErrors(pool, logger);

const app: Express = express();

// Azure App Service / Container Apps sit behind a reverse proxy; trust the
// first hop so req.secure, req.ip and cookie "secure" handling behave
// correctly.
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors({ credentials: true, origin: true }));
app.use(cookieParser());
// Mount the HMAC-signed raw binary upload route BEFORE express.json / urlencoded
// so .json, +json, and form-encoded file uploads are never parsed as JSON/forms.
app.use("/api", storageUploadRouter);
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(outlookSendRouter);
app.use(authMiddleware);
app.use("/api", router);

// Any /api/* path not matched by the router above must 404 as JSON, not fall
// through to the SPA-fallback below (which would otherwise wrongly return a
// 200 with index.html for an unknown API route).
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Single-container Azure deployment: serve the built support-cockpit SPA
// (the main web app) at "/" and the built outlook-addin SPA at
// "/outlook-addin" — the manifest (techdesk-outlook.production.xml) hardcodes
// Office to load the task pane from "<domain>/outlook-addin/...", so this
// base path is not a guess. STATIC_DIR is only set in the production
// container image (see Dockerfile); on Replit, api-server, support-cockpit
// and outlook-addin run as separate services instead (see the 4 ports in
// .replit), so this whole block is a no-op there.
const staticDir = process.env.STATIC_DIR;
if (staticDir) {
  const indexHtml = path.join(staticDir, "index.html");
  if (!fs.existsSync(indexHtml)) {
    throw new Error(`STATIC_DIR is set but ${indexHtml} does not exist`);
  }

  const outlookAddinDir = path.join(staticDir, "outlook-addin");
  const outlookAddinIndexHtml = path.join(outlookAddinDir, "index.html");
  if (fs.existsSync(outlookAddinIndexHtml)) {
    app.use("/outlook-addin", express.static(outlookAddinDir));
    // Express 5 / path-to-regexp v8 requires a named wildcard parameter.
    app.get("/outlook-addin/*splat", (_req, res) => {
      res.sendFile(outlookAddinIndexHtml);
    });
  }

  app.use(express.static(staticDir));
  // Express 5 / path-to-regexp v8 requires a named wildcard parameter.
  app.get("/*splat", (_req, res) => {
    res.sendFile(indexHtml);
  });
}

// Activate Graph and Knowledge Base providers if credentials are present.
// All fall back to mock silently when credentials are absent.
activateGraphEmailIfConfigured();
activateGraphTeamsIfConfigured();
activateKbProviderIfConfigured();

// Renew Graph Teams webhook subscriptions in the background (deployed only —
// no-op when the server has no public URL).
startSubscriptionRenewalJob();

// Ensure techdesk application tables exist in the D365CRM database.
// CREATE TABLE IF NOT EXISTS is idempotent — no-op when tables already exist.
ensureTriageTable().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("email-triage-store migration error:", msg);
});
ensurePersonalTriageTable().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("personal-email-triage-store migration error:", msg);
});
// Idempotent provisioning of the per-agent Microsoft token table (delegated
// Teams OAuth). Deployed DBs are not covered by dev-time drizzle push.
ensureMicrosoftTokensTable()
  .then(() => retirePersonalFolderIntake())
  .catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("microsoft_tokens migration or personal folder retirement error:", msg);
  });
ensureEntraIdentitiesTable().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("entra_identities migration error:", msg);
});
ensureTeamsThreadTable().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("teams_thread migration error:", msg);
});
ensureQuickStepShortcutsTable().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("quick_step_shortcuts migration error:", msg);
});
ensureEmailWorkspaceSchema().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("email_workspace migration error:", msg);
});

// Surface the Microsoft OAuth redirect URI so an admin can copy it into the
// Azure AD app registration without having to guess the production domain.
// The exact value for the running deployment is also available at runtime via:
//   GET /api/auth/microsoft/config
logger.info(
  "Microsoft OAuth: to register the redirect URI, visit GET /api/auth/microsoft/config on the running server. " +
    "The URI follows the pattern: https://<production-domain>/api/auth/microsoft/callback",
);

runTechDeskMigration()
  .then(async () => {
    await ensureMicrosoftTokensTable();
    await ensureCaseEmailReconciliationTable();
    startResolutionAutoCloseJob();
    runEmailAttachmentBackfill().catch((err: unknown) => {
      logger.warn({ err }, "case email attachment backfill failed");
    });
    startEmailAttachmentBackfillJob();
    // After migration, backfill latest_update for all cases from their most
    // recent email. Fires in the background — does not block server readiness.
    runLatestUpdateBackfill().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("latest-update backfill error:", msg);
    });
  })
  .catch((err: unknown) => {
    // Non-fatal: log but don't crash the server. The case endpoints will return
    // 503 until the tables exist, which is preferable to a full server crash.
    const msg = err instanceof Error ? err.message : String(err);
    console.error("techdesk migration error:", msg);
  });

// Load live CRM data from the Azure PostgreSQL shadow DB and activate the
// provider. Falls back to seed data silently if the secret is absent.
activateD365DbProviderIfConfigured();

// Start the shared-mailbox email poller for auto-case-intake.
// Only activates when Graph credentials + D365 DB pool are both available.
// Falls back silently if either is absent.
startEmailPoller().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  logger.warn({ msg }, "email-poller: failed to start — auto-intake disabled");
});

export default app;
