import crypto from "crypto";
import { getGraphToken, GRAPH_BASE } from "./graph-client";
import { logger } from "./logger";
import { touchStoredTeamsThread } from "./teams-thread-store";
import { getDelegatedTokenState } from "./microsoft-auth";

/**
 * Graph Change Notification subscriptions for Teams chat messages.
 *
 * Subscriptions are created with the app-only token (Graph subscriptions use
 * application permissions) and point at POST /api/teams/webhook. They are
 * only registered when the server has a public URL — i.e. in a deployed
 * environment. In dev, the cockpit's 15-second polling covers updates.
 *
 * Graph chat-message subscriptions expire after at most 60 minutes, so a
 * background job renews all active subscriptions every 30 minutes.
 */

interface ChatSubscription {
  subscriptionId: string;
  chatId: string;
  caseId: string;
  threadId: string;
  expiresAt: number;
}

interface PersonalMailboxSubscription {
  subscriptionId: string;
  agentId: string;
  mailboxEmail: string;
  clientState: string;
  expiresAt: number;
}

/** chatId → subscription */
const subscriptions = new Map<string, ChatSubscription>();

/** agentId → personal mailbox subscription */
const personalSubscriptions = new Map<string, PersonalMailboxSubscription>();

/** caseId:threadId → epoch ms of the last webhook notification. */
const lastActivity = new Map<string, number>();

/** agentId → epoch ms of the last personal mailbox webhook notification. */
const lastPersonalMailboxActivity = new Map<string, number>();

function activityKey(caseId: string, threadId: string): string {
  return `${caseId}:${threadId}`;
}

/**
 * Random per-process webhook validation secret echoed back by Graph in each
 * notification. Never derived from other secrets (e.g. SESSION_SECRET).
 * Subscriptions are created by this process and stored in-memory, so a
 * process-lifetime value is sufficient — renewals recreate subscriptions with
 * the current value after a restart.
 */
const CLIENT_STATE = `teams-${crypto.randomBytes(24).toString("base64url")}`;

export function getClientState(): string {
  return CLIENT_STATE;
}

/** Public HTTPS base URL of this server, when deployed. Null in dev. */
export function getPublicBaseUrl(): string | null {
  // Only a deployed environment has a stable public URL Graph can reach.
  if (process.env["REPLIT_DEPLOYMENT"] !== "1") return null;
  const domains = process.env["REPLIT_DOMAINS"];
  if (!domains) return null;
  const first = domains.split(",")[0]?.trim();
  return first ? `https://${first}` : null;
}

const SUBSCRIPTION_TTL_MS = 55 * 60 * 1000; // Graph max for chats is 60 min
const PERSONAL_SUBSCRIPTION_TTL_MS = 55 * 60 * 1000;

/**
 * Ensure a chatMessages change-notification subscription exists for the chat.
 * No-op when no public URL is available (dev) or already subscribed.
 * Never throws — failures degrade to polling.
 */
