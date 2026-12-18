/**
 * email-poller.ts
 *
 * Background poller that watches the configured shared Tech Support mailbox
 * for new unread emails and runs them through the auto-case-intake pipeline.
 *
 * Poll interval: every 2 minutes (configurable via EMAIL_POLLER_INTERVAL_MS env var).
 *
 * The poller only runs when:
 *   - Graph credentials are configured (GRAPH_CLIENT_ID / GRAPH_CLIENT_SECRET / GRAPH_TENANT_ID)
 *   - The D365 PostgreSQL pool is reachable (required to create cases and log entries)
 *
 * On each poll cycle:
 *   1. Fetch the 50 most recent unread messages from the inbox
 *   2. Filter to emails not already in processedEmailIds
 *   3. Call processInboundEmail for each new message
 *   4. Optionally mark emails as read in Graph after successful case creation
 */

import { logger } from "./logger.js";
import { getGraphToken, GRAPH_BASE } from "./graph-client.js";
import { getD365CrmPool } from "./d365crm-db.js";
import {
  isEmailProcessed,
  seedProcessedEmailIds,
  type InboundEmailMessage,
} from "./email-case-intake.js";
import { insertTriageItem } from "./email-triage-store.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The shared mailbox monitored for inbound support requests. */
const INTAKE_MAILBOX = getSupportMailboxEmail();

/**
 * Sender address patterns to skip unconditionally.
 * Automated digests, mailer-daemons, and notification bots must never create cases.
 */
const AUTOMATED_SENDER_RE =
  /noreply|no-reply|do.not.reply|donotreply|mailer.daemon|postmaster|bounce|digest|automated|notification|alert@|newsletter|support-bot/i;

/**
 * Only emails forwarded from these addresses will trigger case creation.
 * All other senders are silently skipped (regardless of CRM match).
 * Approved forwarders: spathak@tiniusolsen.com, michael.millane@tiniusolsen.com,
 * bbushey@tiniusolsen.com.
 * Temporary allowlist — to be replaced with a configurable setting later.
 */
const ALLOWED_FORWARDERS = new Set([
  "spathak@tiniusolsen.com",
  "michael.millane@tiniusolsen.com",
  "bbushey@tiniusolsen.com",
]);

/** Default poll interval: 2 minutes. Override with EMAIL_POLLER_INTERVAL_MS. */
const DEFAULT_INTERVAL_MS = 2 * 60 * 1000;

// ---------------------------------------------------------------------------
// Poller state
// ---------------------------------------------------------------------------

export interface PollerStatus {
  running: boolean;
  lastPollAt: string | null;
  lastPollResult: string | null;
  totalCasesCreated: number;
  totalEmailsSkipped: number;
  totalErrors: number;
  intervalMs: number;
}

const state: PollerStatus = {
  running: false,
  lastPollAt: null,
  lastPollResult: null,
  totalCasesCreated: 0,
  totalEmailsSkipped: 0,
  totalErrors: 0,
  intervalMs: DEFAULT_INTERVAL_MS,
};

let pollerHandle: ReturnType<typeof setInterval> | null = null;

// ---------------------------------------------------------------------------
// Graph helpers
// ---------------------------------------------------------------------------

function graphHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

/** Fetch unread messages from the intake mailbox inbox (including attachment metadata). */
async function fetchUnreadMessages(token: string): Promise<InboundEmailMessage[]> {
  const encoded = encodeURIComponent(INTAKE_MAILBOX);
  const select = "id,subject,from,sender,receivedDateTime,isRead,hasAttachments,body";
  const expand = "$expand=attachments($select=id,name,size,contentType)";
  const url =
    `${GRAPH_BASE}/users/${encoded}/mailFolders/inbox/messages` +
    `?$filter=isRead eq false` +
    `&$select=${select}` +
    `&${expand}` +
    `&$top=50` +
    `&$orderby=receivedDateTime asc`;

  const res = await fetch(url, { headers: graphHeaders(token) });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Graph inbox fetch failed: ${res.status} ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as { value: Record<string, unknown>[] };
  return (data.value ?? []).map(gm => {
    const sender =
      ((gm["sender"] as Record<string, unknown>)?.["emailAddress"] as Record<string, string>) ??
      ((gm["from"] as Record<string, unknown>)?.["emailAddress"] as Record<string, string>);

    const bodyContent =
      ((gm["body"] as Record<string, unknown>)?.["content"] as string) ?? "";

    const rawAttachments = Array.isArray(gm["attachments"])
      ? (gm["attachments"] as Array<Record<string, unknown>>)
      : [];

    return {
      id: String(gm["id"] ?? ""),
      subject: String(gm["subject"] ?? "(no subject)"),
      body: bodyContent,
      from: sender?.["name"] ?? sender?.["address"] ?? "Unknown",
      fromEmail: sender?.["address"] ?? "",
      receivedAt: String(gm["receivedDateTime"] ?? new Date().toISOString()),
      hasAttachments: Boolean(gm["hasAttachments"]),
       isRead: Boolean(gm["isRead"]),
      attachments: rawAttachments
        .filter(a => typeof a["name"] === "string")
        .map(a => ({
          id: String(a["id"] ?? ""),
          name: String(a["name"]),
          ...(typeof a["size"] === "number" ? { sizeBytes: a["size"] } : {}),
          ...(typeof a["contentType"] === "string" ? { contentType: a["contentType"] } : {}),
        })),
    };
  });
}

