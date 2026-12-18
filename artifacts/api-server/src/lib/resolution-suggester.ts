/**
 * resolution-suggester.ts
 *
 * Generates AI-powered resolution suggestions for a support case by:
 *   1. Searching similar resolved/closed cases from the DB
 *   2. Searching relevant KB articles from SharePoint
 *   3. Sending both as context to the LLM to produce numbered steps
 *
 * Results are cached in memory per caseId (30-min TTL) to avoid hammering
 * the LLM on every tab open. Call refreshSuggestions() to force regeneration.
 */

import OpenAI from "openai";
import { logger } from "./logger.js";
import { findSimilarCases } from "./case-store.js";
import { getKbProvider } from "./kb-store.js";

// ---------------------------------------------------------------------------
// OpenAI client — shared lazy instance (same pattern as ai-summarizer.ts)
// ---------------------------------------------------------------------------

let _openai: OpenAI | null | undefined;

function getOpenAIClient(): OpenAI | null {
  if (_openai !== undefined) return _openai;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  if (!baseUrl || !apiKey) {
    _openai = null;
    return null;
  }
  _openai = new OpenAI({ baseURL: baseUrl, apiKey });
  return _openai;
}

export function isAiAvailable(): boolean {
  return getOpenAIClient() !== null;
}

// ---------------------------------------------------------------------------
// In-memory cache — key: caseId, value: cached result + expiry
// ---------------------------------------------------------------------------

interface CacheEntry {
  result: ResolutionSuggestions;
  expiresAt: number;
}

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const _cache = new Map<string, CacheEntry>();

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface SuggestionSource {
  kind: "case" | "article";
  id: string;
  title: string;
  status?: string;
  category?: string;
  url?: string;
}

export interface ResolutionSuggestions {
  caseId: string;
  approach: string;
  steps: string[];
  sources: SuggestionSource[];
  generatedAt: string;
  fromCache: boolean;
  aiAvailable: boolean;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are a technical support expert. Given a support case summary and relevant context (similar past cases and knowledge base articles), produce a resolution plan.

Respond with valid JSON in exactly this shape — no markdown, no code fences, no extra keys:
{
  "approach": "<one or two sentence overall recommendation>",
  "steps": [
    "<step 1>",
    "<step 2>",
    "..."
  ]
}

Rules:
- steps should be concrete and actionable (5–8 steps is ideal)
- draw specifically on the provided context; do not invent information
- if the context is thin, give a general best-practice resolution path for the issue type
- do not include caveats or meta-commentary — only the JSON`;

// ---------------------------------------------------------------------------
// Core generation logic
// ---------------------------------------------------------------------------

async function generate(
  caseId: string,
  title: string,
  category: string,
  aiSummary: string,
  description: string,
): Promise<ResolutionSuggestions> {
  const openai = getOpenAIClient();

  // Always search for context regardless of AI availability
  const searchQuery = aiSummary
    ? aiSummary.slice(0, 200)
    : title.slice(0, 200);

  const [similarCases, kbArticles] = await Promise.allSettled([
    findSimilarCases(searchQuery, category, 4),
    getKbProvider().searchArticles(searchQuery.slice(0, 100)),
  ]);

  const cases = similarCases.status === "fulfilled" ? similarCases.value : [];
  const articles = kbArticles.status === "fulfilled" ? kbArticles.value.slice(0, 4) : [];

  const sources: SuggestionSource[] = [
    ...cases.map(c => ({
      kind: "case" as const,
      id: c.id,
      title: c.title,
      status: c.status,
      category: c.category,
    })),
    ...articles.map(a => ({
      kind: "article" as const,
      id: a.id,
      title: a.caseTitle,
      url: undefined,
    })),
  ];

  const generatedAt = new Date().toISOString();

  // If no AI, return sources with a placeholder
  if (!openai) {
    return {
      caseId,
      approach: "",
      steps: [],
      sources,
      generatedAt,
      fromCache: false,
      aiAvailable: false,
    };
  }

  // Build context block for the LLM
  const contextParts: string[] = [];

  contextParts.push(`CASE DETAILS\nTitle: ${title}\nCategory: ${category}`);
  if (aiSummary) contextParts.push(`AI Summary: ${aiSummary}`);
  if (description) contextParts.push(`Key Fields:\n${description.slice(0, 500)}`);

  if (cases.length > 0) {
    const caseContext = cases
      .map(c =>
        `- [${c.id}] "${c.title}" (${c.status}, ${c.category})\n  ${c.description.slice(0, 300)}`,
      )
      .join("\n");
    contextParts.push(`SIMILAR PAST CASES\n${caseContext}`);
  }

  if (articles.length > 0) {
    const articleContext = articles
      .map(a => `- "${a.caseTitle}" (${a.category})\n  ${a.summary.slice(0, 300)}`)
      .join("\n");
    contextParts.push(`KNOWLEDGE BASE ARTICLES\n${articleContext}`);
  }

  const userContent = contextParts.join("\n\n");

  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      max_tokens: 700,
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userContent },
      ],
    });

    const text = response.choices[0]?.message?.content?.trim() ?? "";
    let parsed: { approach?: string; steps?: unknown } = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      logger.warn({ caseId }, "resolution-suggester: could not parse LLM JSON response");
    }

    const approach = typeof parsed.approach === "string" ? parsed.approach : "";
    const steps = Array.isArray(parsed.steps)
      ? parsed.steps.filter((s): s is string => typeof s === "string")
      : [];

    logger.info({ caseId, steps: steps.length, sources: sources.length }, "resolution-suggester: suggestions generated");

    return {
      caseId,
      approach,
      steps,
      sources,
      generatedAt,
      fromCache: false,
      aiAvailable: true,
    };
  } catch (err) {
    logger.warn({ err, caseId }, "resolution-suggester: LLM call failed");
    return {
      caseId,
      approach: "",
      steps: [],
      sources,
      generatedAt,
      fromCache: false,
      aiAvailable: true,
    };
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function getSuggestions(
  caseId: string,
  title: string,
  category: string,
  aiSummary: string,
  description: string,
): Promise<ResolutionSuggestions> {
  const cached = _cache.get(caseId);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.result, fromCache: true };
  }

  const result = await generate(caseId, title, category, aiSummary, description);
  _cache.set(caseId, { result, expiresAt: Date.now() + CACHE_TTL_MS });
  return result;
}

export async function refreshSuggestions(
  caseId: string,
  title: string,
  category: string,
  aiSummary: string,
  description: string,
): Promise<ResolutionSuggestions> {
  _cache.delete(caseId);
  return getSuggestions(caseId, title, category, aiSummary, description);
}

/** Server-owned evidence snapshot for approving a proposal, never browser-supplied titles. */
export function getCachedSuggestionSources(caseId: string): SuggestionSource[] {
  return _cache.get(caseId)?.result.sources ?? [];
}