export async function ensureChatSubscription(
  chatId: string,
  caseId: string,
  threadId = "legacy",
): Promise<void> {
  const baseUrl = getPublicBaseUrl();
  if (!baseUrl) return;

  const existing = subscriptions.get(chatId);
  if (existing && existing.expiresAt > Date.now() + 60_000) return;

  const token = await getGraphToken();
  if (!token) return;

  try {
    const res = await fetch(`${GRAPH_BASE}/subscriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        changeType: "created",
        notificationUrl: `${baseUrl}/api/teams/webhook`,
        resource: `/chats/${chatId}/messages`,
        expirationDateTime: new Date(Date.now() + SUBSCRIPTION_TTL_MS).toISOString(),
        clientState: CLIENT_STATE,
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      logger.warn({ chatId, status: res.status, body: text }, "Teams webhook subscription failed");
      return;
    }
    const sub = (await res.json()) as { id: string; expirationDateTime: string };
    subscriptions.set(chatId, {
      subscriptionId: sub.id,
      chatId,
      caseId,
      threadId,
      expiresAt: new Date(sub.expirationDateTime).getTime(),
    });
    logger.info({ chatId, caseId, threadId, subscriptionId: sub.id }, "Teams webhook subscription created");
  } catch (err) {
    logger.warn({ err, chatId }, "Teams webhook subscription error");
  }
}

/**
 * Ensure a delegated Outlook Inbox subscription exists for one agent.
 *
 * Graph subscriptions are optional: if the app has no public URL, the
 * delegated token is unavailable, or Graph rejects the request, the existing
 * personal-inbox polling path remains authoritative.
 */
export async function ensurePersonalMailboxSubscription(
  agentId: string,
  mailboxEmail: string,
  accessToken: string,
): Promise<void> {
  const baseUrl = getPublicBaseUrl();
  if (!baseUrl || !agentId || !mailboxEmail || !accessToken) return;

  const existing = personalSubscriptions.get(agentId);
  if (
    existing &&
    existing.mailboxEmail.toLowerCase() === mailboxEmail.toLowerCase() &&
    existing.expiresAt > Date.now() + 60_000
  ) {
    return;
  }

  const clientState = `personal-${crypto.randomBytes(24).toString("base64url")}`;
  try {
    const res = await fetch(`${GRAPH_BASE}/subscriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        changeType: "created,updated,deleted",
        notificationUrl: `${baseUrl}/api/teams/webhook`,
        resource: "/me/mailFolders('inbox')/messages",
        expirationDateTime: new Date(Date.now() + PERSONAL_SUBSCRIPTION_TTL_MS).toISOString(),
        clientState,
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      logger.warn({ agentId, status: res.status, body: text }, "Personal Outlook subscription failed");
      return;
    }
    const sub = (await res.json()) as { id?: string; expirationDateTime?: string };
    if (!sub.id || !sub.expirationDateTime) {
      logger.warn({ agentId }, "Personal Outlook subscription response was incomplete");
      return;
    }
    personalSubscriptions.set(agentId, {
      subscriptionId: sub.id,
      agentId,
      mailboxEmail,
      clientState,
      expiresAt: new Date(sub.expirationDateTime).getTime(),
    });
    logger.info({ agentId, mailboxEmail, subscriptionId: sub.id }, "Personal Outlook subscription created");
  } catch (err) {
    logger.warn({ err, agentId }, "Personal Outlook subscription error");
  }
}

