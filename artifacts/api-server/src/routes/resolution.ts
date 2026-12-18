import { Router, type IRouter } from "express";
import { getCase } from "../lib/case-store";
import { getSuggestions, refreshSuggestions } from "../lib/resolution-suggester";
import { draftResolution } from "../lib/resolution-draft.js";
import {
  CaseMutationError,
  getResolutionDraft,
  saveGeneratedResolutionDraft,
  saveResolutionDraft,
} from "../lib/crm-d365db-cases.js";

/**
 * Resolution suggestion endpoints.
 *
 * GET  /api/cases/:caseId/resolution         — return cached or fresh suggestions
 * POST /api/cases/:caseId/resolution/refresh — bust the cache and regenerate
 */
const router: IRouter = Router();

router.get("/cases/:caseId/resolution-draft", async (req, res) => {
  try {
    const draft = await getResolutionDraft(req.params.caseId);
    if (draft === undefined) { res.status(404).json({ error: `Case ${req.params.caseId} not found` }); return; }
    res.json(draft);
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "Failed to fetch resolution draft" });
  }
});

router.put("/cases/:caseId/resolution-draft", async (req, res) => {
  const body = req.body as { summary?: unknown; steps?: unknown; expectedRevision?: unknown } | undefined;
  if (!body || typeof body !== "object"
    || typeof body.summary !== "string"
    || !Array.isArray(body.steps) || body.steps.some((s) => typeof s !== "string")
    || (body.expectedRevision !== null && !Number.isInteger(body.expectedRevision))) {
    res.status(400).json({ error: "summary, steps and expectedRevision are required" }); return;
  }
  try {
    const draft = await saveResolutionDraft(req.params.caseId, {
      summary: body.summary.trim(), steps: (body.steps as string[]).map(s => s.trim()),
    }, body.expectedRevision as number | null);
    res.json(draft);
  } catch (err) {
    if (err instanceof CaseMutationError) {
      res.status(err.code === "not_found" ? 404 : 409).json({ error: err.code });
      return;
    }
    res.status(503).json({ error: err instanceof Error ? err.message : "Failed to save resolution draft" });
  }
});

router.post("/cases/:caseId/resolution-draft", async (req, res) => {
  try {
    const currentCase = await getCase(req.params.caseId);
    if (!currentCase) {
      res.status(404).json({ error: `Case ${req.params.caseId} not found` });
      return;
    }
    if (currentCase.status === "Closed") { res.status(409).json({ error: "closed" }); return; }
    const body = req.body as { refresh?: unknown; expectedRevision?: unknown } | undefined;
    if (body !== undefined && (!body || typeof body !== "object"
      || (body.refresh !== undefined && typeof body.refresh !== "boolean")
      || (body.expectedRevision !== undefined && !Number.isInteger(body.expectedRevision)))) {
      res.status(400).json({ error: "Invalid resolution draft request" }); return;
    }
    const safeBody = body ?? {};
    const refresh = safeBody.refresh === true;
    if (refresh && !Number.isInteger(safeBody.expectedRevision)) {
      res.status(400).json({ error: "expectedRevision is required when refresh is true" }); return;
    }
    if (!refresh && currentCase.resolutionDraft) {
      res.json(currentCase.resolutionDraft); return;
    }
    const generated = await draftResolution(req.params.caseId, req.user);
    if (!generated) { res.status(404).json({ error: `Case ${req.params.caseId} not found` }); return; }
    const saved = refresh
      ? await saveResolutionDraft(req.params.caseId, generated, safeBody.expectedRevision as number)
      : await saveGeneratedResolutionDraft(req.params.caseId, generated);
    res.json(saved);
  } catch (err) {
    if (err instanceof CaseMutationError) {
      res.status(err.code === "not_found" ? 404 : 409).json({ error: err.code });
      return;
    }
    req.log.warn({ err, caseId: req.params.caseId }, "Resolution draft generation failed");
    res.status(503).json({ error: "AI resolution draft generation failed" });
  }
});

async function buildSuggestions(caseId: string, refresh = false) {
  const c = await getCase(caseId);
  if (!c) return null;
  const fn = refresh ? refreshSuggestions : getSuggestions;
  return fn(c.id, c.title, c.category, c.aiSummary ?? "", c.description ?? "");
}

router.get("/cases/:caseId/resolution", async (req, res) => {
  try {
    const result = await buildSuggestions(req.params.caseId);
    if (!result) {
      res.status(404).json({ error: `Case ${req.params.caseId} not found` });
      return;
    }
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate suggestions";
    res.status(503).json({ error: message });
  }
});

router.post("/cases/:caseId/resolution/refresh", async (req, res) => {
  try {
    const result = await buildSuggestions(req.params.caseId, true);
    if (!result) {
      res.status(404).json({ error: `Case ${req.params.caseId} not found` });
      return;
    }
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to regenerate suggestions";
    res.status(503).json({ error: message });
  }
});

export default router;
