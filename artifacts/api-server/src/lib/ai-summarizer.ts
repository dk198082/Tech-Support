/**
 * ai-summarizer.ts
 *
 * Generates a two-part structured output from an inbound support email:
 *
 *   prose    — the initial issue context → stored in ai_summary
 *   entities — extracted key fields (Customer, Contact, Serial Number, etc.)
 *              one per line → stored in description
 *
 * Falls back gracefully — if the LLM call fails for any reason the caller
 * receives null values and case creation continues unaffected.
 */

import OpenAI from "openai";
import { logger } from "./logger.js";

// ---------------------------------------------------------------------------
// OpenAI client — built lazily on first call so a missing env var does not
// crash the server on startup; the summariser returns null values in that case.
// ---------------------------------------------------------------------------

let _openai: OpenAI | null | undefined; // undefined = not yet tried

function getOpenAIClient(): OpenAI | null {
  if (_openai !== undefined) return _openai;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const apiKey  = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  if (!baseUrl || !apiKey) {
    logger.warn("ai-summarizer: AI_INTEGRATIONS_OPENAI_BASE_URL or AI_INTEGRATIONS_OPENAI_API_KEY not set — summaries disabled");
    _openai = null;
    return null;
  }
  _openai = new OpenAI({ baseURL: baseUrl, apiKey });
  return _openai;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are a technical support case assistant. Given the subject and body of a support email, produce two sections separated by the exact delimiter "---ENTITIES---".

Section 1 (before the delimiter): Summarize the initial support issue in 1-2 sentences. Establish the case context, including the problem, impact, and important symptoms. This is the initial case context and should not describe later thread updates.

Section 2 (after the delimiter): Extract any of the following entities if they are clearly present in the email. Output each on its own line in the exact format "Label: value". Only include lines for entities that are clearly present — do not guess or invent values. If none are found, output the word "None".
  - Customer (company name)
  - Contact (person's name)
  - Serial Number
  - Model (machine/product model)
  - Software Version
  - Error Code
  - Urgency (only if the sender explicitly states urgency or a deadline)

Do not include any markdown, bullet points, headings, or additional commentary beyond what is described above.`;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface EmailSummaryInput {
  subject: string;
  /** Plain-text body (HTML already stripped) */
  bodyText: string;
}

export interface EmailSummaryResult {
  /** 1-2 sentence initial issue context — goes into ai_summary. Null if LLM unavailable. */
  prose: string | null;
  /** Entity key-value rows — stored in the dynamic case description field. */
  entities: string | null;
}

// ---------------------------------------------------------------------------
// Latest-update summariser
// ---------------------------------------------------------------------------

const LATEST_UPDATE_PROMPT = `You are a technical support assistant. Given the subject and body of a support email that is part of an ongoing case thread, write 1-2 sentences describing the current status or latest development. Focus only on new information in this message. Ignore quoted previous messages, signatures, and address blocks. Do not mention the customer's address or contact details.`;

/**
 * Generate a 1-2 sentence status summary of the most recent email in a case thread.
 * Returns null if the LLM is not configured or the call fails.
 */
export async function summariseLatestUpdate(input: { subject: string; bodyText: string }): Promise<string | null> {
  const openai = getOpenAIClient();
  if (!openai) return null;

  const userContent =
    `Subject: ${input.subject.trim()}\n\n${input.bodyText.trim().slice(0, 4000)}`;

  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      max_tokens: 200,
      temperature: 0.2,
      messages: [
        { role: "system", content: LATEST_UPDATE_PROMPT },
        { role: "user",   content: userContent },
      ],
    });

    const text = response.choices[0]?.message?.content?.trim() ?? "";
    if (!text) {
      logger.warn("ai-summarizer: empty latest-update response from OpenAI");
      return null;
    }

    logger.info({ subject: input.subject }, "ai-summarizer: latest-update generated");
    return text;
  } catch (err) {
    logger.warn({ err, subject: input.subject }, "ai-summarizer: latest-update LLM call failed — skipping");
    return null;
  }
}

/**
 * Generate a two-part AI summary of a support email.
 * Returns { prose: null, entities: null } if the LLM is not configured or the call fails.
 */
export async function summariseEmail(input: EmailSummaryInput): Promise<EmailSummaryResult> {
  const openai = await getOpenAIClient();
  if (!openai) return { prose: null, entities: null };

  const userContent =
    `Subject: ${input.subject.trim()}\n\n${input.bodyText.trim().slice(0, 4000)}`;

  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      max_tokens: 500,
      temperature: 0.2,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user",   content: userContent },
      ],
    });

    const text = response.choices[0]?.message?.content?.trim() ?? "";
    if (!text) {
      logger.warn("ai-summarizer: empty response from OpenAI");
      return { prose: null, entities: null };
    }

    const delimiterIdx = text.indexOf("---ENTITIES---");
    let prose: string | null = null;
    let entities: string | null = null;

    if (delimiterIdx !== -1) {
      prose = text.slice(0, delimiterIdx).trim() || null;
      const rawEntities = text.slice(delimiterIdx + "---ENTITIES---".length).trim();
      // Treat "None" or empty as no entities
      entities = (rawEntities && rawEntities.toLowerCase() !== "none") ? rawEntities : null;
    } else {
      // Fallback: treat the whole response as prose if delimiter is missing
      prose = text || null;
    }

    logger.info({ subject: input.subject, hasEntities: entities !== null }, "ai-summarizer: summary generated");
    return { prose, entities };
  } catch (err) {
    logger.warn({ err, subject: input.subject }, "ai-summarizer: LLM call failed — skipping summary");
    return { prose: null, entities: null };
  }
}
