/**
 * SLAPillGroup — displays three SLA clocks for a case in a compact card:
 *   1st Response · Solution Identified · Resolution
 *
 * Each pill shows time remaining (or time taken) and a coloured status badge.
 * The component self-ticks every second so Solution ID and Resolution countdowns
 * stay live without requiring the parent to re-render.
 */

import { useState, useEffect, useMemo } from "react";
import { Target } from "lucide-react";
import type { Priority, Status } from "../lib/types";
import {
  SLA_TARGETS,
  parseStoredTs,
  formatDuration,
  type SLATargets,
} from "../lib/sla-config";

// ─── Types ───────────────────────────────────────────────────────────────────

export type SLAState = "tracking" | "at_risk" | "breached" | "met" | "met_late";

export interface PillData {
  label: string;
  value: string;
  state: SLAState;
}

// ─── State config ─────────────────────────────────────────────────────────────

const STATE_DOT: Record<SLAState, string> = {
  tracking:  "bg-emerald-500",
  at_risk:   "bg-amber-500",
  breached:  "bg-destructive",
  met:       "bg-emerald-500",
  met_late:  "bg-amber-500",
};

export const STATE_LABEL: Record<SLAState, string> = {
  tracking:  "On Track",
  at_risk:   "At Risk",
  breached:  "Breached",
  met:       "Met ✓",
  met_late:  "Late",
};

