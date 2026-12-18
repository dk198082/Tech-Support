import type { EmailMessage } from "@workspace/api-zod";
import { parseCanonicalEmailTimestamp } from "./email-utils.js";

/** Only messages admitted to the exact case may be passed to this resolver. */
export function resolveLatestUpdateSource(
  saved: { latestUpdate?: string; latestUpdateEmailId?: string; latestUpdateEmailAt?: string },
  messages: EmailMessage[],
) {
  const latestUpdate = saved.latestUpdate ?? "";
  if (!latestUpdate.trim() || !saved.latestUpdateEmailId || !saved.latestUpdateEmailAt) {
    return { status: "missing" as const, latestUpdate };
  }
  const source = messages.find(message => message.id === saved.latestUpdateEmailId);
  const savedAt = parseCanonicalEmailTimestamp(saved.latestUpdateEmailAt);
  const sourceAt = source ? parseCanonicalEmailTimestamp(source.timestamp) : null;
  if (!source || savedAt === null || sourceAt === null || savedAt !== sourceAt) {
    return { status: "unavailable" as const, latestUpdate };
  }
  const times = messages.map(message => parseCanonicalEmailTimestamp(message.timestamp));
  // Unknown dates cannot establish whether this update covers the latest email.
  if (times.some(time => time === null)) {
    return { status: "unavailable" as const, latestUpdate };
  }
  return {
    status: times.some(time => time! > sourceAt) ? "stale" as const : "verified" as const,
    latestUpdate,
    subject: source.subject,
    timestamp: new Date(sourceAt).toISOString(),
  };
}
