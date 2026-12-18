import { useMemo } from "react";
import { caseStageLabel } from "../lib/caseStageLabel";
import {
  BarChart, Bar, ComposedChart, Line, Legend, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell,
} from "recharts";
import { AlertTriangle, Users, Clock, BookOpen, Activity, RefreshCw, ArrowLeft } from "lucide-react";
import { Link } from "wouter";
import {
  useGetQueueStats,
  getGetQueueStatsQueryKey,
} from "@workspace/api-client-react";
import type { QueueStats, SlaBreachCase, MttrCategory, WeeklyCaseVolume } from "@workspace/api-client-react";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const STATUS_ORDER = [
  "New/Unassigned",
  "In Progress",
  "Solution Identified",
  "Pending Resolution",
  "Closed",
];

const STATUS_COLOURS: Record<string, string> = {
  "New/Unassigned":    "#94a3b8",
  "In Progress":       "#34d399",
  "Solution Identified": "#00c7be",
  "Pending Resolution": "#a78bfa",
  "Closed":            "#6ee7b7",
};

const PRIORITY_COLOURS: Record<string, string> = {
  CRITICAL: "#ef4444",
  HIGH:     "#f97316",
  MEDIUM:   "#eab308",
  LOW:      "#22c55e",
};

const MTTR_BAR_COLOUR = "#818cf8";

