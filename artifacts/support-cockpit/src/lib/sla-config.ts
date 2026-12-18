/**
 * SLA target durations for TechDesk support cases.
 *
 * Source: Tech_Support_SLAs.xlsx
 *
 * Three SLA clocks per case — all measured from case creation:
 *   1. First Response   — time until the first agent response to the customer
 *   2. Solution Identified — time until a solution is found (Solution Identified stage)
 *   3. Resolution       — time until the issue is fully resolved (Closed)
 *
 * All values are in seconds.
 */

import type { Priority } from "./types";

export interface SLATargets {
  firstResponse: number;
  solutionIdentified: number;
  resolution: number;
}

export const SLA_TARGETS: Record<Priority, SLATargets> = {
  CRITICAL: {
    firstResponse:     4 * 3_600,          //  4 hours
    solutionIdentified: 7 * 24 * 3_600,    //  1 week
    resolution:        14 * 24 * 3_600,    //  2 weeks
  },
  HIGH: {
    firstResponse:     8 * 3_600,          //  8 hours
    solutionIdentified: 14 * 24 * 3_600,   //  2 weeks
    resolution:        28 * 24 * 3_600,    //  4 weeks
  },
  MEDIUM: {
    firstResponse:     24 * 3_600,         //  1 day
    solutionIdentified: 21 * 24 * 3_600,   //  3 weeks
    resolution:        42 * 24 * 3_600,    //  6 weeks
  },
  LOW: {
    firstResponse:     48 * 3_600,         //  2 days
    solutionIdentified: 28 * 24 * 3_600,   //  4 weeks
    resolution:        56 * 24 * 3_600,    //  8 weeks
  },
};

/**
 * Parse the DB text timestamp format "Mon DD, YYYY HH12:MI AM"
 * (e.g. "Oct 15, 2023 11:30 AM") to a JS Date.
 * Returns null when the string is empty, undefined, or unparseable.
 */
export function parseStoredTs(ts: string | undefined | null): Date | null {
  if (!ts) return null;
  const d = new Date(ts);
  return Number.isFinite(d.getTime()) ? d : null;
}

/**
 * Human-readable duration from an absolute number of seconds.
 * e.g. 90061 → "1d 1h", 3900 → "1h 5m", 45 → "< 1m"
 */
export function formatDuration(seconds: number): string {
  const abs = Math.abs(Math.round(seconds));
  const d = Math.floor(abs / 86_400);
  const h = Math.floor((abs % 86_400) / 3_600);
  const m = Math.floor((abs % 3_600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return "< 1m";
}
