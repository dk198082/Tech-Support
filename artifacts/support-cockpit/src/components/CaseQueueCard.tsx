import { useState, useEffect } from "react";
import { GripVertical } from "lucide-react";
import type { SyntheticListenerMap } from "@dnd-kit/core/dist/hooks/utilities";
import type { DraggableAttributes } from "@dnd-kit/core";
import { Case } from "../lib/types";
import { formatPersonDisplayName } from "../lib/agentIdentity";
import { caseStageLabel } from "../lib/caseStageLabel";

export function formatSLA(seconds: number): string {
  if (seconds <= 0) return "Breached";
  const d = Math.floor(seconds / (24 * 3600));
  const h = Math.floor((seconds % (24 * 3600)) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m remaining`;
}

export function getSLARiskColor(seconds: number): string {
  if (seconds <= 0) return "text-destructive font-bold";
  if (seconds < 2 * 3600) return "text-[#FF9500]";
  return "text-muted-foreground";
}

export function getPriorityColor(priority: Case["priority"]): string {
  switch (priority) {
    case "CRITICAL": return "bg-destructive text-white";
    case "HIGH":     return "bg-[#FF9500] text-white";
    case "MEDIUM":   return "bg-primary text-white";
    case "LOW":      return "bg-[#34C759] text-white";
  }
}

export function getStatusColor(status: Case["status"]): string {
  switch (status) {
    case "New/Unassigned":       return "bg-[#E5E5EA] text-[#3A3A3C]";
    case "In Progress":          return "bg-primary text-white";
    case "Solution Identified":  return "bg-[#00C7BE] text-white";
    case "Pending Resolution":   return "bg-[#5856D6] text-white";
    case "Closed":               return "bg-[#34C759] text-white";
    default:                     return "bg-[#E5E5EA] text-[#3A3A3C]";
  }
}

interface Props {
  caseData: Case;
  isSelected: boolean;
  onClick: () => void;
  liveStatus: Case["status"];
  /** Show ownership and next-action details in expanded home-screen cards. */
  showCaseDetails?: boolean;
  /** Home-screen cards are read-only rows rather than draggable queue items. */
  showDragHandle?: boolean;
  dragListeners?: SyntheticListenerMap;
  dragAttributes?: DraggableAttributes;
  isDragging?: boolean;
}

export function CaseQueueCard({
  caseData,
  isSelected,
  onClick,
  liveStatus,
  showCaseDetails = false,
  showDragHandle = true,
  dragListeners,
  dragAttributes,
  isDragging,
}: Props) {
  const [sla, setSla] = useState(caseData.slaSecondsRemaining);

  useEffect(() => {
    if (liveStatus === "Closed") return;
    const interval = setInterval(() => setSla(s => s - 1), 1000);
    return () => clearInterval(interval);
  }, [liveStatus]);

  const isBreached = sla <= 0 && liveStatus !== "Closed";

  return (
    <div
      onClick={onClick}
      data-testid={`case-card-${caseData.id}`}
      className={`relative flex items-stretch cursor-pointer transition-all border-b border-[#E5E5EA]
        ${isSelected ? "bg-white shadow-sm" : "hover:bg-[#E8EEFF] bg-transparent"}
        ${isDragging ? "opacity-50 shadow-lg z-50" : ""}
      `}
    >
      {/* Selection / breach left border */}
      {isSelected && !isBreached && (
        <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-primary" />
      )}
      {isBreached && (
        <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-destructive animate-pulse" />
      )}

      {/* Drag handle — hidden for read-only home-screen rows. */}
      {showDragHandle && (
        <div
          {...dragListeners}
          {...dragAttributes}
          onClick={e => e.stopPropagation()}
          className="flex items-center pl-2 pr-1 text-muted-foreground/40 hover:text-muted-foreground/70 cursor-grab active:cursor-grabbing shrink-0"
          data-testid={`drag-handle-${caseData.id}`}
        >
          <GripVertical className="w-3.5 h-3.5" />
        </div>
      )}

      {/* Card body */}
      <div className="flex-1 p-3 min-w-0">
        <div className="flex justify-between items-start mb-1.5 gap-1">
          <span className="font-bold text-sm text-foreground">{caseData.id}</span>
          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${getPriorityColor(caseData.priority)}`}>
            {caseData.priority}
          </span>
        </div>

        <div className="text-xs font-medium text-foreground mb-2 truncate">
          {caseData.customer} / {caseData.contact}
        </div>

        {showCaseDetails && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 mb-2 text-[10px] text-muted-foreground">
            <span className="truncate" title={`Next Action Due: ${caseData.nextActionBy || "Not set"}`}>
              <span className="font-semibold text-foreground/80">Next Action Due:</span>{" "}
              {caseData.nextActionBy || "Not set"}
            </span>
            <span className="truncate" title={`Assigned To: ${caseData.owner ? formatPersonDisplayName(caseData.owner) : "Unassigned"}`}>
              <span className="font-semibold text-foreground/80">Assigned To:</span>{" "}
              {caseData.owner ? formatPersonDisplayName(caseData.owner) : "Unassigned"}
            </span>
          </div>
        )}

        <div className="flex justify-between items-center gap-1">
          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${getStatusColor(liveStatus)}`}>
            {caseStageLabel(liveStatus)}
          </span>
          <span className={`text-[10px] truncate ${getSLARiskColor(sla)}`}>
            Target: {formatSLA(sla)}
          </span>
        </div>
      </div>
    </div>
  );
}