function formatSlaRemaining(seconds: number): string {
  if (seconds <= 0) return "BREACHED";
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatDays(days: number): string {
  const fractionDigits = days >= 10 ? 0 : days >= 1 ? 1 : 2;
  return `${Number(days.toFixed(fractionDigits))}d`;
}

function relativeTime(isoString: string): string {
  try {
    const diffMs = Date.now() - new Date(isoString).getTime();
    const secs = Math.floor(diffMs / 1000);
    if (secs < 60) return "just now";
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ago`;
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function KpiCard({
  icon, label, value, subLabel, accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  subLabel?: string;
  accent?: string;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-5 flex flex-col gap-2 shadow-sm">
      <div className="flex items-center gap-2 text-muted-foreground text-sm">
        <span className={accent ?? "text-muted-foreground"}>{icon}</span>
        <span className="font-medium">{label}</span>
      </div>
      <div className="text-3xl font-bold text-foreground leading-none">{value}</div>
      {subLabel && <div className="text-xs text-muted-foreground">{subLabel}</div>}
    </div>
  );
}

function StatusBreakdown({ byStatus }: { byStatus: Record<string, number> }) {
  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const rows = STATUS_ORDER.filter(s => byStatus[s] !== undefined).map(s => ({
    status: s,
    count: byStatus[s] ?? 0,
    pct: total > 0 ? Math.round(((byStatus[s] ?? 0) / total) * 100) : 0,
  }));

  return (
    <div className="bg-card border border-border rounded-xl p-5 shadow-sm flex flex-col gap-3">
      <h3 className="font-semibold text-sm text-foreground">Cases by Status</h3>
      <div className="flex flex-col gap-2">
        {rows.map(({ status, count, pct }) => (
          <div key={status} className="flex items-center gap-3">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ background: STATUS_COLOURS[status] ?? "#94a3b8" }}
            />
            <span className="text-sm text-foreground flex-1 truncate">{caseStageLabel(status)}</span>
            <div className="flex items-center gap-2 shrink-0">
              <div className="w-20 h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${pct}%`, background: STATUS_COLOURS[status] ?? "#94a3b8" }}
                />
              </div>
              <span className="text-xs font-semibold text-foreground w-4 text-right">{count}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SlaBreachTable({ breaches }: { breaches: SlaBreachCase[] }) {
  if (breaches.length === 0) {
    return (
      <div className="bg-card border border-border rounded-xl p-5 shadow-sm flex flex-col gap-3">
        <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-500" />
          Target Breaches Within 1 Hour
        </h3>
        <p className="text-sm text-muted-foreground py-4 text-center">
          No cases breaching Target in the next hour ✓
        </p>
      </div>
    );
  }

  return (
    <div className="bg-card border border-border rounded-xl p-5 shadow-sm flex flex-col gap-3">
      <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-500" />
        Target Breaches Within 1 Hour
        <span className="ml-auto bg-destructive/10 text-destructive text-xs font-bold rounded-full px-2 py-0.5">
          {breaches.length}
        </span>
      </h3>
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground border-b border-border">
              <th className="text-left font-medium pb-2 px-1">Case</th>
              <th className="text-left font-medium pb-2 px-1 hidden sm:table-cell">Category</th>
              <th className="text-left font-medium pb-2 px-1 hidden md:table-cell">Assigned</th>
              <th className="text-left font-medium pb-2 px-1">Priority</th>
              <th className="text-right font-medium pb-2 px-1">Time Left</th>
            </tr>
          </thead>
          <tbody>
            {breaches.map(c => (
              <tr key={c.caseId} className="border-b border-border/50 hover:bg-muted/30 transition-colors">
                <td className="py-2 px-1">
                  <div className="font-medium text-foreground text-xs leading-tight">{c.caseId}</div>
                  <div className="text-muted-foreground text-xs truncate max-w-[160px]">{c.title}</div>
                </td>
                <td className="py-2 px-1 hidden sm:table-cell text-xs text-muted-foreground">{c.category}</td>
                <td className="py-2 px-1 hidden md:table-cell text-xs text-muted-foreground">{c.assignedTo}</td>
                <td className="py-2 px-1">
                  <span
                    className="text-[10px] font-bold rounded-full px-1.5 py-0.5 leading-none"
                    style={{
                      background: (PRIORITY_COLOURS[c.priority] ?? "#94a3b8") + "22",
                      color: PRIORITY_COLOURS[c.priority] ?? "#94a3b8",
                    }}
                  >
                    {c.priority}
                  </span>
                </td>
                <td className="py-2 px-1 text-right">
                  <span
                    className={
                      "text-xs font-bold tabular-nums " +
                      (c.slaSecondsRemaining <= 0
                        ? "text-destructive"
                        : c.slaSecondsRemaining < 1800
                          ? "text-amber-600"
                          : "text-orange-500")
                    }
                  >
                    {formatSlaRemaining(c.slaSecondsRemaining)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AgentWorkload({ byAssignee }: { byAssignee: Record<string, number> }) {
  const agents = Object.entries(byAssignee)
    .sort((a, b) => b[1] - a[1]);
  const max = agents.reduce((m, [, v]) => Math.max(m, v), 1);

  return (
    <div className="bg-card border border-border rounded-xl p-5 shadow-sm flex flex-col gap-3">
      <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
        <Users className="w-4 h-4 text-sky-500" />
        Open Cases by Agent
      </h3>
      <div className="flex flex-col gap-2">
        {agents.map(([agent, count]) => (
          <div key={agent} className="flex items-center gap-3">
            <span className="text-sm text-foreground w-28 truncate shrink-0">{agent}</span>
            <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-500 transition-all"
                style={{ width: `${Math.round((count / max) * 100)}%` }}
              />
            </div>
            <span className="text-xs font-bold text-foreground w-4 text-right shrink-0">{count}</span>
          </div>
        ))}
        {agents.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-2">No open cases</p>
        )}
      </div>
    </div>
  );
}

function MttrChart({ data }: { data: MttrCategory[] }) {
  const chartData = data.slice(0, 8).map(d => ({
    name: d.category.length > 12 ? d.category.slice(0, 10) + "…" : d.category,
    fullName: d.category,
    avgDays: d.avgMinutes / (24 * 60),
    caseCount: d.caseCount,
  }));

  return (
    <div className="bg-card border border-border rounded-xl p-5 shadow-sm flex flex-col gap-3">
      <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
        <Clock className="w-4 h-4 text-violet-500" />
        Avg Resolution Time by Category
      </h3>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis
              dataKey="name"
              tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={v => formatDays(v as number)}
              tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
              axisLine={false}
              tickLine={false}
              width={44}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0]?.payload as typeof chartData[number];
                return (
                  <div className="bg-popover border border-border rounded-lg px-3 py-2 shadow-lg text-xs">
                    <div className="font-semibold text-foreground mb-0.5">{d.fullName}</div>
                    <div className="text-muted-foreground">Avg: <span className="font-bold text-foreground">{formatDays(d.avgDays)}</span></div>
                    <div className="text-muted-foreground">{d.caseCount} resolved cases</div>
                  </div>
                );
              }}
            />
            <Bar dataKey="avgDays" radius={[3, 3, 0, 0]}>
              {chartData.map((_, i) => (
                <Cell key={i} fill={MTTR_BAR_COLOUR} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function WeeklyCaseVolumeChart({ data }: { data: WeeklyCaseVolume[] }) {
  const chartData = data.map(point => ({
    ...point,
    week: new Date(point.weekStart).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }),
  }));

  return (
    <div className="bg-card border border-border rounded-xl p-5 shadow-sm flex flex-col gap-3">
      <div>
        <h3 className="font-semibold text-sm text-foreground">Weekly Case Flow and Open Backlog</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Opened and closed each week; line shows cases still open at week end
        </p>
      </div>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis
              dataKey="week"
              tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              yAxisId="weekly"
              allowDecimals={false}
              domain={[0, "auto"]}
              tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
              axisLine={false}
              tickLine={false}
              width={36}
              label={{ value: "Cases per week", angle: -90, position: "insideLeft", fontSize: 10 }}
            />
            <YAxis
              yAxisId="backlog"
              orientation="right"
              allowDecimals={false}
              domain={[0, "auto"]}
              tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
              axisLine={false}
              tickLine={false}
              width={36}
              label={{ value: "Open backlog", angle: 90, position: "insideRight", fontSize: 10 }}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const point = payload[0]?.payload as typeof chartData[number];
                return (
                  <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
                    <div className="mb-1 font-semibold text-foreground">Week of {point.week}</div>
                    <div className="text-sky-600">Opened: <strong>{point.opened}</strong></div>
                    <div className="text-emerald-600">Closed: <strong>{point.closed}</strong></div>
                    <div className="text-violet-600">Open backlog: <strong>{point.openBacklog}</strong></div>
                  </div>
                );
              }}
            />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar yAxisId="weekly" dataKey="opened" name="Opened" fill="#38bdf8" radius={[3, 3, 0, 0]} />
            <Bar yAxisId="weekly" dataKey="closed" name="Closed" fill="#34d399" radius={[3, 3, 0, 0]} />
            <Line
              yAxisId="backlog"
              type="monotone"
              dataKey="openBacklog"
              name="Open backlog"
              stroke="#7c3aed"
              strokeWidth={2.5}
              dot={{ r: 2.5 }}
              activeDot={{ r: 4 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Loading / Error skeletons
// ---------------------------------------------------------------------------

function Skeleton({ className }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-muted ${className ?? ""}`} />;
}

function DashboardSkeleton() {
  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-24" />)}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-48" />)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Dashboard component
// ---------------------------------------------------------------------------

export function Dashboard({ embedded = false }: { embedded?: boolean }) {
  const { data, isLoading, isError, error, isFetching } = useGetQueueStats({
    query: {
      queryKey: getGetQueueStatsQueryKey(),
      refetchInterval: 60_000,
      staleTime: 30_000,
    },
  });

  const totalOpen = useMemo(() => {
    if (!data) return 0;
    return Object.entries(data.byStatus)
      .filter(([status]) => status !== "Closed")
      .reduce((sum, [, count]) => sum + count, 0);
  }, [data]);

  const totalAgents = useMemo(() => {
    if (!data) return 0;
    return Object.keys(data.byAssignee).filter(a => a !== "Unassigned").length;
  }, [data]);

  return (
    <div className={`${embedded ? "h-full" : "h-screen"} w-full flex flex-col overflow-hidden bg-background text-foreground`}>
      {/* Header bar */}
      {!embedded && <div className="h-[56px] bg-[#1E2761] flex items-center gap-3 px-5 text-white shrink-0 shadow-sm z-10">
        <Link href="/" className="flex items-center gap-1.5 text-white/70 hover:text-white transition-colors text-sm">
          <ArrowLeft className="w-4 h-4" />
          <span>Agent Cockpit</span>
        </Link>
        <span className="text-white/30">|</span>
        <Activity className="w-4 h-4 text-white/80" />
        <span className="font-semibold">Queue Health Metrics Dashboard</span>

        <div className="ml-auto flex items-center gap-2 text-xs text-white/60">
          {isFetching && <RefreshCw className="w-3 h-3 animate-spin" />}
          {data && (
            <span>Updated {relativeTime(data.lastUpdated)}</span>
          )}
        </div>
      </div>}

      {/* Content */}
      {isLoading ? (
        <DashboardSkeleton />
      ) : isError ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center space-y-2">
            <AlertTriangle className="w-10 h-10 text-destructive mx-auto" />
            <p className="font-semibold text-foreground">Failed to load stats</p>
            <p className="text-sm text-muted-foreground">
              {error instanceof Error ? error.message : "Unknown error"}
            </p>
          </div>
        </div>
      ) : data ? (
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Top KPI strip — five cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
            <KpiCard
              icon={<Activity className="w-4 h-4" />}
              label="Open Cases"
              value={totalOpen}
              subLabel={`${Object.values(data.byStatus).reduce((a, b) => a + b, 0)} total`}
              accent="text-sky-500"
            />
            <KpiCard
              icon={<AlertTriangle className="w-4 h-4" />}
              label="Target Risk"
              value={data.slaBreaches.length}
              subLabel="breaching within 1 hour"
              accent={data.slaBreaches.length > 0 ? "text-amber-500" : "text-emerald-500"}
            />
            <KpiCard
              icon={<Users className="w-4 h-4" />}
              label="Active Agents"
              value={totalAgents}
              subLabel="with open cases"
              accent="text-violet-500"
            />
            <KpiCard
              icon={<Clock className="w-4 h-4" />}
              label="Avg Resolution"
              value={formatMinutes(data.overallAvgMttrMinutes)}
              subLabel="mean time to resolve"
              accent="text-indigo-500"
            />
            <KpiCard
              icon={<BookOpen className="w-4 h-4" />}
              label="KB Articles"
              value={data.kbArticlesThisWeek}
              subLabel="saved this week"
              accent="text-emerald-500"
            />
          </div>

          <WeeklyCaseVolumeChart data={data.weeklyCaseVolume} />

          {/* Main grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <StatusBreakdown byStatus={data.byStatus} />
            <AgentWorkload byAssignee={data.byAssignee} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SlaBreachTable breaches={data.slaBreaches} />
            <MttrChart data={data.mttrByCategory} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default Dashboard;
