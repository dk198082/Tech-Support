import { getD365CrmPool } from "./d365crm-db.js";
import { getGraphToken, GRAPH_BASE } from "./graph-client.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";
import { getDelegatedTokenState, listConnectedMicrosoftMailboxOwners } from "./microsoft-auth.js";
import { linkMailboxCaseEmails } from "./case-email-links.js";
import type { EmailMailboxAccess } from "./email-store.js";
import { logger } from "./logger.js";
import { readGraphMailJson } from "./graph-mail-read.js";

const PAGE_LIMIT = 2;
const MAILBOX_LIMIT = 10;
const OVERLAP_MS = 5 * 60_000;
// Bootstrap from all retained mail, not an arbitrary recent window. Existing
// cases may already be overdue when this job is first enabled.
const HISTORY_START = new Date(0).toISOString();
const TABLE = "crm.case_email_reconciliation";

type Cursor = {
  owner_key: string;
  mailbox_email: string;
  window_start: string;
  window_end: string | null;
  next_link: string | null;
  covered_through: string | null;
};

/** Scan state contains only server-owned identities and Microsoft paging metadata. */
export async function ensureCaseEmailReconciliationTable() {
  const pool = getD365CrmPool();
  if (!pool) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    owner_key TEXT PRIMARY KEY,
    mailbox_email TEXT NOT NULL,
    window_start TIMESTAMPTZ NOT NULL,
    window_end TIMESTAMPTZ,
    next_link TEXT,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT 'epoch',
    completed_at TIMESTAMPTZ
  )`);
  await pool.query(`ALTER TABLE ${TABLE}
    ADD COLUMN IF NOT EXISTS history_start TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS covered_through TIMESTAMPTZ`);
}

/** Never send a delegated credential to an untrusted continuation URL or another owner. */
export function isMailboxContinuation(url: string, graphOwner: string): boolean {
  try {
    const base = new URL(`${GRAPH_BASE}/${graphOwner}/messages`);
    const next = new URL(url);
    // Graph's continuation can spell the same mailbox with a literal @ rather
    // than %40. Compare decoded segments, never whole decoded paths (which
    // could let an encoded slash change mailbox ownership).
    const parts = (path: string) => path.split("/").map(part => decodeURIComponent(part));
    const expected = parts(base.pathname);
    const actual = parts(next.pathname);
    return next.origin === base.origin && actual.length === expected.length
      && actual.every((part, index) => part === expected[index])
      && !next.username && !next.password && !next.hash;
  } catch {
    return false;
  }
}

async function scanMailbox(cursor: Cursor, mailbox: EmailMailboxAccess, actor: string, decisionAt: string): Promise<boolean> {
  const pool = getD365CrmPool()!;
  const start = new Date(cursor.window_start).toISOString();
  const end = cursor.window_end ? new Date(cursor.window_end).toISOString() : decisionAt;
  const select = "id,subject,from,sender,receivedDateTime,sentDateTime,lastModifiedDateTime,isDraft,conversationId,internetMessageId,internetMessageHeaders";
  // Modified time catches draft-to-sent transitions and folder moves as well
  // as incoming mail. Received time alone can precede the send or move.
  const initial = `${GRAPH_BASE}/${mailbox.graphOwner}/messages?$select=${select}&$top=50`
    + `&$filter=${encodeURIComponent(`lastModifiedDateTime ge ${start} and lastModifiedDateTime le ${end}`)}`
    + "&$orderby=lastModifiedDateTime asc";
  let url = cursor.next_link ?? initial;
  for (let page = 0; page < PAGE_LIMIT; page++) {
    if (!isMailboxContinuation(url, mailbox.graphOwner)) {
      // Drop an expired/corrupt cursor without advancing the durable watermark.
      await pool.query(`UPDATE ${TABLE} SET next_link = NULL WHERE owner_key = $1`, [cursor.owner_key]);
      throw new Error("Invalid mailbox reconciliation continuation");
    }
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${mailbox.accessToken}`, Prefer: 'IdType="ImmutableId"' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      if (response.status === 410) {
        await pool.query(`UPDATE ${TABLE} SET next_link = NULL WHERE owner_key = $1`, [cursor.owner_key]);
      }
      throw new Error(`Case reply reconciliation failed (${response.status})`);
    }
    type MailPage = { value?: Record<string, unknown>[]; "@odata.nextLink"?: string };
    // A malformed successful response must not poison a saved continuation
    // forever, nor be interpreted as an empty/completed mailbox.
    let payload: MailPage;
    try {
      payload = await response.json() as MailPage;
    } catch {
      payload = await readGraphMailJson<MailPage>(url, {
        headers: { Authorization: `Bearer ${mailbox.accessToken}`, Prefer: 'IdType="ImmutableId"' },
      });
    }
    if (!Array.isArray(payload.value)) throw new Error("Microsoft returned an incomplete mailbox page");
    await linkMailboxCaseEmails(payload.value.filter(message => message["isDraft"] !== true), mailbox, actor);
    const next = payload["@odata.nextLink"];
    if (next && !isMailboxContinuation(next, mailbox.graphOwner)) throw new Error("Invalid mailbox continuation");
    if (!next) {
      // The overlap catches eventual consistency and repeated deliveries; admission deduplicates.
      await pool.query(
        `UPDATE ${TABLE} SET window_start = $2, window_end = NULL, next_link = NULL,
          completed_at = NOW(), covered_through = $3 WHERE owner_key = $1`,
        [cursor.owner_key, new Date(new Date(end).getTime() - OVERLAP_MS).toISOString(), end],
      );
      return true;
    }
    // Commit only after the entire page is admitted. A crash safely replays the page.
    await pool.query(`UPDATE ${TABLE} SET window_end = $2, next_link = $3 WHERE owner_key = $1`,
      [cursor.owner_key, end, next]);
    url = next;
  }
  return false;
}

