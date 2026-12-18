import { useState, useMemo, useEffect, useCallback, useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Search, Phone, Plus, ChevronLeft, ChevronRight, Inbox, CheckCircle2, Trash2, Loader2, RefreshCw, Maximize2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Case, Status } from "../lib/types";
import { isCaseInMyCases } from "../lib/caseQueue";
import { CaseQueueCard } from "./CaseQueueCard";
import { EmailHtmlContent } from "./EmailHtmlContent";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip";

const STORAGE_KEY = "techdesk-queue-order-v1";
const COLLAPSED_STORAGE_KEY = "techdesk-case-queue-collapsed-v1";
const WIDTH_STORAGE_KEY = "techdesk-case-queue-width-v1";
const DEFAULT_QUEUE_WIDTH = 320;
const MIN_QUEUE_WIDTH = 220;
const MAX_QUEUE_WIDTH = 480;
type FilterTab = "all" | "mine" | "unassigned" | "sla" | "closed" | "inbox";

/* ── Triage types and API helpers ───────────────────────────── */

interface TriageItem {
  id: number;
  graphMessageId: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  receivedAt: string;
  bodyPreview: string;
  status: "pending" | "accepted" | "rejected";
  caseId: string | null;
  createdAt: string;
}

async function fetchTriageItems(): Promise<TriageItem[]> {
  const res = await fetch("/api/email-triage");
  if (!res.ok) throw new Error("Failed to load triage queue");
  return res.json() as Promise<TriageItem[]>;
}

