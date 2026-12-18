import { useMemo } from "react";
import { caseStageLabel } from "../lib/caseStageLabel";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
} from "recharts";
import { useGetQueueStats, getGetQueueStatsQueryKey } from "@workspace/api-client-react";
import type { Case, Status, ResolutionData } from "../lib/types";
import { TrendingUp, Users, AlertTriangle, BookOpen, Clock, ArrowLeft, Sparkles, Target } from "lucide-react";

interface Props {
  cases: Case[];
  statuses: Record<string, Status>;
  resolutions: Record<string, ResolutionData | null>;
  assignments: Record<string, string>;
  agentName: string;
  onBack: () => void;
}

const STATUS_ORDER: Status[] = [
  "New/Unassigned",
  "In Progress",
  "Solution Identified",
  "Pending Resolution",
];

export function SupervisorDashboard({
  cases,
  statuses,
  resolutions,
  assignments,
  agentName,
  onBack,
}: Props) {
  const statsQuery = useGetQueueStats({
    query: { refetchInterval: 60_000, queryKey: getGetQueueStatsQueryKey() },
  });

  /* ── KPI 1: open cases by status ─────────────────────── */
  const statusCounts = useMemo(() => {
    const counts: Partial<Record<Status, number>> = {};
    cases.forEach((c) => {
      const st = statuses[c.id] ?? c.status;
      if (st !== "Closed") counts[st] = (counts[st] ?? 0) + 1;
    });
    return counts;
  }, [cases, statuses]);

  const totalOpen = Object.values(statusCounts).reduce((a, b) => a + (b ?? 0), 0);

  /* ── KPI 2: SLA risk ──────────────────────────────────── */
  const slaBreached = useMemo(
    () =>
      cases.filter((c) => {
        const st = statuses[c.id] ?? c.status;
        return st !== "Closed" && c.slaSecondsRemaining <= 0;
      }).length,
    [cases, statuses],
  );

  const sla30 = useMemo(
    () =>
      cases.filter((c) => {
        const st = statuses[c.id] ?? c.status;
        return st !== "Closed" && c.slaSecondsRemaining > 0 && c.slaSecondsRemaining <= 1800;
      }).length,
    [cases, statuses],
  );

  const sla60 = useMemo(
    () =>
      cases.filter((c) => {
        const st = statuses[c.id] ?? c.status;
        return (
          st !== "Closed" && c.slaSecondsRemaining > 0 && c.slaSecondsRemaining <= 3600
        );
      }).length,
    [cases, statuses],
  );

  /* ── KPI 4: KB articles this week (server) ────────────── */
  const kbThisWeek = statsQuery.data?.kbArticlesThisWeek ?? 0;

  /* ── Time-to-solution (server) ────────────────────────── */
  const avgTts = statsQuery.data?.avgTimeToSolutionMinutes ?? null;
  const solutionCount = statsQuery.data?.solutionIdentifiedCount ?? 0;

  /** Format minutes as "Xh Ym" or "Ym" or "—" */
  function fmtMinutes(minutes: number | null): string {
    if (minutes === null || minutes < 0) return "—";
    if (minutes < 60) return `${minutes}m`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }

  /* ── KPI 5: cases by assignee ─────────────────────────── */
  const byAssignee = useMemo(() => {
    const counts: Record<string, number> = {};
    cases.forEach((c) => {
      const st = statuses[c.id] ?? c.status;
      if (st === "Closed") return;
      const name = assignments[c.id] ?? c.assignedTo ?? "Unassigned";
      counts[name] = (counts[name] ?? 0) + 1;
    });
    return Object.entries(counts)
      .map(([fullName, count]) => ({
        fullName,
        label: fullName
          .split(" ")
          .map((w) => w[0] ?? "")
          .join(""),
        count,
      }))
      .sort((a, b) => b.count - a.count);
  }, [cases, statuses, assignments]);

  /* ── status breakdown for bars ────────────────────────── */
  const statusBreakdown = useMemo(
    () =>
      STATUS_ORDER.filter((s) => statusCounts[s])
        .map((s) => ({ status: s, count: statusCounts[s]! })),
    [statusCounts],
  );

  const hasSlaAlert = slaBreached > 0 || sla30 > 0;

  return (
    <div className="flex-1 overflow-y-auto bg-background p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold">Queue Health Metrics Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Team-wide view · KB stats refresh every 60 s
          </p>
        </div>
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to queue
        </button>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiCard
          icon={<TrendingUp className="w-5 h-5 text-blue-500" />}
          label="Open Cases"
          value={totalOpen}
        />
        <KpiCard
          icon={<AlertTriangle className="w-5 h-5 text-amber-500" />}
          label="SLA Risk (≤ 60 min)"
          value={sla60 + slaBreached}
          highlight={sla60 + slaBreached > 0}
        />
        <KpiCard
          icon={<BookOpen className="w-5 h-5 text-emerald-500" />}
          label="KB Articles This Week"
          value={statsQuery.isLoading ? "…" : kbThisWeek}
        />
        <KpiCard
          icon={<Users className="w-5 h-5 text-violet-500" />}
          label="Active Agents"
          value={byAssignee.filter((a) => a.fullName !== "Unassigned").length}
        />
      </div>

      {/* Time-to-solution metric */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-lg border bg-card p-4 flex items-start gap-4">
          <div className="mt-0.5 rounded-md bg-teal-50 dark:bg-teal-950/30 p-2 shrink-0">
            <Sparkles className="w-5 h-5 text-[#00C7BE]" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Avg Time to Solution</p>
            <p className="text-2xl font-bold text-foreground mt-0.5">
              {statsQuery.isLoading ? "…" : fmtMinutes(avgTts)}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {statsQuery.isLoading
                ? ""
                : solutionCount === 0
                  ? "No cases have reached Solution Identified yet"
                  : `Across ${solutionCount} case${solutionCount === 1 ? "" : "s"} that reached Solution Identified`}
            </p>
          </div>
        </div>
        <div className="rounded-lg border bg-card p-4 flex items-start gap-4">
          <div className="mt-0.5 rounded-md bg-violet-50 dark:bg-violet-950/30 p-2 shrink-0">
            <Clock className="w-5 h-5 text-violet-500" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Avg Resolution Time (MTTR)</p>
            <p className="text-2xl font-bold text-foreground mt-0.5">
              {statsQuery.isLoading ? "…" : fmtMinutes(statsQuery.data?.overallAvgMttrMinutes ?? null)}
            </p>
            <p className="text-xs text-muted-foreground mt-1">Blended across all categories</p>
          </div>
        </div>
      </div>

      {/* SLA alert banner */}
      {hasSlaAlert && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 flex items-center gap-3">
          <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
          <p className="text-sm text-destructive font-medium">
            {slaBreached > 0 &&
              `${slaBreached} case${slaBreached > 1 ? "s" : ""} already breached SLA`}
            {slaBreached > 0 && sla30 > 0 && " · "}
            {sla30 > 0 &&
              `${sla30} case${sla30 > 1 ? "s" : ""} breaching in under 30 min`}
          </p>
        </div>
      )}

      {/* Charts row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Cases by status */}
        <div className="rounded-lg border bg-card p-4 space-y-3">
          <h2 className="text-sm font-semibold">Cases by Status</h2>
          {statusBreakdown.length === 0 ? (
            <p className="text-sm text-muted-foreground">No open cases</p>
          ) : (
            <div className="space-y-2.5">
              {statusBreakdown.map(({ status, count }) => (
                <div key={status}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-muted-foreground truncate max-w-[70%]">
                      {caseStageLabel(status)}
                    </span>
                    <span className="font-semibold text-foreground">{count}</span>
                  </div>
                  <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#1E2761] rounded-full transition-all"
                      style={{
                        width: `${Math.round((count / totalOpen) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Cases by assignee */}
        <div className="rounded-lg border bg-card p-4 space-y-3">
          <h2 className="text-sm font-semibold">Open Cases by Assignee</h2>
          {byAssignee.length === 0 ? (
            <p className="text-sm text-muted-foreground">No open assigned cases</p>
          ) : (
            <ResponsiveContainer width="100%" height={160}>
              <BarChart
                data={byAssignee}
                margin={{ top: 4, right: 4, bottom: 4, left: -20 }}
              >
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip
                  formatter={(value, _name, props) => [
                    value,
                    (props.payload as { fullName: string }).fullName,
                  ]}
                  labelFormatter={() => ""}
                />
                <Bar dataKey="count" radius={[3, 3, 0, 0]}>
                  {byAssignee.map((entry) => (
                    <Cell
                      key={entry.fullName}
                      fill={entry.fullName === agentName ? "#1E2761" : "#6366f1"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* SLA Performance */}
      {statsQuery.data?.slaPerformance && (
        <SlaPerformanceSection data={statsQuery.data.slaPerformance} />
      )}

      {/* MTTR by category */}
      <div className="rounded-lg border bg-card p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4 text-muted-foreground" />
          <h2 className="text-sm font-semibold">
            Avg Resolution Time (MTTR) by Category
          </h2>
        </div>
        {statsQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !statsQuery.data || statsQuery.data.mttrByCategory.length === 0 ? (
          <p className="text-sm text-muted-foreground">No data yet</p>
        ) : (
          <div className="space-y-2.5">
            {statsQuery.data.mttrByCategory.map(({ category, avgMinutes, caseCount }) => {
              const maxMinutes = Math.max(...statsQuery.data!.mttrByCategory.map(m => m.avgMinutes));
              return (
                <div key={category}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-muted-foreground truncate max-w-[60%]">{category}</span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {fmtMinutes(avgMinutes)}
                      <span className="text-muted-foreground font-normal ml-1">({caseCount})</span>
                    </span>
                  </div>
                  <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-violet-500 rounded-full transition-all"
                      style={{ width: `${Math.round((avgMinutes / maxMinutes) * 100)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* KB by category — data tracked in a future update */}
    </div>
  );
}

// ─── SLA Performance section ──────────────────────────────────────────────────

const PRIORITIES_ORDERED = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;

type SlaBucket = { met: number; breached: number; running: number };

function PriorityRow({ label, bucket }: { label: string; bucket: SlaBucket }) {
  const total = bucket.met + bucket.breached + bucket.running;
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-[68px] shrink-0 text-muted-foreground font-medium">{label}</span>
      <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden flex">
        {total > 0 && (
          <>
            <div
              className="bg-emerald-500 h-full transition-all"
              style={{ width: `${(bucket.met / total) * 100}%` }}
            />
            <div
              className="bg-destructive h-full transition-all"
              style={{ width: `${(bucket.breached / total) * 100}%` }}
            />
          </>
        )}
      </div>
      <span className="shrink-0 text-emerald-700 dark:text-emerald-400 tabular-nums w-[22px] text-right font-semibold">
        {bucket.met}
      </span>
      <span className="shrink-0 text-destructive tabular-nums w-[22px] text-right font-semibold">
        {bucket.breached}
      </span>
      <span className="shrink-0 text-muted-foreground tabular-nums w-[22px] text-right">
        {bucket.running}
      </span>
    </div>
  );
}

function SlaTypeCard({
  label,
  icon,
  data,
}: {
  label: string;
  icon: React.ReactNode;
  data: { total: SlaBucket; byPriority: Record<string, SlaBucket> };
}) {
  const { total } = data;
  const grand = total.met + total.breached + total.running;
  const metPct = grand === 0 ? 0 : Math.round((total.met / grand) * 100);

  return (
    <div className="rounded-lg border bg-card p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {icon}
          <h2 className="text-sm font-semibold">{label}</h2>
        </div>
        <span className={`text-xs font-semibold tabular-nums ${
          total.breached > 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"
        }`}>
          {metPct}% met
        </span>
      </div>

      {/* Total stacked bar */}
      <div className="flex items-center gap-2">
        <div className="flex-1 h-2.5 bg-muted rounded-full overflow-hidden flex">
          {grand > 0 && (
            <>
              <div className="bg-emerald-500 h-full" style={{ width: `${(total.met / grand) * 100}%` }} />
              <div className="bg-destructive h-full" style={{ width: `${(total.breached / grand) * 100}%` }} />
            </>
          )}
        </div>
      </div>

      {/* Legend */}
      <div className="flex gap-3 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
          {total.met} met
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-destructive inline-block" />
          {total.breached} breached
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-muted-foreground/40 inline-block" />
          {total.running} running
        </span>
      </div>

      {/* Per-priority rows */}
      <div className="space-y-1.5 pt-1 border-t">
        <div className="flex items-center gap-2 text-[10px] text-muted-foreground mb-1">
          <span className="w-[68px] shrink-0" />
          <span className="flex-1" />
          <span className="w-[22px] text-right">✓</span>
          <span className="w-[22px] text-right">✗</span>
          <span className="w-[22px] text-right">○</span>
        </div>
        {PRIORITIES_ORDERED.map((p) => (
          <PriorityRow
            key={p}
            label={p.charAt(0) + p.slice(1).toLowerCase()}
            bucket={data.byPriority[p] ?? { met: 0, breached: 0, running: 0 }}
          />
        ))}
      </div>
    </div>
  );
}

interface SlaPerformanceSectionProps {
  data: {
    solutionId: { total: SlaBucket; byPriority: Record<string, SlaBucket> };
    resolution:  { total: SlaBucket; byPriority: Record<string, SlaBucket> };
  };
}

function SlaPerformanceSection({ data }: SlaPerformanceSectionProps) {
  if (!data) return null;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Target className="w-4 h-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">SLA Performance</h2>
        <span className="text-xs text-muted-foreground">✓ met · ✗ breached · ○ running</span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <SlaTypeCard
          label="Solution Identified SLA"
          icon={<Sparkles className="w-4 h-4 text-[#00C7BE]" />}
          data={data.solutionId}
        />
        <SlaTypeCard
          label="Resolution SLA"
          icon={<Target className="w-4 h-4 text-violet-500" />}
          data={data.resolution}
        />
      </div>
    </div>
  );
}

function KpiCard({
  icon,
  label,
  value,
  highlight,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border bg-card p-4 space-y-1 ${
        highlight ? "border-amber-300 bg-amber-50 dark:bg-amber-950/20" : ""
      }`}
    >
      <div className="flex items-center gap-2 text-muted-foreground">
        {icon}
        <span className="text-xs font-medium leading-tight">{label}</span>
      </div>
      <p
        className={`text-2xl font-bold ${
          highlight ? "text-amber-600" : "text-foreground"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