let active: Promise<string | null> | undefined;

/**
 * One bounded, restart-safe pass. Returns the closure decision timestamp only
 * when every required mailbox is covered through that instant in this pass.
 * A recently completed scan is not proof of no reply. Large mailbox sets may
 * conservatively defer closure while background admission continues rotating.
 * No triage status, read flag or case creation is changed here.
 */
export function reconcileCaseEmailReplies(): Promise<string | null> {
  if (active) return active;
  active = reconcile().finally(() => { active = undefined; });
  return active;
}

async function reconcile(): Promise<string | null> {
  const pool = getD365CrmPool();
  if (!pool) return null;
  const lock = await pool.connect();
  let locked = false;
  try {
    // Single scheduler across workers; a busy worker must not close cases prematurely.
    const result = await lock.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(314, 1) AS locked",
    );
    locked = result.rows[0]?.locked === true;
    if (!locked) return null;
    const decisionAt = new Date().toISOString();
    const support = getSupportMailboxEmail();
    const owners = await listConnectedMicrosoftMailboxOwners();
    const targets: Array<{ key: string; email: string; agentId: string | null }> = [
      ...(support ? [{ key: "support", email: support, agentId: null as string | null }] : []),
      ...owners.map(owner => ({ key: `agent:${owner.agentId}`, email: owner.email, agentId: owner.agentId })),
    ];
    // Token deletion must not erase the requirement to inspect a mailbox.
    // Retain identities already discovered by this job, even after disconnect.
    const retained = await pool.query<Cursor>(`SELECT * FROM ${TABLE}`);
    for (const cursor of retained.rows) {
      if (!targets.some(target => target.email.toLowerCase() === cursor.mailbox_email.toLowerCase())) {
        const identityChanged = targets.some(target => target.key === cursor.owner_key);
        targets.push({
          key: identityChanged ? `unavailable:${cursor.mailbox_email.toLowerCase()}` : cursor.owner_key,
          email: cursor.mailbox_email,
          agentId: !identityChanged && cursor.owner_key.startsWith("agent:") ? cursor.owner_key.slice(6) : null,
        });
      }
    }
    // Bootstrap requirements from open-case evidence as well: an owner may
    // have disconnected before this scheduler was ever installed.
    const evidence = await pool.query<{ mailbox_email: string }>(
      `SELECT DISTINCT lower(trim(e.mailbox_email)) AS mailbox_email
       FROM crm.techdesk_case_email_attachments e
       JOIN crm.techdesk_case c ON c.id = e.case_id
       WHERE c.status <> 'Closed' AND trim(e.mailbox_email) <> ''
         AND COALESCE(e.message_snapshot->>'sharedDeliveryState', '') <> 'pending'`,
    );
    for (const row of evidence.rows) {
      if (!targets.some(target => target.email.toLowerCase() === row.mailbox_email)) {
        targets.push({ key: `unavailable:${row.mailbox_email}`, email: row.mailbox_email, agentId: null });
      }
    }
    if (!targets.length) return null;
    for (const target of targets) {
      await pool.query(
        `INSERT INTO ${TABLE} (owner_key, mailbox_email, window_start, history_start) VALUES ($1, $2, $3, $3)
         ON CONFLICT (owner_key) DO UPDATE SET mailbox_email = EXCLUDED.mailbox_email,
           window_start = EXCLUDED.window_start, window_end = NULL, next_link = NULL,
           completed_at = NULL, covered_through = NULL, history_start = EXCLUDED.history_start,
           checked_at = 'epoch'
         WHERE lower(${TABLE}.mailbox_email) <> lower(EXCLUDED.mailbox_email)
            OR ${TABLE}.history_start IS NULL`,
        [target.key, target.email, HISTORY_START],
      );
    }
    const keys = targets.map(target => target.key);
    const cursors = await pool.query<Cursor>(
      `SELECT * FROM ${TABLE} WHERE owner_key = ANY($1::text[]) ORDER BY checked_at, owner_key LIMIT $2`,
      [keys, MAILBOX_LIMIT],
    );
    let failed = false;
    for (const cursor of cursors.rows) {
      // Fair rotation even when a particular connection repeatedly fails.
      await pool.query(`UPDATE ${TABLE} SET checked_at = NOW() WHERE owner_key = $1`, [cursor.owner_key]);
      const target = targets.find(target => target.key === cursor.owner_key)!;
      try {
        let mailbox: EmailMailboxAccess;
        if (target.agentId) {
          const state = await getDelegatedTokenState(target.agentId);
          if (state.status !== "valid" || state.token.email?.trim().toLowerCase() !== target.email.trim().toLowerCase()) {
            throw new Error("Owner-bound Microsoft mailbox connection requires reconnection");
          }
          mailbox = { graphOwner: "me", mailboxEmail: target.email, accessToken: state.token.accessToken };
        } else if (target.key === "support" && target.email.toLowerCase() === support.toLowerCase()) {
          const token = await getGraphToken();
          if (!token) throw new Error("Support mailbox credentials unavailable");
          mailbox = { graphOwner: `users/${encodeURIComponent(support)}`, mailboxEmail: support, accessToken: token };
        } else {
          throw new Error("Case evidence requires an unavailable mailbox owner connection");
        }
        await scanMailbox(cursor, mailbox, target.agentId ?? "System", decisionAt);
      } catch (err) {
        failed = true;
        await pool.query(`UPDATE ${TABLE} SET completed_at = NULL WHERE owner_key = $1`, [cursor.owner_key]);
        // Failed scans retain their watermark and are retried without any app-only fallback.
        logger.warn({ err, ownerKey: cursor.owner_key }, "Background case reply reconciliation deferred");
      }
    }
    const pending = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${TABLE} WHERE owner_key = ANY($1::text[])
       AND (next_link IS NOT NULL OR completed_at IS NULL
         OR covered_through IS NULL OR covered_through < $2::timestamptz)`,
      [keys, decisionAt],
    );
    return !failed && pending.rows[0]?.count === "0" ? decisionAt : null;
  } catch (err) {
    logger.warn({ err }, "Case reply reconciliation unavailable; no-response closure deferred");
    return null;
  } finally {
    if (locked) await lock.query("SELECT pg_advisory_unlock(314, 1)");
    lock.release();
  }
}
