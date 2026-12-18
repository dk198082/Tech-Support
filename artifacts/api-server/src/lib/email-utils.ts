/**
 * Shared email utility functions.
 */

/**
 * Parse a display timestamp to milliseconds for chronological comparison.
 *
 * The email store uses two families of timestamp strings:
 *   1. Absolute: "Aug 13, 2026 10:30 AM" (from toLocaleString with en-US options)
 *   2. Relative:  "Today 10:14 AM" | "Yesterday 3:45 PM" (from mock seed / cockpit)
 *
 * Date.parse() handles family 1 correctly on all modern engines, but cannot
 * parse family 2.  This helper resolves relative prefixes before parsing so
 * "Today" and "Yesterday" sort correctly relative to absolute dates.
 *
 * Truly unparseable timestamps (after resolution) are treated as Date.now(),
 * placing them at the end of the sorted list — they are more likely to be
 * recent messages than ancient ones.
 */
function resolveRelativeEmailTimestamp(timestamp: string): string {
  let ts = timestamp.trim();

  if (/^today\b/i.test(ts)) {
    const d = new Date();
    const prefix = d.toLocaleDateString("en-US", {
      month: "short", day: "numeric", year: "numeric",
    });
    ts = ts.replace(/^today\b/i, prefix);
  } else if (/^yesterday\b/i.test(ts)) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const prefix = d.toLocaleDateString("en-US", {
      month: "short", day: "numeric", year: "numeric",
    });
    ts = ts.replace(/^yesterday\b/i, prefix);
  }

  return ts;
}

/**
 * Parse an email timestamp when its value must be trustworthy. Unlike
 * parseEmailTimestamp, malformed values are rejected instead of treated as now.
 */
export function parseCanonicalEmailTimestamp(timestamp: string): number | null {
  if (!timestamp.trim()) return null;
  const ms = Date.parse(resolveRelativeEmailTimestamp(timestamp));
  return Number.isFinite(ms) ? ms : null;
}

export function parseEmailTimestamp(timestamp: string): number {
  if (!timestamp) return Date.now();
  const ms = parseCanonicalEmailTimestamp(timestamp);
  // Fallback: treat unparseable as current time (sorts last = most recent)
  return ms ?? Date.now();
}