async function apiCreateCase(
  id: number,
): Promise<{ ok: boolean; caseId: string; matchedAccount: string | null }> {
  const res = await fetch(`/api/email-triage/${id}/create`, { method: "POST" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Case creation failed");
  }
  return res.json() as Promise<{ ok: boolean; caseId: string; matchedAccount: string | null }>;
}

async function apiRejectItem(id: number): Promise<void> {
  const res = await fetch(`/api/email-triage/${id}/reject`, { method: "POST" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Delete failed");
  }
}

function formatReceivedAt(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60_000);
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}h ago`;
    return d.toLocaleDateString("en-GB", {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

/* ── Props ───────────────────────────────────────────────────── */

interface Props {
  cases: Case[];
  statuses?: Record<string, Status>;
  selectedCaseId: string | null;
  onSelectCase: (id: string) => void;
  /** Authenticated agent name — used to scope the "MyCases" filter. */
  agentName?: string;
  /** Called when the agent clicks "+ New Case". */
  onNewCase?: () => void;
  /** Whether the Graph email provider is connected (enables Inbox tab). */
  graphConnected?: boolean;
  /** Called after a triage email is promoted to a case (navigates to it). */
  onCaseCreated?: (caseId: string) => void;
}

/* ── Sortable wrapper ───────────────────────────────────────── */
function SortableCard({
  caseData,
  isSelected,
  onClick,
  liveStatus,
}: {
  caseData: Case;
  isSelected: boolean;
  onClick: () => void;
  liveStatus: Status;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: caseData.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <CaseQueueCard
        caseData={caseData}
        isSelected={isSelected}
        onClick={onClick}
        liveStatus={liveStatus}
        dragListeners={listeners}
        dragAttributes={attributes}
        isDragging={isDragging}
      />
    </div>
  );
}

/* ── helpers ──────────────────────────────────────────────────── */
const PRIORITY_ORDER: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

function defaultOrder(cases: Case[]): string[] {
  return [...cases]
    .sort((a, b) => (PRIORITY_ORDER[b.priority] ?? 0) - (PRIORITY_ORDER[a.priority] ?? 0))
    .map(c => c.id);
}

function loadOrder(cases: Case[]): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as string[];
      const valid = saved.filter(id => cases.some(c => c.id === id));
      const missing = cases.filter(c => !valid.includes(c.id)).map(c => c.id);
      return [...valid, ...missing];
    }
  } catch {}
  return defaultOrder(cases);
}

function saveOrder(order: string[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(order)); } catch {}
}

function clampQueueWidth(width: number): number {
  return Math.max(MIN_QUEUE_WIDTH, Math.min(MAX_QUEUE_WIDTH, Math.round(width)));
}

function loadQueueWidth(): number {
  try {
    const saved = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved)) return clampQueueWidth(saved);
  } catch {}
  return DEFAULT_QUEUE_WIDTH;
}

function normalizePhone(s: string) { return s.replace(/\D/g, ""); }

/* ── Component ───────────────────────────────────────────────── */
export function CaseQueue({
  cases,
  statuses: statusesProp,
  selectedCaseId,
  onSelectCase,
  agentName,
  onNewCase,
  graphConnected = false,
  onCaseCreated,
}: Props) {
  const statuses: Record<string, Status> = statusesProp ?? {};
  const effectiveAgent = agentName ?? "J. Martinez";
  const queryClient = useQueryClient();

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSED_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [filter, setFilter]   = useState<FilterTab>("mine");
  const [search, setSearch]   = useState("");
  const [orderedIds, setOrder] = useState<string[]>(() => loadOrder(cases));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [queueWidth, setQueueWidth] = useState(loadQueueWidth);
  const [isResizing, setIsResizing] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [fullViewItem, setFullViewItem] = useState<TriageItem | null>(null);
  const [fullViewBody, setFullViewBody] = useState<string | null>(null);
  const [fullViewLoading, setFullViewLoading] = useState(false);

  // Fetch full HTML body whenever the full-view modal opens
  useEffect(() => {
    if (!fullViewItem) { setFullViewBody(null); return; }
    let cancelled = false;
    setFullViewLoading(true);
    setFullViewBody(null);
    fetch(`/api/email-triage/${fullViewItem.id}/body`)
      .then(r => r.json())
      .then((d: { bodyHtml?: string; bodyPreview?: string }) => {
        if (!cancelled) setFullViewBody(d.bodyHtml || d.bodyPreview || "");
      })
      .catch(() => { if (!cancelled) setFullViewBody(fullViewItem.bodyPreview); })
      .finally(() => { if (!cancelled) setFullViewLoading(false); });
    return () => { cancelled = true; };
  }, [fullViewItem]);
  const resizeStartRef = useRef({ x: 0, width: DEFAULT_QUEUE_WIDTH });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
  );

  /* ── Triage inbox query ────────────────────────────────────── */
  const { data: triageItems = [], isLoading: triageLoading, isError: triageError, refetch: refetchTriage } = useQuery<TriageItem[]>({
    queryKey: ["email-triage"],
    queryFn: fetchTriageItems,
    enabled: graphConnected,
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const inboxPendingCount = triageItems.length;

  /* ── Triage actions ────────────────────────────────────────── */
  const handleCreate = useCallback(async (item: TriageItem) => {
    if (busyId !== null) return;
    setBusyId(item.id);
    try {
      const result = await apiCreateCase(item.id);
      await queryClient.invalidateQueries({ queryKey: ["email-triage"] });
      await queryClient.invalidateQueries({ queryKey: ["cases"] });
      toast.success("Case created", {
        description: `${result.caseId}${result.matchedAccount ? ` — ${result.matchedAccount}` : ""}`,
        duration: 5000,
      });
      onCaseCreated?.(result.caseId);
    } catch (err) {
      toast.error("Failed to create case", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyId(null);
    }
  }, [busyId, queryClient, onCaseCreated]);

  const handleReject = useCallback(async (item: TriageItem) => {
    if (busyId !== null) return;
    setBusyId(item.id);
    try {
      await apiRejectItem(item.id);
      await queryClient.invalidateQueries({ queryKey: ["email-triage"] });
      toast.success("Email deleted", {
        description: "Moved to Deleted Items — no case created.",
        duration: 3000,
      });
    } catch (err) {
      toast.error("Delete failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyId(null);
    }
  }, [busyId, queryClient]);

  /* ── filtered list ─────────────────────────────────────────── */
  const displayCases = useMemo(() => {
    if (filter === "inbox") return [];

    const q = normalizePhone(search.trim());
    const isPhoneQuery = /^\d{3,}$/.test(q);
    const isTextQuery  = search.trim().length >= 2 && !isPhoneQuery;

    let pool = [...cases];

    // Phone / text search overrides filter
    if (isPhoneQuery) {
      pool = pool.filter(c => normalizePhone(c.phone).includes(q));
    } else if (isTextQuery) {
      const lq = search.toLowerCase();
      pool = pool.filter(c =>
        c.id.toLowerCase().includes(lq) ||
        c.customer.toLowerCase().includes(lq) ||
        c.contact.toLowerCase().includes(lq) ||
        c.title.toLowerCase().includes(lq)
      );
    } else {
      // Closed cases are hidden from the active queue tabs but remain
      // discoverable through the search box and the dedicated Closed tab.
      switch (filter) {
        case "closed":
          pool = pool.filter(c => (statuses[c.id] ?? c.status) === "Closed");
          break;
        case "mine":
          pool = pool.filter(c => (statuses[c.id] ?? c.status) !== "Closed" && isCaseInMyCases(c, effectiveAgent));
          break;
        case "unassigned":
          pool = pool.filter(c => (statuses[c.id] ?? c.status) !== "Closed" && c.owner === "Unassigned");
          break;
        case "sla": {
          pool = pool.filter(c => {
            const st = statuses[c.id] ?? c.status;
            return st !== "Closed" && c.slaSecondsRemaining < 2 * 3600;
          });
          break;
        }
        case "all":
          pool = pool.filter(c => (statuses[c.id] ?? c.status) !== "Closed");
          break;
      }
    }

    // Separate breached (float to top, sorted by most critical)
    const breached = pool
      .filter(c => {
        const st = statuses[c.id] ?? c.status;
        return c.slaSecondsRemaining <= 0 && st !== "Closed";
      })
      .sort((a, b) => {
        const po: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
        return (po[b.priority] ?? 0) - (po[a.priority] ?? 0);
      });

    const notBreached = pool.filter(c => !(c.slaSecondsRemaining <= 0 && (statuses[c.id] ?? c.status) !== "Closed"));

    // Apply manual order to non-breached
    const ordered = [...notBreached].sort((a, b) => {
      const ai = orderedIds.indexOf(a.id);
      const bi = orderedIds.indexOf(b.id);
      if (ai === -1 && bi === -1) return 0;
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });

    return [...breached, ...ordered];
  }, [cases, filter, search, orderedIds, statuses, effectiveAgent]);

  const sortableIds = useMemo(() => displayCases.map(c => c.id), [displayCases]);

  /* ── drag handlers ─────────────────────────────────────────── */
  function handleDragStart(e: DragStartEvent) {
    setActiveId(e.active.id as string);
  }

  function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;

    setOrder(prev => {
      let workList = [...prev];
      if (!workList.includes(active.id as string)) workList.push(active.id as string);
      if (!workList.includes(over.id as string))   workList.push(over.id as string);
      const oldIdx = workList.indexOf(active.id as string);
      const newIdx = workList.indexOf(over.id as string);
      const next = arrayMove(workList, oldIdx, newIdx);
      saveOrder(next);
      return next;
    });
  }

  /* ── phone search UX ───────────────────────────────────────── */
  const isSearching = search.trim().length >= 2;
  const phoneMatch  = displayCases.length > 0 && isSearching &&
    displayCases.every(c => normalizePhone(c.phone).includes(normalizePhone(search.trim())));

  const FILTER_COUNTS = useMemo(() => ({
    mine:       cases.filter(c => (statuses[c.id] ?? c.status) !== "Closed" && isCaseInMyCases(c, effectiveAgent)).length,
    unassigned: cases.filter(c => (statuses[c.id] ?? c.status) !== "Closed" && c.owner === "Unassigned").length,
    sla:        cases.filter(c => { const s = statuses[c.id] ?? c.status; return s !== "Closed" && c.slaSecondsRemaining < 2 * 3600; }).length,
    closed:     cases.filter(c => (statuses[c.id] ?? c.status) === "Closed").length,
  }), [cases, statuses, effectiveAgent]);

  const activeCase = activeId ? cases.find(c => c.id === activeId) : null;

  function toggleCollapsed() {
    setCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem(COLLAPSED_STORAGE_KEY, String(next)); } catch {}
      return next;
    });
  }

  function handleResizeStart(event: ReactPointerEvent<HTMLDivElement>) {
    if (collapsed) return;
    event.preventDefault();
    resizeStartRef.current = { x: event.clientX, width: queueWidth };
    setIsResizing(true);
  }

  function handleResizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 16 : -16;
    setQueueWidth(current => clampQueueWidth(current + delta));
  }

  useEffect(() => {
    if (!isResizing) return;

    function handlePointerMove(event: PointerEvent) {
      setQueueWidth(clampQueueWidth(resizeStartRef.current.width + event.clientX - resizeStartRef.current.x));
    }

    function handlePointerUp() {
      setIsResizing(false);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [isResizing]);

  useEffect(() => {
    try { localStorage.setItem(WIDTH_STORAGE_KEY, String(queueWidth)); } catch {}
  }, [queueWidth]);

  /* ── Collapsed view ─────────────────────────────────────────── */
  if (collapsed) {
    return (
      <aside className="w-10 bg-[#F0F2F5] h-[calc(100vh-56px)] flex flex-col items-center border-r border-[#E5E5EA] shrink-0 transition-[width] duration-200">
        <button
          onClick={toggleCollapsed}
          aria-label="Expand Case Queue"
          title={inboxPendingCount > 0
            ? `Expand Case Queue — ${inboxPendingCount} email${inboxPendingCount === 1 ? "" : "s"} awaiting triage`
            : "Expand Case Queue"}
          data-testid="button-expand-case-queue"
          className="relative mt-3 w-9 h-9 rounded-md flex items-center justify-center text-[#1E2761] hover:bg-white hover:shadow-sm transition-colors"
        >
          <ChevronRight className="w-5 h-5" strokeWidth={2.5} />
          {/* Amber dot: pending triage emails when collapsed */}
          {graphConnected && inboxPendingCount > 0 && (
            <span
              aria-label={`${inboxPendingCount} email${inboxPendingCount === 1 ? "" : "s"} awaiting triage`}
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[9px] font-bold leading-none text-amber-950 shadow-sm"
            >
              {inboxPendingCount > 9 ? "9+" : inboxPendingCount}
            </span>
          )}
        </button>
        <span
          className="mt-4 text-[22px] font-bold uppercase tracking-widest text-[#1E2761]/70 [writing-mode:vertical-rl]"
          aria-hidden="true"
        >
          Case Queue
        </span>
      </aside>
    );
  }

  /* ── Expanded view ──────────────────────────────────────────── */
  return (
    <div
      className={`relative bg-[#F0F2F5] h-[calc(100vh-56px)] flex flex-col border-r border-[#E5E5EA] shrink-0 ${
        isResizing ? "select-none" : ""
      }`}
      style={{ width: `${queueWidth}px` }}
    >
      {/* Full email view modal for triage inbox rows */}
      <Dialog open={fullViewItem !== null} onOpenChange={open => { if (!open) setFullViewItem(null); }}>
        <DialogContent aria-describedby={undefined} className="max-w-2xl w-full max-h-[80vh] flex flex-col gap-0 p-0 overflow-hidden z-[9999]">
          <DialogHeader className="px-6 pt-5 pb-4 border-b border-[#E5E5EA] shrink-0">
            <DialogTitle className="text-base font-semibold leading-snug pr-6">
              {fullViewItem?.subject || "(no subject)"}
            </DialogTitle>
            <div className="mt-2 space-y-0.5">
              <div className="flex items-center gap-1.5 text-sm">
                <span className="text-muted-foreground w-12 shrink-0">From:</span>
                <span className="font-medium text-foreground">{fullViewItem?.fromName || fullViewItem?.fromEmail}</span>
                {fullViewItem?.fromName && (
                  <span className="text-muted-foreground">&lt;{fullViewItem.fromEmail}&gt;</span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-sm">
                <span className="text-muted-foreground w-12 shrink-0">Date:</span>
                <span className="text-foreground">
                  {fullViewItem ? formatReceivedAt(fullViewItem.receivedAt) : ""}
                </span>
              </div>
            </div>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-hidden">
            {fullViewLoading && (
              <div className="flex items-center justify-center h-40 text-sm text-muted-foreground">
                Loading…
              </div>
            )}
            {!fullViewLoading && fullViewBody && (
              <EmailHtmlContent
                html={fullViewBody}
                className="h-full overflow-y-auto p-4 text-[13px] text-[#1a1a1a]"
                testId="triage-queue-html-body"
              />
            )}
            {!fullViewLoading && !fullViewBody && (
              <p className="text-sm text-muted-foreground p-6">(no content)</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {/* Queue header row */}
      <div className="px-4 pt-3 pb-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <button
            onClick={toggleCollapsed}
            aria-label="Collapse Case Queue"
            title="Collapse Case Queue"
            data-testid="button-collapse-case-queue"
            className="w-9 h-9 rounded-md flex items-center justify-center text-[#1E2761] hover:bg-white hover:shadow-sm transition-colors"
          >
            <ChevronLeft className="w-5 h-5" strokeWidth={2.5} />
          </button>
          <span className="text-lg font-bold tracking-tight text-[#1E2761]">
            Case Queue
          </span>
        </div>
        {onNewCase && (
          <button
            onClick={onNewCase}
            data-testid="btn-new-case"
            className="flex items-center gap-1 text-xs font-medium text-primary hover:text-white hover:bg-primary bg-primary/10 px-2.5 py-1 rounded-md transition-all"
          >
            <Plus className="w-3 h-3" />
            New Case (Manual)
          </button>
        )}
      </div>

      {/* Search + filter tabs (hidden when viewing inbox) */}
      <div className="px-4 pt-2 pb-3 border-b border-[#E5E5EA] shrink-0 space-y-3">
        {filter !== "inbox" && (
          <div className="relative">
            {/^\d/.test(search) ? (
              <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-primary" />
            ) : (
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            )}
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 h-9 text-sm bg-white border border-[#E5E5EA] rounded-md focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
              placeholder="Search by phone or case…"
              data-testid="input-search-cases"
            />
            {search && (
              <button
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs"
              >✕</button>
            )}
          </div>
        )}

        {/* Phone match hint */}
        {phoneMatch && filter !== "inbox" && (
          <div className="text-[11px] text-primary flex items-center gap-1.5 px-1">
            <Phone className="w-3 h-3" />
            {displayCases.length} active case{displayCases.length !== 1 ? "s" : ""} matched
          </div>
        )}

        {/* Filter tabs */}
        {!isSearching && (
          <div className="flex w-full items-end gap-1 border-b border-[#B8C7E6]">
            {([
              "mine",
              ...(graphConnected ? ["inbox" as FilterTab] : []),
              "sla",
              "unassigned",
              "all",
              "closed",
            ] as FilterTab[]).map(tab => {
              const isActive = filter === tab;
              const label = tab === "mine"
                ? `MyCases${FILTER_COUNTS.mine ? ` (${FILTER_COUNTS.mine})` : ""}`
                : tab === "inbox"
                  ? "Inbox"
                  : tab === "sla"
                    ? `Target Risk${FILTER_COUNTS.sla ? ` (${FILTER_COUNTS.sla})` : ""}`
                    : tab === "unassigned"
                      ? `Unassigned${FILTER_COUNTS.unassigned ? ` (${FILTER_COUNTS.unassigned})` : ""}`
                      : tab === "closed"
                        ? `Closed${FILTER_COUNTS.closed ? ` (${FILTER_COUNTS.closed})` : ""}`
                        : "All";

              return (
                <button
                  key={tab}
                  onClick={() => setFilter(tab)}
                  data-testid={`filter-${tab}`}
                  title={label}
                  aria-pressed={isActive}
                  className={`relative flex min-w-0 flex-1 items-center justify-center gap-0.5 rounded-t-md border border-b-0 px-1 py-1.5 text-[11px] font-semibold leading-tight transition-colors ${
                    isActive
                      ? "z-10 -mb-px border-[#B8C7E6] bg-white text-primary shadow-[0_-2px_5px_rgba(30,39,97,0.08)]"
                      : "border-transparent bg-[#E7E9EF] text-muted-foreground hover:border-[#D0D5E2] hover:bg-white/70 hover:text-foreground"
                  }`}
                >
                  {tab === "inbox" && <Inbox className="h-3 w-3 shrink-0" />}
                  <span className="truncate">{label}</span>
                  {tab === "inbox" && inboxPendingCount > 0 && (
                    <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-amber-400 px-1 text-[9px] font-bold leading-none text-amber-950">
                      {inboxPendingCount > 99 ? "99+" : inboxPendingCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main content area */}
      <div className="flex-1 overflow-y-auto">
        {filter === "inbox" ? (
          /* ── Inbox / triage view ──────────────────────────── */
          triageLoading ? (
            <div className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-2">
              <Loader2 className="w-5 h-5 animate-spin opacity-40" />
              <span>Loading inbox…</span>
            </div>
          ) : triageError ? (
            <div className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-2 px-4 text-center">
              <span className="text-destructive font-medium">Could not load inbox</span>
              <button
                onClick={() => void refetchTriage()}
                className="flex items-center gap-1 text-xs text-primary hover:underline"
              >
                <RefreshCw className="w-3 h-3" /> Retry
              </button>
            </div>
          ) : triageItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-1 px-4 text-center">
              <Inbox className="w-6 h-6 opacity-30 mb-1" />
              <span className="font-medium">Inbox is empty</span>
              <span className="text-xs">New emails appear here as they arrive</span>
            </div>
          ) : (
            <TooltipProvider delayDuration={500}>
              {triageItems.map(item => {
                const isBusy = busyId === item.id;
                return (
                  <div
                    key={item.id}
                    data-testid={`triage-item-${item.id}`}
                    className="px-3 py-2.5 border-b border-[#E5E5EA] hover:bg-white/70 transition-colors"
                  >
                    {/* From + time */}
                    <div className="flex items-start justify-between gap-2 mb-0.5">
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-foreground truncate leading-snug">
                          {item.fromName || item.fromEmail}
                        </p>
                        {item.fromName && (
                          <p className="text-[11px] text-muted-foreground truncate leading-snug">
                            {item.fromEmail}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0 mt-0.5">
                        <button
                          onClick={e => { e.stopPropagation(); setFullViewItem(item); }}
                          className="text-[#6B7280] hover:text-primary hover:bg-[#E8EEFF] rounded p-0.5 transition-colors"
                          title="Read full email"
                          data-testid={`btn-triage-full-email-${item.id}`}
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                          {formatReceivedAt(item.receivedAt)}
                        </span>
                      </div>
                    </div>

                    {/* Subject */}
                    <p className="text-[12px] font-medium text-foreground/90 truncate mb-1">
                      {item.subject}
                    </p>

                    {/* Body preview — hover reveals the full text */}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <p className="text-[11px] text-muted-foreground line-clamp-2 cursor-help mb-2 leading-snug">
                          {item.bodyPreview}
                        </p>
                      </TooltipTrigger>
                      <TooltipContent
                        side="right"
                        sideOffset={8}
                        className="max-w-xs text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                      >
                        {item.bodyPreview}
                      </TooltipContent>
                    </Tooltip>

                    {/* Actions */}
                    <div className="flex items-center gap-2">
                      <button
                        disabled={busyId !== null}
                        onClick={() => void handleCreate(item)}
                        data-testid={`btn-triage-create-${item.id}`}
                        className="flex items-center gap-1 text-[11px] font-medium bg-primary/10 hover:bg-primary text-primary hover:text-white px-2 py-1 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {isBusy
                          ? <Loader2 className="w-3 h-3 animate-spin" />
                          : <CheckCircle2 className="w-3 h-3" />}
                        Create Case
                      </button>
                      <button
                        disabled={busyId !== null}
                        onClick={() => void handleReject(item)}
                        data-testid={`btn-triage-delete-${item.id}`}
                        className="flex items-center gap-1 text-[11px] font-medium bg-red-50 hover:bg-red-500 text-red-600 hover:text-white px-2 py-1 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {isBusy
                          ? <Loader2 className="w-3 h-3 animate-spin" />
                          : <Trash2 className="w-3 h-3" />}
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </TooltipProvider>
          )
        ) : (
          /* ── Case list view ─────────────────────────────────── */
          displayCases.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-1 px-4 text-center">
              <Search className="w-6 h-6 opacity-30 mb-1" />
              <span className="font-medium">No cases found</span>
              {isSearching && <span className="text-xs">Try a different number or search term</span>}
            </div>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
                {displayCases.map((c) => (
                  <SortableCard
                    key={c.id}
                    caseData={c}
                    isSelected={c.id === selectedCaseId}
                    onClick={() => onSelectCase(c.id)}
                    liveStatus={statuses[c.id] ?? c.status}
                  />
                ))}
              </SortableContext>

              {/* Drag overlay: ghost card while dragging */}
              <DragOverlay>
                {activeCase && (
                  <div className="shadow-2xl rounded opacity-90 bg-white border border-primary/30">
                    <CaseQueueCard
                      caseData={activeCase}
                      isSelected={false}
                      onClick={() => {}}
                      liveStatus={statuses[activeCase.id] ?? activeCase.status}
                    />
                  </div>
                )}
              </DragOverlay>
            </DndContext>
          )
        )}
      </div>

      {/* Footer */}
      <div className="px-4 py-2 border-t border-[#E5E5EA] flex items-center justify-between shrink-0">
        {filter === "inbox" ? (
          <>
            <span className="text-xs text-muted-foreground">
              {inboxPendingCount} email{inboxPendingCount !== 1 ? "s" : ""} pending triage
            </span>
            <button
              onClick={() => void refetchTriage()}
              title="Refresh inbox"
              className="text-[11px] text-muted-foreground hover:text-primary transition-colors flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              Refresh
            </button>
          </>
        ) : (
          <>
            <span className="text-xs text-muted-foreground">
              {displayCases.length} case{displayCases.length !== 1 ? "s" : ""}
               {filter !== "all" && !isSearching
                 ? ` · ${filter === "mine" ? "MyCases" : filter === "unassigned" ? "Unassigned" : filter === "closed" ? "Closed" : "Target Risk"}`
                 : ""}
            </span>
            <button
              onClick={() => {
                const fresh = defaultOrder(cases);
                setOrder(fresh);
                saveOrder(fresh);
              }}
              data-testid="btn-reset-order"
              title="Restore the default case order"
              className="text-[11px] text-muted-foreground hover:text-primary transition-colors"
            >
              Reset order
            </button>
          </>
        )}
      </div>

      {/* Drag the right edge to resize the queue. */}
      <div
        role="separator"
        aria-label="Resize Case Queue"
        aria-orientation="vertical"
        aria-valuemin={MIN_QUEUE_WIDTH}
        aria-valuemax={MAX_QUEUE_WIDTH}
        aria-valuenow={queueWidth}
        tabIndex={0}
        onPointerDown={handleResizeStart}
        onKeyDown={handleResizeKeyDown}
        title="Drag to resize Case Queue"
        data-testid="case-queue-resize-handle"
        className={`absolute top-0 -right-1 z-20 h-full w-2 cursor-col-resize touch-none ${
          isResizing ? "bg-primary/30" : "hover:bg-primary/20"
        }`}
      />
    </div>
  );
}
