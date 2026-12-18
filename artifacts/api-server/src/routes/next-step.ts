import { Router, type Response, type Request } from "express";
import { SaveCaseNextStepBody, SuggestCaseNextStepBody } from "@workspace/api-zod";
import { getCase } from "../lib/case-store.js";
import { approveNextStep, getNextStep, NextStepError } from "../lib/next-step-store.js";
import { resolveNextStepSources, suggestNextStep } from "../lib/next-step.js";

const router = Router();
function fail(req: Request, res: Response, error: unknown) {
  if (error instanceof NextStepError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  req.log.warn({ err: error, caseId: req.params.caseId }, "Recommended next step request failed");
  res.status(503).json({ error: "Could not complete the next step request. Your unsaved draft is unchanged; reload the saved version before retrying approval." });
}

async function openCase(id: string) {
  const record = await getCase(id);
  if (!record) throw new NextStepError(404, "Case not found.");
  if (record.status.toLowerCase() === "closed") throw new NextStepError(409, "Closed cases are read-only.");
  return record;
}

router.get("/cases/:caseId/next-step", async (req, res) => {
  try { res.json({ recommendation: await getNextStep(req.params.caseId) }); }
  catch (error) { fail(req, res, error); }
});

router.post("/cases/:caseId/next-step/suggest", async (req, res) => {
  const input = SuggestCaseNextStepBody.strict().safeParse(req.body ?? {});
  if (!input.success) { res.status(400).json({ error: "Provide an optional refresh flag, not article content." }); return; }
  try {
    const record = await openCase(req.params.caseId);
    const proposal = await suggestNextStep(record, input.data.refresh ?? false);
    // Proposal generation is deliberately read-only. Approval is a separate PUT.
    res.json(proposal);
  } catch (error) { fail(req, res, error); }
});

router.put("/cases/:caseId/next-step", async (req, res) => {
  const input = SaveCaseNextStepBody.strict().safeParse({
    ...req.body, text: typeof req.body?.text === "string" ? req.body.text.trim() : req.body?.text,
  });
  if (!input.success) { res.status(400).json({ error: "Enter a next step and provide its evidence IDs and saved revision." }); return; }
  if (!req.user?.id) { res.status(401).json({ error: "Sign in before approving a next step." }); return; }
  try {
    await openCase(req.params.caseId);
    const sources = await resolveNextStepSources(req.params.caseId, input.data.sourceIds);
    res.json(await approveNextStep(
      req.params.caseId, input.data.text, sources,
      input.data.expectedRevision, req.user.email ?? req.user.id,
    ));
  } catch (error) { fail(req, res, error); }
});

export default router;
