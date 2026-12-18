import { Router, type Request, type Response } from "express";
import { QuickStepConflictError, QuickStepValidationError, createQuickStep, deleteQuickStep, listQuickSteps, restoreQuickStepDefaults, updateQuickStep } from "../lib/quick-steps-store.js";
import { requireAuth } from "../middlewares/requireAuth.js";
const router = Router();
router.use(requireAuth);
function ownerId(req: Request): string { const id = (req.user as { id?: unknown } | undefined)?.id; if (typeof id !== "string" || !id) throw new Error("Authenticated user is missing an id."); return id; }
function error(res: Response, err: unknown): boolean {
  if (err instanceof QuickStepConflictError) { res.status(409).json({ error: err.message, shortcut: err.shortcut, stepId: err.stepId }); return true; }
  if (err instanceof QuickStepValidationError) { res.status(400).json({ error: err.message }); return true; }
  return false;
}
router.get("/quick-steps", async (req, res, next) => { try { res.json(await listQuickSteps(ownerId(req))); } catch (e) { next(e); } });
router.post("/quick-steps", async (req, res, next) => { try { res.status(201).json(await createQuickStep(ownerId(req), req.body)); } catch (e) { if (!error(res, e)) next(e); } });
router.patch("/quick-steps/:id", async (req, res, next) => { try { const step = await updateQuickStep(ownerId(req), req.params.id, req.body); if (!step) res.status(404).json({ error: "Quick Step not found." }); else res.json(step); } catch (e) { if (!error(res, e)) next(e); } });
router.delete("/quick-steps/:id", async (req, res, next) => { try { if (await deleteQuickStep(ownerId(req), req.params.id)) res.status(204).send(); else res.status(404).json({ error: "Quick Step not found." }); } catch (e) { if (!error(res, e)) next(e); } });
router.post("/quick-steps/restore-defaults", async (req, res, next) => { try { res.json(await restoreQuickStepDefaults(ownerId(req))); } catch (e) { next(e); } });
export default router;