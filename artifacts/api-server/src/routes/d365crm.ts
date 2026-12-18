import { Router, type IRouter } from "express";
import { isAzurePostgresConfigured } from "@workspace/db/azure-config";
import { testD365CrmConnection, listD365CrmTables } from "../lib/d365crm-db.js";

/**
 * Azure PostgreSQL / D365 CRM database connectivity routes.
 *
 * GET /api/d365crm/status   — connection health check (requires auth)
 * GET /api/d365crm/tables   — list available tables (requires auth)
 */
const router: IRouter = Router();

router.get("/d365crm/status", async (_req, res) => {
  if (!isAzurePostgresConfigured() && !process.env.D365CRM_DATABASE_URL) {
    res.status(503).json({
      status: "missing_credentials",
      message: "Azure PostgreSQL credentials (AZURE_PG_* or D365CRM_DATABASE_URL) are not configured.",
      connected: false,
    });
    return;
  }

  try {
    const version = await testD365CrmConnection();
    res.json({
      status: "connected",
      connected: true,
      serverVersion: version,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(503).json({
      status: "error",
      connected: false,
      message,
    });
  }
});

router.get("/d365crm/tables", async (_req, res) => {
  if (!isAzurePostgresConfigured() && !process.env.D365CRM_DATABASE_URL) {
    res.status(503).json({ error: "Azure PostgreSQL credentials are not configured" });
    return;
  }

  try {
    const tables = await listD365CrmTables();
    res.json({ tables });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

export default router;
