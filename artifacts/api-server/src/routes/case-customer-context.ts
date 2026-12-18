import { Router } from "express";
import { GetCaseCustomerContextParams, GetCaseCustomerContextResponse, type CaseCustomerReference } from "@workspace/api-zod";
import { getCase } from "../lib/case-store";
import { getCrmProvider } from "../lib/crm-store";

export const caseCustomerContextRouter = Router();

function reference<T extends { id: string; name: string }>(
  id: string | null | undefined,
  records: () => T[],
  asset = false,
): CaseCustomerReference {
  if (id == null || id === "") return { id: null, name: null, status: "unlinked" };
  const record = records().find(record => record.id === id);
  return {
    id, name: record?.name ?? null, status: record ? "found" : "missing",
    ...(asset ? { serialNumber: (record as (T & { serialNumber?: string }) | undefined)?.serialNumber ?? null } : {}),
  };
}

// Mounted behind the shared requireAuth guard, like GET /cases/:caseId.
// All authenticated support agents can read cases; mailbox ownership is not
// case authorization. Resolve the case before touching the CRM provider.
caseCustomerContextRouter.get("/cases/:caseId/customer-context", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const params = GetCaseCustomerContextParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid case identifier." });
    return;
  }
  try {
    const current = await getCase(params.data.caseId);
    if (!current) {
      res.status(404).json({ error: "Case not found." });
      return;
    }
    const provider = getCrmProvider();
    if (!provider) {
      res.status(503).json({ error: "CRM database connecting — please retry in a moment." });
      return;
    }
    res.json(GetCaseCustomerContextResponse.parse({
      caseId: current.id,
      account: reference(current.accountId, () => provider.listAccounts()),
      contact: reference(current.contactId, () => provider.listContacts()),
      asset: reference(current.assetId, () => provider.listAssets(), true),
    }));
  } catch (err) {
    req.log.warn({ err }, "Case customer context read failed");
    res.status(503).json({ error: "Customer details are temporarily unavailable." });
  }
});
