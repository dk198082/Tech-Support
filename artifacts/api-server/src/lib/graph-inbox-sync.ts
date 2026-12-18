import { GRAPH_BASE } from "./graph-client.js";
import { logger } from "./logger.js";

export interface InboxMessageMetadata {
  hasAttachments?: boolean;
  isRead?: boolean;
}

/**
 * Return pending message IDs that are no longer in the mailbox Inbox.
 * A non-404 Graph failure is treated as unknown so a transient outage cannot
 * make a valid pending email disappear from the cockpit.
 *
 * When supplied, `onMessageFound` receives the lightweight metadata returned
 * by the same existence check. This lets callers refresh stale queue fields
 * (such as attachment indicators) without introducing a second Graph request.
 */
export async function findMessagesMissingFromInbox(
  accessToken: string,
  mailbox: string | null,
  messageIds: string[],
  onMessageFound?: (messageId: string, metadata: InboxMessageMetadata) => void,
): Promise<Set<string>> {
  const missing = new Set<string>();
  const owner = mailbox ? `users/${encodeURIComponent(mailbox)}` : "me";
  const maxConcurrentChecks = 4;

  async function inspectMessage(messageId: string): Promise<void> {
    const url =
      `${GRAPH_BASE}/${owner}/mailFolders/inbox/messages/${encodeURIComponent(messageId)}` +
        "?$select=id,hasAttachments,isRead";
    try {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (response.status === 404) {
        missing.add(messageId);
      } else if (response.ok) {
        const body = (await response.json()) as { hasAttachments?: unknown; isRead?: unknown };
        onMessageFound?.(messageId, {
          ...(typeof body.hasAttachments === "boolean"
            ? { hasAttachments: body.hasAttachments }
            : {}),
          ...(typeof body.isRead === "boolean"
            ? { isRead: body.isRead }
            : {}),
        });
      } else if (!response.ok) {
        logger.warn(
          { status: response.status, messageId },
          "graph-inbox-sync: could not verify pending message location",
        );
      }
    } catch (err) {
      logger.warn({ err, messageId }, "graph-inbox-sync: message location check failed");
    }
  }

  // Queue rows can be numerous; avoid a large burst of Graph requests every
  // inbox refresh, which otherwise can throttle both the location and
  // attachment-metadata reconciliation.
  for (let index = 0; index < messageIds.length; index += maxConcurrentChecks) {
    await Promise.all(messageIds.slice(index, index + maxConcurrentChecks).map(inspectMessage));
  }

  return missing;
}