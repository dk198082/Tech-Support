import { Router, type IRouter } from "express";
import {
  ListCrmAccountsResponse,
  ListCrmContactsResponse,
  ListCrmAssetsResponse,
  ListCrmServiceLocationsResponse,
  GetCrmSourceResponse,
  RefreshCrmDataResponse,
  CreateTechDeskContactBody,
  ListCrmContactsResponseItem,
  CreateTechDeskAssetBody,
  ListCrmAssetsResponseItem,
  ReassignCrmContactBody,
  ReassignCrmAssetBody,
  SearchCrmRecordsQueryParams,
  GetCrmWorkspaceResponse,
} from "@workspace/api-zod";
import { getCrmProvider, waitForCrmReady, getSourceInfo } from "../lib/crm-store";
import type { CrmProvider } from "../lib/crm-store";
import type { Response } from "express";
import { CrmReassignmentError } from "../lib/crm-reassignment.js";
import { getCases } from "../lib/case-store";
import { readWorkspaceCrm, searchWorkspaceCrm } from "../lib/crm-workspace";

/**
 * CRM endpoints backed by the D365 PostgreSQL shadow DB via D365DbCrmProvider.
 *
 * GET  /crm/accounts  — all accounts
 * GET  /crm/contacts  — all contacts
 * GET  /crm/assets    — all customer assets
 * GET  /crm/source    — provider health / record counts
 * POST /crm/refresh   — force an immediate cache re-fetch from the DB
 *
 * Routes await the startup snapshot (up to 45 s) so requests arriving
 * immediately after a server restart don't fail with 503 while the D365
 * PostgreSQL data is loading — they simply wait and then respond normally.
 */
const router: IRouter = Router();

// Both routes inherit the router's requireAuth guard. Case references come from
// the server-owned case store, never arbitrary browser-supplied ID collections.
router.get("/crm/workspace", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json(GetCrmWorkspaceResponse.parse(await readWorkspaceCrm(await getCases())));
  } catch (err) {
    req.log.warn({ err }, "Scoped workspace CRM read failed");
    res.status(503).json({ error: "Case customer details could not be loaded. Please retry." });
  }
});

router.get("/crm/lookup", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (typeof req.query.q !== "string" || ["accountId", "recordId", "offset"].some(key => req.query[key] !== undefined && typeof req.query[key] !== "string")) {
    res.status(400).json({ error: "Invalid CRM search." });
    return;
  }
  const input = SearchCrmRecordsQueryParams.safeParse(req.query);
  if (!input.success || (input.data.offset !== undefined && !Number.isInteger(input.data.offset))) {
    res.status(400).json({ error: "Invalid CRM search." });
    return;
  }
  try {
    res.json(GetCrmWorkspaceResponse.parse(await searchWorkspaceCrm(input.data.kind, input.data.q, input.data.accountId, input.data.offset, input.data.recordId)));
  } catch (err) {
    req.log.warn({ err }, "Scoped CRM search failed");
    res.status(503).json({ error: "CRM search could not be completed. Please retry." });
  }
});

// Production loads ~130 k CRM records and can take up to ~95 s.
// Waiting 60 s means a request arriving at t=0 blocks until t=60 s;
// if the client retries after 5 s, that second request covers t=65–125 s —
// well beyond any observed load time.
const STARTUP_WAIT_MS = 60_000;

/**
 * Wait for the CRM provider to become ready.
 * Returns the provider if available within STARTUP_WAIT_MS, or sends 503
 * and returns null when the timeout expires.
 */
async function awaitProvider(res: Response): Promise<CrmProvider | null> {
  const immediate = getCrmProvider();
  if (immediate) return immediate;

  const ready = await waitForCrmReady(STARTUP_WAIT_MS);
  const provider = getCrmProvider();
  if (ready && provider) return provider;

  res.status(503).json({ error: "CRM database connecting — please retry in a moment." });
  return null;
}

router.get("/crm/accounts", async (_req, res) => {
  const provider = await awaitProvider(res);
  if (!provider) return;
  try {
    res.json(ListCrmAccountsResponse.parse(provider.listAccounts()));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "CRM unavailable" });
  }
});

router.get("/crm/contacts", async (_req, res) => {
  const provider = await awaitProvider(res);
  if (!provider) return;
  try {
    res.json(ListCrmContactsResponse.parse(provider.listContacts()));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "CRM unavailable" });
  }
});

