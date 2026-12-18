import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { Case, Status } from "../lib/types";
import { isCaseAssignedToAgent, isCaseOwnedByAgent } from "../lib/caseQueue";
import { HomeCaseTable } from "./HomeCaseTable";
import "./my-cases-list.css";

const COLLAPSED_STORAGE_KEY = "techdesk-case-queue-collapsed-v1";
const WIDTH_STORAGE_KEY = "techdesk-case-queue-width-v1";
const DEFAULT_WIDTH = 292;
const MIN_WIDTH = 280;
const MAX_WIDTH = 680;

function clampWidth(width: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)));
}

function loadWidth(): number {
  try {
    const saved = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    return Number.isFinite(saved) ? clampWidth(saved) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

export function MyCasesList({
  cases,
  statuses = {},
  selectedCaseId,
  onSelectCase,
  agentName = "J. Martinez",
  agentIdentity,
  onNewCase,
  collapseSignal = 0,
}: {
  cases: Case[];
  statuses?: Record<string, Status>;
  selectedCaseId: string | null;
  onSelectCase: (id: string) => void;
  agentName?: string;
  /** Canonical Entra email used for case ownership and assignee matching. */
  agentIdentity?: string;
  onNewCase?: () => void;
  /** Increment to collapse the pane when a case is opened from Home. */
  collapseSignal?: number;
}) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [width, setWidth] = useState(loadWidth);
  const [isResizing, setIsResizing] = useState(false);
  const [resizeStart, setResizeStart] = useState({ x: 0, width });
  const [activeQueue, setActiveQueue] = useState<"owned" | "assigned">("owned");
  const [mobileQueueOpen, setMobileQueueOpen] = useState(false);
  const queueIdentity = agentIdentity ?? agentName;

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_STORAGE_KEY, String(collapsed));
    } catch {}
  }, [collapsed]);

  useEffect(() => {
    if (collapseSignal > 0) setCollapsed(true);
  }, [collapseSignal]);

  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
    } catch {}
  }, [width]);

  useEffect(() => {
    if (!isResizing) return;

    const handlePointerMove = (event: PointerEvent) => {
      setWidth(clampWidth(resizeStart.width + event.clientX - resizeStart.x));
    };
    const handlePointerUp = () => setIsResizing(false);

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [isResizing, resizeStart]);

  const liveStatus = (caseData: Case): Status => statuses[caseData.id] ?? caseData.status;
  const ownedCases = useMemo(
    () => cases.filter(caseData => liveStatus(caseData) !== "Closed" && isCaseOwnedByAgent(caseData, queueIdentity)),
    [cases, statuses, queueIdentity],
  );
  const assignedCases = useMemo(
    () => cases.filter(caseData => liveStatus(caseData) !== "Closed" && isCaseAssignedToAgent(caseData, queueIdentity)),
    [cases, statuses, queueIdentity],
  );
  const visibleCases = activeQueue === "owned" ? ownedCases : assignedCases;

  useEffect(() => {
    if (!mobileQueueOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileQueueOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileQueueOpen]);

  return (
    <div className="my-cases-shell" data-collapsed={collapsed}>
      <button
        type="button"
        className="my-cases-mobile-opener"
        onClick={() => setMobileQueueOpen(true)}
        aria-expanded={mobileQueueOpen}
        aria-controls="my-cases-queue"
        data-testid="button-open-my-cases"
      >
        My Cases
      </button>
      {mobileQueueOpen && (
        <button
          type="button"
          className="my-cases-mobile-backdrop"
          onClick={() => setMobileQueueOpen(false)}
          aria-label="Close My Cases"
          tabIndex={-1}
        />
      )}
      <aside
        id="my-cases-queue"
        className={`my-cases-pane relative bg-white h-[calc(100vh-56px)] flex flex-col border-r border-[#DFE5EF] shrink-0 ${
          isResizing ? "select-none" : ""
        } ${mobileQueueOpen ? "my-cases-pane-mobile-open" : ""}`}
        style={{ width: collapsed ? 40 : width }}
      >
        <div className="my-cases-collapsed-rail flex-col items-center">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-label="Expand My Cases"
            title="Expand My Cases"
            data-testid="button-expand-my-cases"
            className="mt-3 w-9 h-9 rounded-md flex items-center justify-center text-[#68758A] hover:bg-[#EEF3FC] transition-colors"
          >
            <ChevronRight className="w-5 h-5" strokeWidth={2.5} />
          </button>
          <span
            className="mt-4 text-[22px] font-bold uppercase tracking-widest text-[#1E2761]/70 [writing-mode:vertical-rl]"
            aria-hidden="true"
          >
            My Cases
          </span>
        </div>
        <div className="my-cases-queue-content flex min-h-0 flex-1 flex-col">
          <div className="px-4 py-3 flex items-center justify-between shrink-0 border-b border-[#E7EBF2]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="Collapse My Cases"
                title="Collapse My Cases"
                data-testid="button-collapse-my-cases"
                className="w-8 h-8 rounded-md flex items-center justify-center text-[#68758A] hover:bg-[#EEF3FC] transition-colors"
              >
                <ChevronLeft className="w-5 h-5" strokeWidth={2.5} />
              </button>
              <span className="text-base font-bold tracking-tight text-[#1E2761]">My Cases</span>
            </div>
            <button
              type="button"
              onClick={() => setMobileQueueOpen(false)}
              aria-label="Close My Cases"
              className="my-cases-mobile-close rounded p-1 text-[#7B879B] hover:bg-[#F1F4F9]"
            >
              <X className="h-4 w-4" />
            </button>
            {onNewCase && (
              <button
                type="button"
                onClick={onNewCase}
                data-testid="btn-new-case"
                className="my-cases-new-case flex items-center gap-1 text-[11px] font-bold text-[#245BC1] bg-[#E8F0FF] hover:bg-[#DCE8FF] px-2.5 py-1.5 rounded-md transition-colors"
              >
                <Plus className="w-3 h-3" />
                New Case
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1 border-b border-[#E7EBF2] bg-[#F7F9FC] p-2 shrink-0" role="tablist" aria-label="My Cases queue">
            <button
              type="button"
              role="tab"
              aria-selected={activeQueue === "owned"}
              onClick={() => setActiveQueue("owned")}
              data-testid="my-cases-tab-owned"
              className={`rounded-md px-2 py-2 text-[11px] font-bold transition-colors ${
                activeQueue === "owned"
                  ? "bg-[#1E2761] text-white shadow-sm"
                  : "text-[#647189] hover:bg-white"
              }`}
            >
              Assigned Cases
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeQueue === "assigned"}
              onClick={() => setActiveQueue("assigned")}
              data-testid="my-cases-tab-assigned"
              className={`rounded-md px-2 py-2 text-[11px] font-bold transition-colors ${
                activeQueue === "assigned"
                  ? "bg-[#1E2761] text-white shadow-sm"
                  : "text-[#647189] hover:bg-white"
              }`}
            >
              My Next Actions
            </button>
          </div>

          <div className="flex items-center justify-between border-b border-[#E7EBF2] px-4 py-3 shrink-0">
            <span className="text-[10px] font-bold uppercase tracking-[.1em] text-[#77839A]">
              {activeQueue === "owned" ? "Assigned cases" : "Next actions"}{" "}
              <b className="text-[#1E2761]">{visibleCases.length}</b>
            </span>
          </div>

          <div className="flex-1 min-h-0 overflow-auto bg-white">
            <HomeCaseTable
              cases={visibleCases}
              liveStatus={liveStatus}
              onSelectCase={id => {
                onSelectCase(id);
                setMobileQueueOpen(false);
              }}
              selectedCaseId={selectedCaseId}
              testId={`my-cases-list-${activeQueue}`}
              emptyMessage={activeQueue === "owned" ? "No open cases assigned to you" : "No open next actions assigned to you"}
              compact
            />
          </div>
        </div>

      <div
        role="separator"
        aria-label="Resize My Cases pane"
        aria-orientation="vertical"
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={event => {
          event.preventDefault();
          setResizeStart({ x: event.clientX, width });
          setIsResizing(true);
        }}
        onKeyDown={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          setWidth(current => clampWidth(current + (event.key === "ArrowRight" ? 16 : -16)));
        }}
        title="Drag to resize My Cases"
        data-testid="my-cases-resize-handle"
        className={`absolute top-0 -right-1 z-20 h-full w-2 cursor-col-resize touch-none ${
          isResizing ? "bg-primary/30" : "hover:bg-primary/20"
        }`}
      />
      </aside>
    </div>
  );
}