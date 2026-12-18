import { caseStageLabel } from "../lib/caseStageLabel";

/**
 * HomeCaseTable.tsx
 *
 * Spreadsheet-style case grid for the home screen.
 * Columns: Case # · Customer · Contact · Stage · Priority · Category ·
 *          Assigned To · Next Action By · Next Action Due · Target
 *
 * Each column header contains a filter input (text or select).
 * Rows are flat and clickable — no drag handles.
 */

import { useState, useMemo, useEffect } from "react";
import { ChevronUp, ChevronDown, ChevronsUpDown } from "lucide-react";
import { Case, Status } from "../lib/types";
import { formatPersonDisplayName } from "../lib/agentIdentity";
import { formatSLA, getSLARiskColor, getPriorityColor, getStatusColor } from "./CaseQueueCard";

/* ── Types ─────────────────────────────────────────────────────────── */

type SortDir = "asc" | "desc" | "none";
type ColKey =
  | "id" | "priority" | "customer" | "contact" | "category"
  | "status" | "nextActionBy" | "nextActionPerson" | "owner" | "sla";
type SortRule = { key: ColKey; dir: Exclude<SortDir, "none"> };

interface Filters {
  id: string;
  priority: string;
  customer: string;
  contact: string;
  status: string;
  category: string;
  nextActionBy: string;
  nextActionPerson: string;
  owner: string;
}

const EMPTY_FILTERS: Filters = {
  id: "", priority: "", customer: "", contact: "",
  status: "", category: "", nextActionBy: "", nextActionPerson: "", owner: "",
};

const PRIORITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
const STATUSES: Status[] = [
  "New/Unassigned", "In Progress",
  "Solution Identified", "Pending Resolution", "Closed",
];

// Higher rank means higher priority, so descending produces CRITICAL → LOW.
const PRIORITY_SORT_ORDER: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

const DEFAULT_CASE_SORT: SortRule[] = [
  { key: "priority", dir: "desc" },
  { key: "nextActionBy", dir: "asc" },
];

function formatNextActionBy(value: string): string {
  const parsed = new Date(value);
  if (!value || !Number.isFinite(parsed.getTime())) return value;
  return parsed.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function compareNextActionBy(a: string, b: string): number {
  const aTime = Date.parse(a);
  const bTime = Date.parse(b);
  const aValid = Number.isFinite(aTime);
  const bValid = Number.isFinite(bTime);
  if (!aValid && !bValid) return a.localeCompare(b);
  if (!aValid) return 1;
  if (!bValid) return -1;
  return aTime - bTime;
}

/* ── Live countdown cell ────────────────────────────────────────────── */

function TargetCell({ seconds, closed }: { seconds: number; closed: boolean }) {
  const [sla, setSla] = useState(seconds);
  useEffect(() => {
    if (closed) return;
    const id = setInterval(() => setSla(s => s - 1), 1000);
    return () => clearInterval(id);
  }, [closed]);
  return (
    <span className={`text-sm font-medium tabular-nums ${getSLARiskColor(sla)}`}>
      {formatSLA(sla)}
    </span>
  );
}

/* ── Sort indicator ─────────────────────────────────────────────────── */

function SortIcon({ dir }: { dir: SortDir }) {
  if (dir === "asc")  return <ChevronUp   className="w-4 h-4 text-[#1E2761]" />;
  if (dir === "desc") return <ChevronDown  className="w-4 h-4 text-[#1E2761]" />;
  return <ChevronsUpDown className="w-4 h-4 text-muted-foreground/40" />;
}

/* ── Text filter cell ───────────────────────────────────────────────── */

function TextFilter({
  col, value, onChange, placeholder,
}: {
  col: string; value: string; onChange: (v: string) => void; placeholder?: string;
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={e => onChange(e.target.value)}
      onClick={e => e.stopPropagation()}
      placeholder={placeholder ?? "Filter…"}
      data-testid={`home-filter-${col}`}
      className="w-full text-xs border border-[#E5E5EA] rounded px-2 py-1 bg-white focus:outline-none focus:border-[#1E2761] placeholder:text-muted-foreground/50"
    />
  );
}

/* ── Select filter cell ─────────────────────────────────────────────── */

function SelectFilter({
  col, value, onChange, options, placeholder, formatLabel = (value: string) => value,
}: {
  col: string; value: string; onChange: (v: string) => void;
  options: readonly string[]; placeholder?: string;
  formatLabel?: (value: string) => string;
}) {
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value)}
      onClick={e => e.stopPropagation()}
      data-testid={`home-filter-${col}`}
      className="w-full text-xs border border-[#E5E5EA] rounded px-1.5 py-1 bg-white focus:outline-none focus:border-[#1E2761] text-foreground"
    >
      <option value="">{placeholder ?? "All"}</option>
      {options.map(o => <option key={o} value={o}>{formatLabel(o)}</option>)}
    </select>
  );
}

