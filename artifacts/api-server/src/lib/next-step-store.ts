import type { ApprovedNextStep, NextStepSource } from "@workspace/api-zod";
import { GetCaseNextStepResponse } from "@workspace/api-zod";
import { getD365CrmPool } from "./d365crm-db.js";

export class NextStepError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function pool() {
  const db = getD365CrmPool();
  if (!db) throw new NextStepError(503, "Case storage is unavailable. Nothing was saved.");
  return db;
}

export async function getNextStep(caseId: string): Promise<ApprovedNextStep | null> {
  const result = await pool().query(
    "SELECT recommended_next_step FROM crm.techdesk_case WHERE id = $1", [caseId],
  );
  if (!result.rows.length) throw new NextStepError(404, "Case not found.");
  return GetCaseNextStepResponse.parse({ recommendation: result.rows[0].recommended_next_step ?? null }).recommendation;
}

export async function approveNextStep(
  caseId: string, text: string, sources: NextStepSource[],
  expectedRevision: number | null, approvedBy: string,
): Promise<ApprovedNextStep> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    // Serialize with other approvals and case closure. Never write an AI proposal here.
    const current = await client.query(
      "SELECT status, recommended_next_step FROM crm.techdesk_case WHERE id = $1 FOR UPDATE", [caseId],
    );
    if (!current.rows.length) throw new NextStepError(404, "Case not found.");
    if (String(current.rows[0].status).toLowerCase() === "closed") {
      throw new NextStepError(409, "Closed cases are read-only.");
    }
    const previous = GetCaseNextStepResponse.parse({
      recommendation: current.rows[0].recommended_next_step ?? null,
    }).recommendation;
    if ((previous?.revision ?? null) !== expectedRevision) {
      throw new NextStepError(409, "The saved next step changed. Reload the latest version and review your draft before saving.");
    }
    const saved: ApprovedNextStep = {
      text, sources, revision: (previous?.revision ?? 0) + 1,
      approvedBy, approvedAt: new Date().toISOString(),
    };
    await client.query(
      "UPDATE crm.techdesk_case SET recommended_next_step = $1::jsonb WHERE id = $2",
      [JSON.stringify(saved), caseId],
    );
    await client.query("COMMIT");
    return saved;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}
