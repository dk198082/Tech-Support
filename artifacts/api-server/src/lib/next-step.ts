import type { NextStepProposal, NextStepSource } from "@workspace/api-zod";
import { SuggestCaseNextStepResponse } from "@workspace/api-zod";
import { getSuggestions, refreshSuggestions, getCachedSuggestionSources } from "./resolution-suggester.js";
import { getNextStep, NextStepError } from "./next-step-store.js";

/** Reuse Suggested Resolution's case/SharePoint research, rather than a second AI workflow. */
export async function suggestNextStep(
  caseData: { id: string; title: string; description: string; aiSummary?: string; category: string },
  refresh = false,
): Promise<NextStepProposal> {
  const fn = refresh ? refreshSuggestions : getSuggestions;
  const resolution = await fn(caseData.id, caseData.title, caseData.category, caseData.aiSummary ?? "", caseData.description);
  const text = (resolution.steps.find(step => step.trim()) || resolution.approach).trim().slice(0, 4000);
  if (!resolution.aiAvailable || !text) {
    throw new NextStepError(503, "Suggested Resolution could not provide a next step. Try Regenerate with AI; nothing was saved.");
  }
  return SuggestCaseNextStepResponse.parse({
    text, sources: resolution.sources.map(source => ({ id: source.id, title: source.title })),
  });
}

export async function resolveNextStepSources(caseId: string, ids: string[]): Promise<NextStepSource[]> {
  if (new Set(ids).size !== ids.length) throw new NextStepError(400, "Duplicate evidence sources.");
  if (!ids.length) return []; // A case-only resolution is valid when no similar case/KB article applies.
  const saved = await getNextStep(caseId);
  const known = new Map([
    ...(saved?.sources ?? []),
    ...getCachedSuggestionSources(caseId).map(source => ({ id: source.id, title: source.title })),
  ].map(source => [source.id, source]));
  if (ids.some(id => !known.has(id))) {
    throw new NextStepError(409, "Suggested Resolution evidence changed or expired. Regenerate with AI before approving; your draft has not been saved.");
  }
  return ids.map(id => known.get(id)!);
}