/**
 * Mark a Graph message as read so it is not picked up again.
 * Failure is non-fatal — the in-memory processedEmailIds Set handles deduplication.
 */
async function markMessageRead(token: string, messageId: string): Promise<void> {
  const encoded = encodeURIComponent(INTAKE_MAILBOX);
  const url = `${GRAPH_BASE}/users/${encoded}/messages/${messageId}`;
  try {
    await fetch(url, {
      method: "PATCH",
      headers: graphHeaders(token),
      body: JSON.stringify({ isRead: true }),
    });
  } catch (err) {
    logger.warn({ err, messageId }, "email-poller: failed to mark message read");
  }
}

// ---------------------------------------------------------------------------
// Poll cycle
// ---------------------------------------------------------------------------

async function runPollCycle(): Promise<void> {
  const token = await getGraphToken();
  if (!token) {
    logger.debug("email-poller: no Graph token — skipping cycle");
    return;
  }

  const pool = getD365CrmPool();
  if (!pool) {
    logger.debug("email-poller: D365 pool unavailable — skipping cycle");
    return;
  }

  const cycleStart = new Date().toISOString();
  state.lastPollAt = cycleStart;

  let created = 0;
  let skipped = 0;
  let errors = 0;

  try {
    const messages = await fetchUnreadMessages(token);
    const newMessages = messages.filter(
      m =>
        !isEmailProcessed(m.id) &&
        !AUTOMATED_SENDER_RE.test(m.fromEmail) &&
        ALLOWED_FORWARDERS.has(m.fromEmail.toLowerCase()),
    );

    if (newMessages.length === 0) {
      state.lastPollResult = "no new messages";
      return;
    }

    logger.info({ count: newMessages.length }, "email-poller: queueing new messages for triage");

    for (const msg of newMessages) {
      try {
        // Stage in the triage queue — a human agent will decide whether to
        // create a case or reject it.  Mark the message as read in Graph so
        // it is not picked up again on the next poll cycle.
        await insertTriageItem(msg);
        await markMessageRead(token, msg.id);
        created++;
        state.totalCasesCreated++; // repurposed: counts emails queued for triage
      } catch (err) {
        errors++;
        state.totalErrors++;
        logger.warn({ err, emailId: msg.id }, "email-poller: failed to queue email for triage");
      }
    }

    state.lastPollResult =
      `queued ${created}, skipped ${skipped}, errors ${errors}`;
  } catch (err) {
    errors++;
    state.totalErrors++;
    state.lastPollResult = `error: ${err instanceof Error ? err.message : String(err)}`;
    logger.error({ err }, "email-poller: poll cycle failed");
  }
}

// ---------------------------------------------------------------------------
// Start / stop / manual trigger
// ---------------------------------------------------------------------------

/**
 * Start the background email poller.
 * Safe to call multiple times — subsequent calls are no-ops if already running.
 */
export async function startEmailPoller(): Promise<void> {
  if (state.running) {
    logger.info("email-poller: already running");
    return;
  }

  // Resolve interval from env (allow override for testing)
  const envMs = parseInt(process.env["EMAIL_POLLER_INTERVAL_MS"] ?? "", 10);
  state.intervalMs = Number.isFinite(envMs) && envMs > 0 ? envMs : DEFAULT_INTERVAL_MS;

  // Seed dedup Set from DB before first poll
  await seedProcessedEmailIds();

  // Run immediately on start, then on interval
  void runPollCycle().catch(err =>
    logger.error({ err }, "email-poller: initial poll cycle failed"),
  );

  pollerHandle = setInterval(() => {
    void runPollCycle().catch(err =>
      logger.error({ err }, "email-poller: scheduled poll cycle failed"),
    );
  }, state.intervalMs);

  state.running = true;

  logger.info(
    { mailbox: INTAKE_MAILBOX, intervalMs: state.intervalMs },
    "email-poller: started",
  );
}

/** Stop the poller (used in tests or graceful shutdown). */
export function stopEmailPoller(): void {
  if (pollerHandle) {
    clearInterval(pollerHandle);
    pollerHandle = null;
  }
  state.running = false;
  logger.info("email-poller: stopped");
}

/** Trigger an immediate poll cycle outside the normal interval (e.g. from the admin API). */
export async function triggerPollNow(): Promise<PollerStatus> {
  await runPollCycle();
  return { ...state };
}

/** Return the current poller status (read-only copy). */
export function getPollerStatus(): PollerStatus {
  return { ...state };
}