/** Renew all active subscriptions (called by the background job). */
export async function renewSubscriptions(): Promise<void> {
  if (subscriptions.size > 0) {
    const token = await getGraphToken();
    if (token) {
      for (const sub of subscriptions.values()) {
        try {
          const res = await fetch(`${GRAPH_BASE}/subscriptions/${sub.subscriptionId}`, {
            method: "PATCH",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              expirationDateTime: new Date(Date.now() + SUBSCRIPTION_TTL_MS).toISOString(),
            }),
          });
          if (res.ok) {
            sub.expiresAt = Date.now() + SUBSCRIPTION_TTL_MS;
          } else {
            // Subscription gone — drop it; it will be recreated on next resolve.
            subscriptions.delete(sub.chatId);
            logger.warn(
              { subscriptionId: sub.subscriptionId, status: res.status },
              "Teams subscription renewal failed — dropped",
            );
          }
        } catch (err) {
          logger.warn({ err, subscriptionId: sub.subscriptionId }, "Teams subscription renewal error");
        }
      }
    }
  }

  // Personal subscriptions use each agent's delegated token, never the
  // app-only token. A failed refresh simply drops that subscription; the
  // normal personal inbox poll will continue to reconcile the mailbox.
  for (const sub of personalSubscriptions.values()) {
    const state = await getDelegatedTokenState(sub.agentId);
    if (state.status !== "valid") {
      personalSubscriptions.delete(sub.agentId);
      logger.warn({ agentId: sub.agentId }, "Personal Outlook subscription renewal skipped — reconnect required");
      continue;
    }
    try {
      const res = await fetch(`${GRAPH_BASE}/subscriptions/${sub.subscriptionId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${state.token.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          expirationDateTime: new Date(Date.now() + PERSONAL_SUBSCRIPTION_TTL_MS).toISOString(),
        }),
      });
      if (res.ok) {
        sub.expiresAt = Date.now() + PERSONAL_SUBSCRIPTION_TTL_MS;
      } else {
        personalSubscriptions.delete(sub.agentId);
        logger.warn(
          { agentId: sub.agentId, subscriptionId: sub.subscriptionId, status: res.status },
          "Personal Outlook subscription renewal failed — dropped",
        );
      }
    } catch (err) {
      logger.warn({ err, agentId: sub.agentId, subscriptionId: sub.subscriptionId }, "Personal Outlook subscription renewal error");
    }
  }
}

let renewalTimer: NodeJS.Timeout | null = null;

/** Start the 30-minute renewal loop (idempotent). Only useful when deployed. */
export function startSubscriptionRenewalJob(): void {
  if (renewalTimer || !getPublicBaseUrl()) return;
  renewalTimer = setInterval(() => {
    renewSubscriptions().catch(() => {});
  }, 30 * 60 * 1000);
  renewalTimer.unref?.();
}

/**
 * Record an incoming webhook notification. Maps the notified subscription
 * back to its case and bumps the case's activity marker so the next cockpit
 * poll picks up fresh messages immediately.
 */
export async function handleNotification(subscriptionId: string, clientState?: string): Promise<void> {
  for (const sub of personalSubscriptions.values()) {
    if (sub.subscriptionId === subscriptionId) {
      if (clientState !== sub.clientState) {
        logger.warn({ subscriptionId, agentId: sub.agentId }, "Personal Outlook webhook: clientState mismatch — ignoring");
        return;
      }
      lastPersonalMailboxActivity.set(sub.agentId, Date.now());
      logger.info({ agentId: sub.agentId }, "Personal Outlook webhook: mailbox changed");
      return;
    }
  }

  if (clientState !== CLIENT_STATE) {
    logger.warn({ subscriptionId }, "Teams webhook: clientState mismatch — ignoring");
    return;
  }
  for (const sub of subscriptions.values()) {
    if (sub.subscriptionId === subscriptionId) {
      lastActivity.set(activityKey(sub.caseId, sub.threadId), Date.now());
      try {
        await touchStoredTeamsThread(sub.caseId, sub.threadId);
      } catch (err) {
        // A webhook acknowledgement should not be retried indefinitely by
        // Graph if a brief database outage occurs. Polling will still fetch
        // the message; log the durable ordering failure for recovery.
        logger.warn({ err, caseId: sub.caseId, threadId: sub.threadId }, "Teams webhook activity could not be persisted");
      }
      logger.info({ caseId: sub.caseId, threadId: sub.threadId }, "Teams webhook: new chat activity");
      return;
    }
  }
}

/** Epoch ms of the last webhook-reported activity for a case (0 = none). */
export function getLastActivity(caseId: string, threadId = "legacy"): number {
  return lastActivity.get(activityKey(caseId, threadId)) ?? 0;
}

/** Epoch ms of the last webhook-reported change for one agent's mailbox. */
export function getLastPersonalMailboxActivity(agentId: string): number {
  return lastPersonalMailboxActivity.get(agentId) ?? 0;
}

/** Remove a personal subscription when an agent disconnects Microsoft. */
export async function removePersonalMailboxSubscription(agentId: string, accessToken?: string): Promise<void> {
  const sub = personalSubscriptions.get(agentId);
  personalSubscriptions.delete(agentId);
  lastPersonalMailboxActivity.delete(agentId);
  if (!sub || !accessToken) return;
  try {
    await fetch(`${GRAPH_BASE}/subscriptions/${sub.subscriptionId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch (err) {
    logger.warn({ err, agentId, subscriptionId: sub.subscriptionId }, "Personal Outlook subscription deletion failed");
  }
}
