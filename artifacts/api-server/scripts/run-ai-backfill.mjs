/**
 * One-shot AI backfill script.
 * Reads stored email snapshots for cases with no ai_summary and generates them.
 *
 *   node artifacts/api-server/scripts/run-ai-backfill.mjs
 */

import pg from "pg";
import OpenAI from "openai";

const { Pool } = pg;

// ---------------------------------------------------------------------------
// Config from env
// ---------------------------------------------------------------------------

const D365_URL   = process.env.D365CRM_DATABASE_URL;
const OAI_BASE   = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
const OAI_KEY    = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;

if (!D365_URL) { console.error("D365CRM_DATABASE_URL not set"); process.exit(1); }
if (!OAI_BASE || !OAI_KEY) { console.error("AI_INTEGRATIONS_OPENAI_BASE_URL / API_KEY not set"); process.exit(1); }

// ---------------------------------------------------------------------------
// D365 pool
// ---------------------------------------------------------------------------

// Parse the URL manually — the password may contain special characters that
// confuse the pg URL parser. Same approach as d365-postgres-connection.md.
function parseDbUrl(url) {
  const u = new URL(url);
  return {
    host:     u.hostname,
    port:     parseInt(u.port || "5432", 10),
    database: u.pathname.slice(1),
    user:     decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    ssl:      { rejectUnauthorized: false },
  };
}

const pool = new Pool(parseDbUrl(D365_URL));

// ---------------------------------------------------------------------------
// OpenAI client
// ---------------------------------------------------------------------------

const openai = new OpenAI({ baseURL: OAI_BASE, apiKey: OAI_KEY });

// ---------------------------------------------------------------------------
// Prompt (matches ai-summarizer.ts)
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are a technical support case assistant. Given the subject and body of a support email, produce two sections separated by the exact delimiter "---ENTITIES---".

Section 1 (before the delimiter): Write the issue summary in at most 3 sentences. Be factual and specific. This is the AI narrative summary.

Section 2 (after the delimiter): Extract any of the following entities if they are clearly present in the email. Output each on its own line in the exact format "Label: value". Only include lines for entities that are clearly present — do not guess or invent values. If none are found, output the word "None".
  - Customer (company name)
  - Contact (person's name)
  - Serial Number
  - Model (machine/product model)
  - Software Version
  - Error Code
  - Urgency (only if the sender explicitly states urgency or a deadline)

Do not include any markdown, bullet points, headings, or additional commentary beyond what is described above.`;

async function summarise(subject, bodyText) {
  const resp = await openai.chat.completions.create({
    model: "gpt-4o",
    max_tokens: 500,
    temperature: 0.2,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user",   content: `Subject: ${subject.trim()}\n\n${bodyText.trim().slice(0, 4000)}` },
    ],
  });
  const text = resp.choices[0]?.message?.content?.trim() ?? "";
  if (!text) return { prose: null, entities: null };
  const idx = text.indexOf("---ENTITIES---");
  if (idx === -1) return { prose: text, entities: null };
  const prose = text.slice(0, idx).trim() || null;
  const raw   = text.slice(idx + "---ENTITIES---".length).trim();
  const entities = (raw && raw.toLowerCase() !== "none") ? raw : null;
  return { prose, entities };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const client = await pool.connect();

  let rows;
  try {
    const result = await client.query(`
      SELECT DISTINCT ON (a.case_id)
        a.case_id,
        a.message_snapshot
      FROM crm.techdesk_case_email_attachments a
      JOIN crm.techdesk_case c ON c.id = a.case_id
      WHERE a.message_snapshot IS NOT NULL
        AND (c.ai_summary IS NULL OR c.ai_summary = '')
      ORDER BY a.case_id, a.attached_at ASC
    `);
    rows = result.rows;
  } finally {
    client.release();
  }

  console.log(`Found ${rows.length} case(s) needing backfill.`);
  if (rows.length === 0) { await pool.end(); return; }

  let updated = 0, skipped = 0, errors = 0;

  for (const row of rows) {
    const caseId = row.case_id;
    let snap;
    try {
      snap = typeof row.message_snapshot === "string"
        ? JSON.parse(row.message_snapshot)
        : row.message_snapshot;
    } catch {
      console.warn(`  [${caseId}] malformed snapshot — skipping`);
      skipped++; continue;
    }

    if (!snap?.body) {
      console.warn(`  [${caseId}] no body in snapshot — skipping`);
      skipped++; continue;
    }

    try {
      const { prose, entities } = await summarise(snap.subject ?? "", snap.body);
      if (!prose) {
        console.warn(`  [${caseId}] LLM returned no prose — skipping`);
        skipped++; continue;
      }

      const c2 = await pool.connect();
      try {
        if (entities) {
          await c2.query(
            `UPDATE crm.techdesk_case
             SET ai_summary = $1, description = $2,
                 modified_at = to_char(NOW() AT TIME ZONE 'UTC', 'Mon DD, YYYY HH12:MI AM')
             WHERE id = $3`,
            [prose, entities, caseId],
          );
          console.log(`  [${caseId}] ✓ updated ai_summary + description`);
        } else {
          await c2.query(
            `UPDATE crm.techdesk_case
             SET ai_summary = $1,
                 modified_at = to_char(NOW() AT TIME ZONE 'UTC', 'Mon DD, YYYY HH12:MI AM')
             WHERE id = $2`,
            [prose, caseId],
          );
          console.log(`  [${caseId}] ✓ updated ai_summary (no entities extracted)`);
        }
        updated++;
      } finally {
        c2.release();
      }
    } catch (err) {
      console.error(`  [${caseId}] error: ${err.message}`);
      errors++;
    }

    // Small delay to avoid rate-limiting
    await new Promise(r => setTimeout(r, 500));
  }

  await pool.end();
  console.log(`\nDone. updated=${updated} skipped=${skipped} errors=${errors}`);
}

main().catch(err => { console.error(err); process.exit(1); });