/* ── Column header ──────────────────────────────────────────────────── */

function ColHeader({
  label, col, sort, onSort, children,
}: {
  label: string; col: ColKey;
  sort: SortRule[];
  onSort: (col: ColKey) => void;
  children?: React.ReactNode;
}) {
  const dir: SortDir = sort.find(rule => rule.key === col)?.dir ?? "none";
  return (
    <th className="text-left align-top px-3 pt-3 pb-2 bg-[#F7F8FB] border-b border-[#D6DCE8] select-none min-w-[90px]">
      <button
        type="button"
        onClick={() => onSort(col)}
        className="flex items-center gap-1 text-sm font-semibold text-foreground/70 hover:text-foreground mb-1.5 whitespace-nowrap"
      >
        {label}
        <SortIcon dir={dir} />
      </button>
      {children}
    </th>
  );
}

/* ── Main component ─────────────────────────────────────────────────── */

export function HomeCaseTable({
  cases,
  liveStatus,
  onSelectCase,
  selectedCaseId,
  testId,
  emptyMessage,
  resetSignal,
  compact = false,
}: {
  cases: Case[];
  liveStatus: (c: Case) => Status;
  onSelectCase: (id: string) => void;
  selectedCaseId?: string | null;
  testId?: string;
  emptyMessage?: string;
  resetSignal?: number;
  /** Render the narrow, filter-free case list used by the My Cases pane. */
  compact?: boolean;
}) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<SortRule[]>(DEFAULT_CASE_SORT);

  /* Reset filters when the case set changes (section switch) */
  useEffect(() => {
    setFilters(EMPTY_FILTERS);
    setSort(DEFAULT_CASE_SORT);
  }, [cases]);
  useEffect(() => {
    setFilters(EMPTY_FILTERS);
    setSort(DEFAULT_CASE_SORT);
  }, [resetSignal]);

  const setFilter = (key: keyof Filters) => (value: string) =>
    setFilters(prev => ({ ...prev, [key]: value }));

  const handleSort = (col: ColKey) => {
    setSort(prev => {
      const primary = prev[0];
      const nextDir = primary?.key === col
        ? primary.dir === "asc" ? "desc" : primary.dir === "desc" ? "none" : "asc"
        : "asc";
      return nextDir === "none" ? [] : [{ key: col, dir: nextDir }];
    });
  };

  const filtered = useMemo(() => {
    const f = filters;
    return cases.filter(c => {
      const status = liveStatus(c);
      if (f.id         && !c.id.toLowerCase().includes(f.id.toLowerCase())) return false;
      if (f.priority   && c.priority !== f.priority) return false;
      if (f.customer   && !c.customer.toLowerCase().includes(f.customer.toLowerCase())) return false;
      if (f.contact    && !c.contact.toLowerCase().includes(f.contact.toLowerCase())) return false;
      if (f.status     && status !== f.status) return false;
      if (f.category   && !c.category.toLowerCase().includes(f.category.toLowerCase())) return false;
      if (f.nextActionBy && !c.nextActionBy.toLowerCase().includes(f.nextActionBy.toLowerCase())) return false;
      if (f.nextActionPerson && !c.assignedTo.toLowerCase().includes(f.nextActionPerson.toLowerCase())) return false;
      if (f.owner      && !c.owner.toLowerCase().includes(f.owner.toLowerCase())) return false;
      return true;
    });
  }, [cases, filters, liveStatus]);

  const sorted = useMemo(() => {
    if (sort.length === 0) return filtered;
    return [...filtered].sort((a, b) => {
      const aStatus = liveStatus(a);
      const bStatus = liveStatus(b);
      for (const rule of sort) {
        let cmp = 0;
        switch (rule.key) {
          case "id":          cmp = a.id.localeCompare(b.id); break;
          case "priority":    cmp = (PRIORITY_SORT_ORDER[a.priority] ?? 9) - (PRIORITY_SORT_ORDER[b.priority] ?? 9); break;
          case "customer":    cmp = a.customer.localeCompare(b.customer); break;
          case "contact":     cmp = a.contact.localeCompare(b.contact); break;
          case "status":      cmp = aStatus.localeCompare(bStatus); break;
          case "category":    cmp = a.category.localeCompare(b.category); break;
          case "nextActionBy":cmp = compareNextActionBy(a.nextActionBy, b.nextActionBy); break;
          case "nextActionPerson": cmp = a.assignedTo.localeCompare(b.assignedTo); break;
          case "owner":       cmp = a.owner.localeCompare(b.owner); break;
          case "sla":         cmp = a.slaSecondsRemaining - b.slaSecondsRemaining; break;
        }
        if (cmp !== 0) return rule.dir === "asc" ? cmp : -cmp;
      }
      return 0;
    });
  }, [filtered, sort, liveStatus]);

  const anyFilter = Object.values(filters).some(v => v !== "");

  return (
    <div className={`${compact ? "overflow-y-auto overflow-x-hidden" : "overflow-x-auto max-h-[620px] overflow-y-auto"}`} data-testid={testId}>
      {cases.length === 0 ? (
        <p className="text-sm text-[#77839A] text-center py-12">{emptyMessage}</p>
      ) : compact ? (
        <div className="divide-y divide-[#E9EDF3]" role="list">
          {sorted.length === 0 ? (
            <p className="text-center py-10 text-sm text-[#77839A]">
              {anyFilter ? "No cases match the current filters." : emptyMessage}
            </p>
          ) : (
            sorted.map(c => (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelectCase(c.id)}
                data-testid={`home-row-${c.id}`}
                role="listitem"
                className={`block w-full text-left pr-4 pl-[13px] py-3 transition-colors border-l-[3px] ${
                  selectedCaseId === c.id
                    ? "border-l-[#3478F6] bg-[#EDF3FF] pl-[13px]"
                    : "border-l-transparent bg-white hover:bg-[#F7F9FC]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="text-[11px] font-extrabold tracking-wide text-[#1E2761] break-words">
                    {c.id}
                  </span>
                  <span className="text-[11px] font-bold text-[#33415C] text-right break-words">
                    {c.customer}
                  </span>
                </div>
                <p className="mt-2 truncate text-xs font-semibold text-[#26334C]" title={c.title}>
                  {c.title}
                </p>
                <div className="grid grid-cols-2 gap-x-3 mt-3">
                  <div className="space-y-2 min-w-0">
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8B96A8]">Assigned To</p>
                      <p className="mt-0.5 text-xs font-semibold text-[#26334C] break-words">
                        {c.owner ? formatPersonDisplayName(c.owner) : "Unassigned"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8B96A8]">Next Action By</p>
                      <p className="mt-0.5 text-xs font-semibold text-[#26334C] break-words">
                        {c.assignedTo ? formatPersonDisplayName(c.assignedTo) : "Unassigned"}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-2 min-w-0 border-l border-[#DFE6F1] pl-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8B96A8]">Priority</p>
                      <span className={`inline-flex mt-0.5 max-w-full text-[11px] font-semibold px-2 py-0.5 rounded-full ${getPriorityColor(c.priority)}`}>
                        {c.priority}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8B96A8]">Current Stage</p>
                      <span className={`inline-flex mt-0.5 max-w-full text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-normal ${getStatusColor(liveStatus(c))}`}>
                        {liveStatus(c)}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-3 mt-3 pt-2 border-t border-[#DFE6F1]">
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8B96A8]">
                      Next Action Due
                    </p>
                    <p className="mt-0.5 text-xs font-bold text-[#1E2761] break-words">
                      {c.nextActionBy
                        ? formatNextActionBy(c.nextActionBy)
                        : <span className="text-muted-foreground/40 italic">—</span>}
                    </p>
                  </div>
                  <div className="min-w-0 border-l border-[#DFE6F1] pl-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8B96A8]">
                      Target
                    </p>
                    <p className="mt-0.5">
                      <TargetCell
                        seconds={c.slaSecondsRemaining}
                        closed={liveStatus(c) === "Closed"}
                      />
                    </p>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      ) : (
        <table className="w-full border-collapse text-sm" style={{ minWidth: 1240 }}>
          <thead className="sticky top-0 z-10">
            <tr>
              <ColHeader label="Case #" col="id" sort={sort} onSort={handleSort}>
                <TextFilter col="id" value={filters.id} onChange={setFilter("id")} placeholder="CASE-…" />
              </ColHeader>
              <ColHeader label="Customer" col="customer" sort={sort} onSort={handleSort}>
                <TextFilter col="customer" value={filters.customer} onChange={setFilter("customer")} />
              </ColHeader>
              <ColHeader label="Contact" col="contact" sort={sort} onSort={handleSort}>
                <TextFilter col="contact" value={filters.contact} onChange={setFilter("contact")} />
              </ColHeader>
              <ColHeader label="Stage" col="status" sort={sort} onSort={handleSort}>
                <SelectFilter col="status" value={filters.status} onChange={setFilter("status")} options={STATUSES} formatLabel={caseStageLabel} />
              </ColHeader>
              <ColHeader label="Priority" col="priority" sort={sort} onSort={handleSort}>
                <SelectFilter col="priority" value={filters.priority} onChange={setFilter("priority")} options={PRIORITIES} />
              </ColHeader>
              <ColHeader label="Category" col="category" sort={sort} onSort={handleSort}>
                <TextFilter col="category" value={filters.category} onChange={setFilter("category")} />
              </ColHeader>
              <ColHeader label="Assigned To" col="owner" sort={sort} onSort={handleSort}>
                <TextFilter col="owner" value={filters.owner} onChange={setFilter("owner")} />
              </ColHeader>
              <ColHeader label="Next Action By" col="nextActionPerson" sort={sort} onSort={handleSort}>
                <TextFilter col="nextActionPerson" value={filters.nextActionPerson} onChange={setFilter("nextActionPerson")} />
              </ColHeader>
              <ColHeader label="Next Action Due" col="nextActionBy" sort={sort} onSort={handleSort}>
                <TextFilter col="nextActionBy" value={filters.nextActionBy} onChange={setFilter("nextActionBy")} />
              </ColHeader>
              <ColHeader label="Target" col="sla" sort={sort} onSort={handleSort}>
                {/* No text filter for countdown — sorting only */}
                <span className="text-[10px] text-muted-foreground/50 italic">click ↑↓ to sort</span>
              </ColHeader>
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={10} className="text-center py-10 text-base text-muted-foreground">
                  {anyFilter ? "No cases match the current filters." : emptyMessage}
                </td>
              </tr>
            ) : (
              sorted.map(c => {
                const status = liveStatus(c);
                const closed = status === "Closed";
                return (
                  <tr
                    key={c.id}
                    onClick={() => onSelectCase(c.id)}
                    data-testid={`home-row-${c.id}`}
                    className={`cursor-pointer border-b border-[#EFEFEF] transition-colors group ${
                      selectedCaseId === c.id ? "bg-[#E8EEFF]" : "hover:bg-[#F2F5FF]"
                    }`}
                  >
                    {/* Case ID */}
                    <td className="px-3 py-3 font-bold text-[#1E2761] whitespace-nowrap">
                      {c.id}
                    </td>
                    {/* Customer */}
                    <td className="px-3 py-3 text-foreground truncate max-w-[180px]" title={c.customer}>
                      {c.customer}
                    </td>
                    {/* Contact */}
                    <td className="px-3 py-3 text-muted-foreground truncate max-w-[160px]" title={c.contact}>
                      {c.contact || "—"}
                    </td>
                    {/* Stage */}
                    <td className="px-3 py-3">
                      <span className={`text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap ${getStatusColor(status)}`}>
                        {caseStageLabel(status)}
                      </span>
                    </td>
                    {/* Priority */}
                    <td className="px-3 py-3">
                      <span className={`text-xs font-semibold px-2 py-1 rounded-full ${getPriorityColor(c.priority)}`}>
                        {c.priority}
                      </span>
                    </td>
                    {/* Category */}
                    <td className="px-3 py-3 text-muted-foreground truncate max-w-[160px]" title={c.category}>
                      {c.category || "—"}
                    </td>
                    {/* Assigned To */}
                    <td className="px-3 py-3 text-muted-foreground truncate max-w-[150px]" title={formatPersonDisplayName(c.owner)}>
                      {c.owner
                        ? formatPersonDisplayName(c.owner)
                        : <span className="text-muted-foreground/40 italic">Unassigned</span>}
                    </td>
                    {/* Next Action By */}
                    <td className="px-3 py-3 text-muted-foreground truncate max-w-[150px]" title={formatPersonDisplayName(c.assignedTo)}>
                      {c.assignedTo
                        ? formatPersonDisplayName(c.assignedTo)
                        : <span className="text-muted-foreground/40 italic">Unassigned</span>}
                    </td>
                    {/* Next Action Due */}
                    <td className="px-3 py-3 text-muted-foreground truncate max-w-[190px]" title={c.nextActionBy}>
                      {c.nextActionBy
                        ? formatNextActionBy(c.nextActionBy)
                        : <span className="text-muted-foreground/40 italic">—</span>}
                    </td>
                    {/* Target countdown */}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <TargetCell seconds={c.slaSecondsRemaining} closed={closed} />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