export const STATE_TEXT: Record<SLAState, string> = {
  tracking:  "text-emerald-700 dark:text-emerald-400",
  at_risk:   "text-amber-600 dark:text-amber-400",
  breached:  "text-destructive",
  met:       "text-emerald-700 dark:text-emerald-400",
  met_late:  "text-amber-600 dark:text-amber-400",
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Statuses where first response has NOT yet occurred. */
const PRE_RESPONSE_STATUSES: Status[] = ["New/Unassigned"];

/**
 * Compute the SLAState for a running SLA given seconds remaining and the total target.
 * At-risk threshold: 20% of the target remaining.
 */
function runningState(secsLeft: number, target: number): SLAState {
  if (secsLeft <= 0) return "breached";
  if (secsLeft < target * 0.2) return "at_risk";
  return "tracking";
}

/**
 * Format a "time over" value, e.g. "2h 15m over".
 */
function overLabel(secsLeft: number): string {
  return `${formatDuration(secsLeft)} over`;
}

// ─── Computation ──────────────────────────────────────────────────────────────

export function computeSLAPills(
  now: number,
  targets: SLATargets,
  status: Status,
  createdDate: Date,
  solutionIdentifiedAt: string | undefined,
  resolvedAt: string | undefined,
): PillData[] {
  // ── 1. First Response ───────────────────────────────────────────────────────
  const hasResponded = !(PRE_RESPONSE_STATUSES as string[]).includes(status);
  const frDeadline = new Date(createdDate.getTime() + targets.firstResponse * 1_000);
  const frSecsLeft = Math.round((frDeadline.getTime() - now) / 1_000);

  let firstResponse: PillData;
  if (hasResponded) {
    // We don't have a precise response timestamp — assume on-time if SLA hasn't
    // expired yet (or use met_late when deadline has already passed).
    firstResponse = {
      label: "First Response",
      value: "Responded ✓",
      state: frSecsLeft >= 0 ? "met" : "met_late",
    };
  } else {
    const state = runningState(frSecsLeft, targets.firstResponse);
    firstResponse = {
      label: "First Response",
      value: frSecsLeft <= 0 ? overLabel(frSecsLeft) : formatDuration(frSecsLeft),
      state,
    };
  }

  // ── 2. Solution Identified ──────────────────────────────────────────────────
  const siDeadline = new Date(createdDate.getTime() + targets.solutionIdentified * 1_000);
  const siSecsLeft = Math.round((siDeadline.getTime() - now) / 1_000);
  const siDate = parseStoredTs(solutionIdentifiedAt);

  let solutionId: PillData;
  if (siDate) {
    const takenSecs = Math.round((siDate.getTime() - createdDate.getTime()) / 1_000);
    const onTime = takenSecs <= targets.solutionIdentified;
    solutionId = {
      label: "Solution Identified",
      value: onTime
        ? `Met in ${formatDuration(takenSecs)}`
        : `Late by ${formatDuration(takenSecs - targets.solutionIdentified)}`,
      state: onTime ? "met" : "met_late",
    };
  } else {
    const state = runningState(siSecsLeft, targets.solutionIdentified);
    solutionId = {
      label: "Solution Identified",
      value: siSecsLeft <= 0 ? overLabel(siSecsLeft) : formatDuration(siSecsLeft),
      state,
    };
  }

  // ── 3. Resolution ───────────────────────────────────────────────────────────
  const resDeadline = new Date(createdDate.getTime() + targets.resolution * 1_000);
  const resSecsLeft = Math.round((resDeadline.getTime() - now) / 1_000);
  const resDate = parseStoredTs(resolvedAt);
  const isClosed = status === "Closed";

  let resolution: PillData;
  if (resDate || isClosed) {
    // Use resolvedAt timestamp if available, otherwise approximate with now.
    const effectiveDate = resDate ?? new Date(now);
    const takenSecs = Math.round((effectiveDate.getTime() - createdDate.getTime()) / 1_000);
    const onTime = takenSecs <= targets.resolution;
    resolution = {
      label: "Resolution",
      value: onTime
        ? `Met in ${formatDuration(takenSecs)}`
        : `Late by ${formatDuration(takenSecs - targets.resolution)}`,
      state: onTime ? "met" : "met_late",
    };
  } else {
    const state = runningState(resSecsLeft, targets.resolution);
    resolution = {
      label: "Resolution",
      value: resSecsLeft <= 0 ? overLabel(resSecsLeft) : formatDuration(resSecsLeft),
      state,
    };
  }

  return [firstResponse, solutionId, resolution];
}

// ─── Component ────────────────────────────────────────────────────────────────

interface Props {
  priority: Priority;
  status: Status;
  /** "Mon DD, YYYY HH12:MI AM" — case creation timestamp from DB. */
  createdAt: string;
  /** Set when the case first reaches "Solution Identified". */
  solutionIdentifiedAt?: string;
  /** Set when the case is closed/resolved. */
  resolvedAt?: string;
  compact?: boolean;
  /** When true, the parent supplies the shared group container styling. */
  grouped?: boolean;
}

export function SLAPillGroup({
  priority,
  status,
  createdAt,
  solutionIdentifiedAt,
  resolvedAt,
  compact,
  grouped = false,
}: Props) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);

  const targets = SLA_TARGETS[priority];
  const createdDate = useMemo(() => parseStoredTs(createdAt), [createdAt]);

  const pills = useMemo((): PillData[] => {
    if (!createdDate) return [];
    return computeSLAPills(now, targets, status, createdDate, solutionIdentifiedAt, resolvedAt);
  }, [now, targets, status, createdDate, solutionIdentifiedAt, resolvedAt]);

  if (pills.length === 0) return null;

  return (
    <div
      className={grouped ? "shrink-0" : "rounded-lg border border-[#D6E4FF] bg-[#EEF4FF] px-3 py-2 shrink-0"}
      data-testid="sla-pill-group"
    >
      {!grouped && <div className="flex items-center gap-1.5 text-base font-bold text-foreground mb-1.5">
        <Target className="w-4 h-4 text-[#1E2761]" aria-hidden="true" />
        Target
      </div>}
      <div className={`space-y-1 ${compact ? "" : "space-y-1.5"}`}>
        {pills.map((pill) => (
          <div key={pill.label} className="flex items-center gap-2.5">
            {/* Label */}
              <span className="text-[11px] font-medium text-muted-foreground w-[118px] shrink-0 leading-none">
              {pill.label}
            </span>

            {/* Time value */}
            <span className="text-[11px] font-semibold text-foreground w-[104px] shrink-0 leading-none tabular-nums">
              {pill.value}
            </span>

            {/* Status dot + label */}
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATE_DOT[pill.state]}`} />
            <span className={`text-[11px] font-semibold leading-none ${STATE_TEXT[pill.state]}`}>
              {STATE_LABEL[pill.state]}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