router.post("/crm/contacts", async (req, res) => {
  const parsed = CreateTechDeskContactBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid contact details", details: parsed.error.flatten() });
    return;
  }
  const provider = await awaitProvider(res);
  if (!provider) return;
  if (typeof provider.createContact !== "function") {
    res.status(409).json({ error: "The active CRM provider cannot create TechDesk contacts." });
    return;
  }
  try {
    const contact = await provider.createContact(parsed.data);
    req.log.info({ contactId: contact.id, accountId: contact.accountId }, "TechDesk contact created");
    res.status(201).json(ListCrmContactsResponseItem.parse(contact));
  } catch (err) {
    req.log.warn({ err, accountId: parsed.data.accountId }, "TechDesk contact creation failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "Failed to create contact" });
  }
});

router.get("/crm/assets", async (_req, res) => {
  const provider = await awaitProvider(res);
  if (!provider) return;
  try {
    res.json(ListCrmAssetsResponse.parse(provider.listAssets()));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "CRM unavailable" });
  }
});

router.post("/crm/assets", async (req, res) => {
  const parsed = CreateTechDeskAssetBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid asset details", details: parsed.error.flatten() });
    return;
  }
  const provider = await awaitProvider(res);
  if (!provider) return;
  if (typeof provider.createAsset !== "function") {
    res.status(409).json({ error: "The active CRM provider cannot create TechDesk assets." });
    return;
  }
  try {
    const asset = await provider.createAsset(parsed.data);
    req.log.info({ assetId: asset.id, accountId: asset.accountId }, "TechDesk asset created");
    res.status(201).json(ListCrmAssetsResponseItem.parse(asset));
  } catch (err) {
    req.log.warn({ err, accountId: parsed.data.accountId }, "TechDesk asset creation failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "Failed to create asset" });
  }
});

for (const kind of ["contact", "asset"] as const) {
  router.put(`/crm/${kind === "contact" ? "contacts" : "assets"}/:recordId/account`, async (req, res) => {
    const parsed = (kind === "contact" ? ReassignCrmContactBody : ReassignCrmAssetBody).strict().safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Provide the new account and the expected current account." }); return; }
    if (!req.user?.id) { res.status(401).json({ error: "Sign in before reassigning a record." }); return; }
    const provider = await awaitProvider(res);
    if (!provider) return;
    const move = kind === "contact" ? provider.reassignContact : provider.reassignAsset;
    if (!move) { res.status(409).json({ error: "The active CRM source does not support TechDesk account reassignment." }); return; }
    try {
      const args = [req.params.recordId, parsed.data.accountId, parsed.data.expectedAccountId, req.user.email ?? req.user.id] as const;
      const record = kind === "contact"
        ? await provider.reassignContact!(...args)
        : await provider.reassignAsset!(...args);
      res.json((kind === "contact" ? ListCrmContactsResponseItem : ListCrmAssetsResponseItem).parse(record));
    } catch (error) {
      if (error instanceof CrmReassignmentError) {
        res.status(error.status).json({ error: error.message, currentAccountId: error.currentAccountId });
      } else {
        req.log.warn({ err: error, kind, recordId: req.params.recordId }, "TechDesk account reassignment failed");
        res.status(503).json({ error: "Could not confirm reassignment. Refresh Customer Lookup before retrying." });
      }
    }
  });
}

router.get("/crm/servicelocations", async (_req, res) => {
  const provider = await awaitProvider(res);
  if (!provider) return;
  try {
    res.json(ListCrmServiceLocationsResponse.parse(provider.listServiceLocations()));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "CRM unavailable" });
  }
});

router.get("/crm/source", (_req, res) => {
  try {
    res.json(GetCrmSourceResponse.parse(getSourceInfo()));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "CRM status unavailable" });
  }
});

router.post("/crm/refresh", async (req, res) => {
  const provider = getCrmProvider();
  if (!provider) {
    res.status(503).json({ error: "CRM provider not ready" });
    return;
  }
  if (typeof provider.forceRefresh !== "function") {
    res.status(409).json({ error: "Active CRM provider does not support manual refresh." });
    return;
  }
  try {
    await provider.forceRefresh();
    req.log.info("Manual CRM refresh completed successfully");
    res.json(RefreshCrmDataResponse.parse(getSourceInfo()));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    req.log.warn({ err }, "Manual CRM refresh failed");
    res.status(503).json({ error: `CRM refresh failed: ${message}` });
  }
});

export default router;
