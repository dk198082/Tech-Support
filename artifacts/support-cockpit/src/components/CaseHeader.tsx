import { useState, useEffect, useRef, useCallback } from "react";
import type { RefObject } from "react";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";
import { ExternalLink, Repeat, RotateCcw, X, User, UserCheck, Search, UserRound, Phone, Mail, MessageSquare, BookOpen, Check, Target, Plus } from "lucide-react";
import { Case, LogEntry, Priority, Status, CrmRefs } from "../lib/types";
import { formatPersonDisplayName as formatDirectoryPersonName } from "../lib/agentIdentity";
import { CASE_RESPONSIBILITY_PEOPLE, caseResponsibilityPersonName } from "../lib/caseResponsibilityPeople";
import { caseStageLabel } from "../lib/caseStageLabel";
import { mockCategories } from "../lib/mock-data";
import { SLAPillGroup } from "./SLAPillGroup";
import { Button } from "./ui/button";
import { toast } from "sonner";
import { createPortal } from "react-dom";
import { CrmData, getAccount, getAsset, getContact, getContactsForAccount, searchAccounts, searchAssets, searchContacts } from "../lib/crm";
import { CrmPicker } from "./CrmPicker";
import { CreateCrmRecordDialog } from "./CreateCrmRecordDialog";
import { useAnchoredPicker } from "../hooks/useAnchoredPicker";

const PRIORITIES: Priority[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
const formatPersonDisplayName = (value: string) => caseResponsibilityPersonName(value) ?? formatDirectoryPersonName(value);
const STATUSES: Status[] = [
  "New/Unassigned",
  "In Progress",
  "Solution Identified",
  "Pending Resolution",
  "Closed",
];

/** Light selector treatments used in the case header controls. */
function getHeaderPriorityColor(priority: Priority): string {
  switch (priority) {
    case "CRITICAL": return "bg-red-50 text-red-700 border-slate-500";
    case "HIGH":     return "bg-orange-50 text-orange-700 border-slate-500";
    case "MEDIUM":   return "bg-blue-50 text-blue-700 border-slate-500";
    case "LOW":      return "bg-green-50 text-green-700 border-slate-500";
  }
}

function getHeaderStatusColor(status: Status): string {
  switch (status) {
    case "New/Unassigned":      return "bg-gray-100 text-gray-700 border-slate-500";
    case "In Progress":         return "bg-indigo-50 text-indigo-700 border-slate-500";
    case "Solution Identified": return "bg-cyan-50 text-cyan-700 border-slate-500";
    case "Pending Resolution":  return "bg-violet-50 text-violet-700 border-slate-500";
    case "Closed":              return "bg-green-50 text-green-700 border-slate-500";
  }
}

function getCategoryColor(category: string): string {
  switch (category) {
    case "Hardware":                 return "bg-slate-50 text-slate-700 border-gray-400";
    case "Software":                 return "bg-blue-50 text-blue-700 border-gray-400";
    case "Authentication":           return "bg-violet-50 text-violet-700 border-gray-400";
    case "Network / Infrastructure": return "bg-cyan-50 text-cyan-700 border-gray-400";
    case "Firmware":                 return "bg-amber-50 text-amber-700 border-gray-400";
    case "Billing":                  return "bg-emerald-50 text-emerald-700 border-gray-400";
    case "Training":                 return "bg-rose-50 text-rose-700 border-gray-400";
    case "Security":                 return "bg-red-50 text-red-700 border-gray-400";
    case "Other":                    return "bg-gray-100 text-gray-700 border-gray-400";
    default:                         return "bg-gray-50 text-gray-700 border-gray-400";
  }
}

// Lifecycle stepper — the linear journey steps
const JOURNEY_STEPS: Status[] = [
  "New/Unassigned",
  "In Progress",
  "Solution Identified",
  "Pending Resolution",
  "Closed",
];

// Map every status to a journey step index
function toStepIndex(status: Status): number {
  switch (status) {
    case "New/Unassigned":       return 0;
    case "In Progress":          return 1;
    case "Solution Identified":  return 2;
    case "Pending Resolution":   return 3;
    case "Closed":               return 4;
  }
}

function getStageTimestamps(
  caseData: Case,
  logEntries: Pick<LogEntry, "type" | "timestamp" | "description">[],
  currentStatus: Status,
): Partial<Record<Status, string>> {
  const timestamps: Partial<Record<Status, string>> = {};
  const chronologicalEntries = [...logEntries].reverse();

  const entryMatchesStatus = (
    entry: Pick<LogEntry, "description">,
    stage: Status,
  ) => {
    const description = entry.description.toLowerCase();
    const stageName = stage.toLowerCase();
    if (description.includes(stageName)) return true;
    if (stage === "Solution Identified" && description.includes("solution identified")) return true;
    if (stage === "Pending Resolution" && description.includes("pending")) return true;
    if (stage === "Closed" && description.includes("closed")) return true;
    return false;
  };

  for (const entry of chronologicalEntries) {
    if (entry.type === "created") {
      timestamps["New/Unassigned"] ??= entry.timestamp;
    }
    if (entry.type !== "status_change") continue;
    for (const stage of JOURNEY_STEPS) {
      if (entryMatchesStatus(entry, stage)) {
        timestamps[stage] ??= entry.timestamp;
      }
    }
  }

  // The persisted milestone timestamps are the authoritative values for
  // existing cases; activity logs are retained as a fallback for older records.
  timestamps["Solution Identified"] ??= caseData.solutionIdentifiedAt;
  timestamps["Pending Resolution"] ??= caseData.resolvedAt;
  timestamps["New/Unassigned"] ??= caseData.createdAt;
  // Older records may not have a status-history entry for their current
  // value. Their last-modified timestamp is the best durable "current as of"
  // marker available without inventing a historical transition time.
  timestamps[currentStatus] ??= caseData.modifiedAt;
  return timestamps;
}

function formatJourneyTimestamp(timestamp: string): string {
  const value = timestamp.trim();
  const relativeMatch = value.match(/^(Today|Yesterday)\s+(.+)$/i);
  if (relativeMatch) {
    return `${relativeMatch[1]} · ${compactClock(relativeMatch[2])}`;
  }

  // Keep the stepper compact by omitting the year while retaining month,
  // day, and the useful time-of-day detail.
  const datedMatch = value.match(
    /^([A-Za-z]{3,9}\s+\d{1,2})(?:,\s*\d{4})?\s+(.+)$/i,
  );
  if (datedMatch) {
    return `${datedMatch[1]} · ${compactClock(datedMatch[2])}`;
  }

  const dateOnlyMatch = value.match(/^([A-Za-z]{3,9}\s+\d{1,2})(?:,\s*(\d{4}))?$/i);
  if (dateOnlyMatch) {
    return dateOnlyMatch[2]
      ? `${dateOnlyMatch[1]} '${dateOnlyMatch[2].slice(-2)}`
      : dateOnlyMatch[1];
  }

  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    const date = parsed.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
    const hasTime = /[T\s]\d{1,2}:\d{2}/.test(value);
    if (!hasTime) return date;
    const time = parsed.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    return `${date} · ${time}`;
  }

  return value;
}

function compactClock(value: string): string {
  return value.replace(/\b0(?=\d:)/, "");
}

function formatCreateDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isFinite(parsed.getTime())) {
    return parsed.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  // Preserve a readable date if an older record has a non-standard timestamp.
  return value.replace(/\s+\d{1,2}:\d{2}\s*(?:AM|PM)\b/i, "").trim();
}

function NextActionCard({
  value,
  onChange,
  assignedTo,
  assignedButtonRef,
  onOpenAssigned,
  showAssignedPop,
}: {
  value: string;
  onChange: (value: string) => void;
  assignedTo: string;
  assignedButtonRef: RefObject<HTMLButtonElement | null>;
  onOpenAssigned: () => void;
  showAssignedPop: boolean;
}) {
  const displayAssignedTo = assignedTo ? formatPersonDisplayName(assignedTo) : "Unassigned";

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5" data-testid="next-action-controls">
      <span className="sr-only">Next Action By</span>
      <Button
        ref={assignedButtonRef}
        variant="ghost"
        className={`min-h-0 h-7 min-w-0 max-w-[120px] shrink-0 gap-1 rounded-md border border-[#cfe6d7] bg-white px-1.5 py-0 text-primary hover:bg-[#f8fffa] hover:text-primary text-[11px] font-semibold ${showAssignedPop ? "underline underline-offset-2" : ""}`}
        onClick={onOpenAssigned}
        aria-label="Set next action person"
        data-testid="btn-next-action-assignee"
        title={displayAssignedTo}
      >
        <UserRound className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 truncate">{displayAssignedTo}</span>
      </Button>
      <label className="sr-only" htmlFor="case-next-action-due">Next Action Due</label>
      <input
        id="case-next-action-due"
        type="datetime-local"
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-label="Next action date and time"
        data-testid="input-next-action"
        className="h-7 w-[160px] min-w-[140px] max-w-full shrink-0 rounded-md border border-[#cfe6d7] bg-white px-1.5 py-0 text-[11px] font-medium text-[#197443] transition-colors hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/30"
      />
    </div>
  );
}

interface Props {
  caseData: Case;
  logEntries: Pick<LogEntry, "type" | "timestamp" | "description">[];
  priority: Priority;
  status: Status;
  slaSeconds: number;
  onPriorityChange: (p: Priority) => void;
  onStatusChange: (s: Status) => void;
  category: string;
  onCategoryChange: (category: string) => void;
  nextActionBy: string;
  onNextActionByChange: (value: string) => void;
  nextActionByIsManual?: boolean;
  onResetNextActionBy?: () => void;
  onOwnerChange: (agent: string) => void;
  owner: string;
  /** Internal compatibility value for the person responsible for the next action. */
  assignedTo: string;
  /** Called when the agent picks a person for the next action. */
  onAssignedToChange: (name: string) => void;
  /** External (CRM) contacts for the current case account. */
  externalContacts: Array<{ name: string }>;
  crm: CrmData;
  onCrmChange: (refs: CrmRefs) => void;
  onOpenCustomerRecord?: (accountId: string) => void;
  onOpenEmailPane?: () => void;
  onOpenTeamsPane?: () => void;
  onFindInKb?: () => void;
  onOpenResolution?: () => void;
}

function PillPicker<T extends string>({
  value,
  options,
  colorFn,
  onChange,
  testId,
  label,
  ariaLabel,
  compact = false,
  formatLabel = (value: T) => value,
}: {
  value: T;
  options: T[];
  colorFn: (v: T) => string;
  onChange: (v: T) => void;
  testId: string;
  label: string;
  ariaLabel?: string;
  compact?: boolean;
  formatLabel?: (value: T) => string;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const openDropdown = useCallback(() => {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 6, left: r.left });
    }
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    function handle(e: MouseEvent) {
      if (
        btnRef.current && !btnRef.current.contains(e.target as Node) &&
        dropRef.current && !dropRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, [open]);

  return (
      <div className={`flex items-center ${compact ? "min-w-0 flex-wrap gap-1" : "min-w-max shrink-0 gap-2"}`}>
        {label && (
          <span className={`${compact ? "text-sm" : "text-base"} font-bold text-foreground leading-tight shrink-0`}>
            {label}
          </span>
        )}
      <button
        ref={btnRef}
        data-testid={testId}
        aria-label={ariaLabel ?? (label || testId)}
        onClick={() => open ? setOpen(false) : openDropdown()}
        title={formatLabel(value)}
        className={`text-sm font-bold rounded-full border cursor-pointer transition-opacity hover:opacity-90 ${compact ? "max-w-full whitespace-normal px-2 py-1.5 text-[11px] leading-tight" : "whitespace-nowrap shrink-0 px-3 py-2"} ${colorFn(value)}`}
      >
        {formatLabel(value)}
      </button>
      {open && createPortal(
        <div
          ref={dropRef}
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-[9999] bg-white rounded-lg shadow-xl border border-[#E5E5EA] p-1.5 flex flex-col gap-0.5 min-w-max"
        >
          {options.map(opt => (
            <button
              key={opt}
              onClick={() => { onChange(opt); setOpen(false); }}
              data-testid={`${testId}-option-${opt.replace(/\W+/g, "-").toLowerCase()}`}
              className={`text-sm font-bold px-3 py-2 rounded-full text-left transition-opacity hover:opacity-90 ${colorFn(opt)} ${opt === value ? "ring-2 ring-offset-1 ring-gray-400" : ""}`}
            >
              {formatLabel(opt)}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

function CaseLifecycleStepper({
  caseData,
  logEntries,
  status,
  compact,
}: {
  caseData: Case;
  logEntries: Pick<LogEntry, "type" | "timestamp" | "description">[];
  status: Status;
  compact: boolean;
}) {
  const currentStep = toStepIndex(status);
  const stageTimestamps = getStageTimestamps(caseData, logEntries, status);

  return (
    <div className="w-full min-w-0" data-testid="case-lifecycle-stepper">
      <div className="grid w-full min-w-0 grid-cols-5 gap-1">
        {JOURNEY_STEPS.map((step, idx) => {
          const isCompleted  = idx < currentStep;
          const isCurrent    = idx === currentStep;
          const stageTimestamp = stageTimestamps[step];

          return (
            <div key={step} className="min-w-0">
              <div data-testid={`stepper-step-${step.replace(/\W+/g, "-").toLowerCase()}`}
                role="img" title={caseStageLabel(step)}
                aria-label={`${caseStageLabel(step)}${isCurrent ? ", current stage" : isCompleted ? ", completed" : ", not started"}`}
                aria-current={isCurrent ? "step" : undefined}
                className={`h-1.5 w-full rounded-full ${isCompleted ? "bg-[#1e2761]" : isCurrent ? "bg-[#3478f6]" : "bg-[#d9e0eb]"}`} />
              <div className={`mt-1 flex flex-wrap justify-center gap-x-1 text-center ${compact ? "text-[8px]" : "text-[9px]"} font-semibold leading-tight ${isCompleted || isCurrent ? "text-[#1e2761]" : "text-[#8793a6]"}`}>
                <span>{step === "New/Unassigned" ? "New" : step === "Pending Resolution" ? "Pending" : step === "Solution Identified" ? "Solution" : step}</span>
                {stageTimestamp && <span className="font-medium text-[#8793a6]"
                  data-testid={`stepper-time-${step.replace(/\W+/g, "-").toLowerCase()}`}>
                  · {formatJourneyTimestamp(stageTimestamp)}
                </span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CaseHeader({
  caseData,
  logEntries,
  priority,
  status,
  slaSeconds,
  onPriorityChange,
  onStatusChange,
  category,
  onCategoryChange,
  nextActionBy,
  onNextActionByChange,
  nextActionByIsManual,
  onResetNextActionBy,
  onOwnerChange,
  owner,
  assignedTo,
  onAssignedToChange,
  externalContacts,
  crm,
  onCrmChange,
  onOpenCustomerRecord,
  onOpenEmailPane,
  onOpenTeamsPane,
  onFindInKb,
  onOpenResolution,
}: Props) {
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerWidth, setHeaderWidth] = useState(0);
  const [createKind, setCreateKind] = useState<"contact" | "asset" | null>(null);

  // Reassign popover state
  const [showReassignPop, setShowReassignPop] = useState(false);
  const [reassignNote,    setReassignNote]    = useState("");
  const [selectedAgent,   setSelectedAgent]   = useState("");
  const [agentSearch,     setAgentSearch]     = useState("");

  const reassignBtnRef = useRef<HTMLButtonElement>(null);
  const reassignPopRef = useRef<HTMLDivElement>(null);

  // Assigned popover state
  const [showAssignedPop,  setShowAssignedPop]  = useState(false);
  const [assignedSearch,   setAssignedSearch]   = useState("");
  const [selectedAssignee, setSelectedAssignee] = useState("");
  const [customerPersonName, setCustomerPersonName] = useState("");
  const assignedBtnRef = useRef<HTMLButtonElement>(null);
  const assignedPopRef = useRef<HTMLDivElement>(null);
  const closeReassign = useCallback(() => setShowReassignPop(false), []);
  const closeAssigned = useCallback(() => setShowAssignedPop(false), []);
  const reassignPopStyle = useAnchoredPicker(showReassignPop, reassignBtnRef, reassignPopRef, 288, closeReassign);
  const assignedPopStyle = useAnchoredPicker(showAssignedPop, assignedBtnRef, assignedPopRef, 320, closeAssigned);

  useEffect(() => {
    if (!headerRef.current) return;
    const element = headerRef.current;
    const updateWidth = () => setHeaderWidth(element.getBoundingClientRect().width);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The right-side action panes leave roughly 500px for the case workspace
  // at common laptop widths. Keep the compact layout active through 980px so
  // the row reflows during pane resize/open transitions instead of briefly
  // rendering its desktop-width control strip and clipping it.
  const compact = headerWidth > 0 && headerWidth < 980;


  const openReassignPop = useCallback(() => {
    setShowAssignedPop(false);
    setShowReassignPop(v => !v);
    setSelectedAgent("");
    setReassignNote("");
    setAgentSearch("");
  }, []);

  // Close reassign popover on outside click
  useEffect(() => {
    if (!showReassignPop) return;
    function handle(e: MouseEvent) {
      const t = e.target as Node;
      if (showReassignPop &&
        reassignPopRef.current && !reassignPopRef.current.contains(t) &&
        reassignBtnRef.current && !reassignBtnRef.current.contains(t)
      ) setShowReassignPop(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, [showReassignPop]);

  const openAssignedPop = useCallback(() => {
    setShowReassignPop(false);
    setShowAssignedPop(v => !v);
    setSelectedAssignee("");
    setAssignedSearch("");
    const contactName = getContact(crm, caseData.contactId)?.name || caseData.contact || "";
    const isCustomerResponsibility = assignedTo && !assignedTo.includes("@")
      && !["Unassigned", "Waiting on Customer", "Waiting on Internal"].includes(assignedTo)
      && !CASE_RESPONSIBILITY_PEOPLE.some(person => person.name === assignedTo);
    setCustomerPersonName(isCustomerResponsibility ? assignedTo : contactName);
  }, [crm, caseData.contactId, caseData.contact, assignedTo]);

  useEffect(() => {
    setShowAssignedPop(false);
    setShowReassignPop(false);
    setSelectedAssignee("");
    setCustomerPersonName("");
  }, [caseData.id]);

  useEffect(() => {
    if (!showAssignedPop) return;
    function handle(e: MouseEvent) {
      const t = e.target as Node;
      if (
        assignedPopRef.current && !assignedPopRef.current.contains(t) &&
        assignedBtnRef.current && !assignedBtnRef.current.contains(t)
      ) setShowAssignedPop(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, [showAssignedPop]);

  function confirmAssigned() {
    if (!selectedAssignee) return;
    onAssignedToChange(selectedAssignee);
    toast.success(`Next action person set to ${formatPersonDisplayName(selectedAssignee)}`, {
      description: "Logged in Case Log.",
      duration: 4000,
    });
    setShowAssignedPop(false);
    setSelectedAssignee("");
  }

  function confirmReassign() {
    if (!selectedAgent) return;
    onOwnerChange(selectedAgent);
    toast.success(`Assigned To changed to ${formatPersonDisplayName(selectedAgent)}`, {
      description: reassignNote.trim() ? `Note: "${reassignNote.trim()}"` : "Event logged in Case Log.",
      duration: 4000,
    });
    setShowReassignPop(false);
    setSelectedAgent("");
    setReassignNote("");
  }

  /* ── CRM selection handlers ───────────────────────────── */
  const currentContact = getContact(crm, caseData.contactId);

  function selectAccount(accountId: string) {
    if (accountId === caseData.accountId) return;
    const currentContact = getContact(crm, caseData.contactId);
    const contactId = currentContact?.accountId === accountId
      ? caseData.contactId
      : (getContactsForAccount(crm, accountId)[0]?.id ?? caseData.contactId);
    const currentAsset = caseData.assetId !== null ? getAsset(crm, caseData.assetId) : undefined;
    const assetId = currentAsset?.accountId === accountId ? caseData.assetId : null;
    onCrmChange({ accountId, contactId, assetId });
  }

  function selectContact(contactId: string) {
    if (contactId === caseData.contactId) return;
    const contact = getContact(crm, contactId);
    if (!contact) throw new Error(`Selected unknown CRM contact ${contactId}`);
    const currentAsset = caseData.assetId !== null ? getAsset(crm, caseData.assetId) : undefined;
    const assetId = currentAsset?.accountId === contact.accountId ? caseData.assetId : null;
    onCrmChange({ accountId: contact.accountId, contactId, assetId });
  }

  function selectAsset(assetId: string) {
    if (assetId === caseData.assetId) return;
    const asset = getAsset(crm, assetId);
    if (!asset) throw new Error(`Selected unknown CRM asset ${assetId}`);
    const currentContact = getContact(crm, caseData.contactId);
    const contactId = currentContact?.accountId === asset.accountId
      ? caseData.contactId
      : (getContactsForAccount(crm, asset.accountId)[0]?.id ?? caseData.contactId);
    onCrmChange({ accountId: asset.accountId, contactId, assetId });
  }

  function clearAsset() {
    if (caseData.assetId === null) return;
    onCrmChange({ accountId: caseData.accountId, contactId: caseData.contactId, assetId: null });
  }

  const filteredAgents = CASE_RESPONSIBILITY_PEOPLE.filter(person =>
    `${person.name} ${person.email}`.toLowerCase().includes(agentSearch.trim().toLowerCase()),
  );

  return (
    <div ref={headerRef} className={`td-case-header border-b border-[#dfe5ef] bg-white px-4 pb-3 pt-4 shrink-0 sm:px-5 ${compact ? "case-header-compact" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="shrink-0 font-mono text-[14px] font-bold tracking-[.1em] text-[#3478f6]" data-testid="text-case-id">{caseData.id}</h1>
            <span aria-hidden="true" className="text-[#c3cbd8]">/</span>
            <h2 className="min-w-0 truncate text-[20px] font-bold tracking-[-.02em] text-[#18243a]" data-testid="text-case-title">{caseData.title}</h2>
          </div>
        </div>
        {(onOpenEmailPane || onOpenTeamsPane || onFindInKb || onOpenResolution) && (
          <div className="td-case-actions flex max-w-full shrink-0 flex-wrap items-center gap-1.5" aria-label="Case actions">
            {LEGACY_COMMUNICATION_UI && onOpenEmailPane && <button type="button" onClick={onOpenEmailPane} data-testid="case-action-email" className="case-workspace-action"><Mail className="h-3.5 w-3.5" /> Email</button>}
            {LEGACY_COMMUNICATION_UI && onOpenTeamsPane && <button type="button" onClick={onOpenTeamsPane} data-testid="case-action-teams" className="case-workspace-action"><MessageSquare className="h-3.5 w-3.5" /> Teams</button>}
            {onFindInKb && <button type="button" onClick={onFindInKb} data-testid="case-action-kb" className="case-workspace-action"><BookOpen className="h-3.5 w-3.5" /> KB</button>}
            {onOpenResolution && <button type="button" onClick={onOpenResolution} disabled={status === "Closed"} data-testid="case-action-resolve" className="case-workspace-action resolve"><Check className="h-3.5 w-3.5" /> Resolve</button>}
          </div>
        )}
      </div>

      <section id="case-header-details" aria-label="Case details" className="mt-3 min-w-0 rounded-md border border-[#dfe5ef] bg-[#f8fafc] px-3 py-2.5" data-testid="case-header-details">
        <div className="td-case-fields grid gap-x-3 gap-y-2 text-sm" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 140px), 1fr))" }}>
          <div className="min-w-0">
            <CrmPicker
              label="Customer"
              loadOptions={crm.lookup ? q => crm.lookup!("account", q) : undefined}
              labelAction={onOpenCustomerRecord && (
                <button
                  type="button"
                  onClick={() => onOpenCustomerRecord(caseData.accountId)}
                  disabled={!getAccount(crm, caseData.accountId)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-semibold normal-case tracking-normal text-primary transition-colors hover:bg-primary/10 focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-40"
                  title="Open customer record"
                  aria-label={`Open customer record for ${caseData.customer}`}
                  data-testid="button-open-customer-record"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>View record</span>
                </button>
              )}
              value={caseData.customer}
              placeholder="Search accounts…"
              search={q => searchAccounts(crm, q).map(a => ({ id: a.id, label: a.name }))}
              onSelect={selectAccount}
              testId="crm-account"
            />
          </div>
          <div className="min-w-0">
            <CrmPicker
              label="Contact"
              loadOptions={crm.lookup ? q => crm.lookup!("contact", q, caseData.accountId) : undefined}
              labelAction={caseData.accountId && getAccount(crm, caseData.accountId) && (
                <button type="button" onClick={() => setCreateKind("contact")} className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-xs font-semibold text-primary hover:bg-primary/10" data-testid="button-create-case-contact">
                  <Plus className="h-3.5 w-3.5" /> New
                </button>
              )}
              value={caseData.contact}
              placeholder={caseData.accountId ? "Search contacts for this account…" : "Search contacts…"}
              search={q => searchContacts(crm, q, caseData.accountId).map(c => ({
                id: c.id,
                label: c.name,
                sublabel: `${getAccount(crm, c.accountId)?.name ?? c.accountId} · ${c.phone}`,
              }))}
              onSelect={selectContact}
              testId="crm-contact"
            />
          </div>
          <div className="min-w-0">
            <div className="td-case-field-label text-muted-foreground mb-1 text-xs font-medium uppercase tracking-wider">Phone</div>
            <div className="text-sm" data-testid="text-contact-phone">
              {currentContact?.phone
                ? <a href={`tel:${currentContact.phone}`} className="font-medium text-primary hover:underline flex items-center gap-1"><Phone className="w-3 h-3 shrink-0" />{currentContact.phone}</a>
                : <span className="text-muted-foreground italic font-medium">—</span>}
            </div>
          </div>
          <div className="min-w-0">
            <div className="td-case-field-label text-muted-foreground mb-1 text-xs font-medium uppercase tracking-wider">Email</div>
            <div className="text-sm" data-testid="text-contact-email">
              {currentContact?.email
                ? <a href={`mailto:${currentContact.email}`} className="font-medium text-primary hover:underline flex items-center gap-1 break-all"><Mail className="w-3 h-3 shrink-0" />{currentContact.email}</a>
                : <span className="text-muted-foreground italic font-medium">—</span>}
            </div>
          </div>
          <div className="min-w-0">
            <CrmPicker
              label="Asset"
              loadOptions={crm.lookup ? q => crm.lookup!("asset", q, caseData.accountId) : undefined}
              labelAction={caseData.accountId && getAccount(crm, caseData.accountId) && (
                <button type="button" onClick={() => setCreateKind("asset")} className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-xs font-semibold text-primary hover:bg-primary/10" data-testid="button-create-case-asset">
                  <Plus className="h-3.5 w-3.5" /> New
                </button>
              )}
              value={caseData.assetId !== null ? caseData.asset : ""}
              placeholder={caseData.accountId ? "Search assets for this account…" : "Search assets…"}
              search={q => searchAssets(crm, q, caseData.accountId).map(a => ({
                id: a.id,
                label: a.name,
                sublabel: `S/N ${a.serialNumber}`,
              }))}
              onSelect={selectAsset}
              onClear={clearAsset}
              testId="crm-asset"
            />
          </div>
          <div className="min-w-0">
            <div className="td-case-field-label text-muted-foreground mb-1 text-xs font-medium uppercase tracking-wider">Serial #</div>
            <div className="font-medium text-foreground text-sm" data-testid="text-serial">
              {caseData.assetId !== null ? caseData.serialNumber : <span className="text-muted-foreground italic">No asset</span>}
            </div>
          </div>
        </div>
      </section>
      {createKind && (
        <CreateCrmRecordDialog
          kind={createKind}
          accountId={caseData.accountId}
          accountName={getAccount(crm, caseData.accountId)?.name ?? caseData.customer}
          onClose={() => setCreateKind(null)}
          onCreated={created => {
            onCrmChange({
              accountId: caseData.accountId,
              contactId: created.kind === "contact" ? created.record.id : caseData.contactId,
              assetId: created.kind === "asset" ? created.record.id : caseData.assetId,
            });
          }}
        />
      )}

      {/* Compact operational cards retain the live case controls. */}
      <div
        className="td-case-ops mt-4 grid grid-cols-3 gap-2"
        style={!compact ? {
          gridTemplateColumns: "minmax(85px, .8fr) minmax(85px, .8fr) minmax(120px, 1fr) minmax(95px, .85fr) minmax(290px, 2.3fr) minmax(240px, 2fr)",
        } : undefined}
      >
        <section className="min-w-0 overflow-x-auto rounded-md border border-[#d7e3fb] bg-[#f1f6ff] px-2.5 py-2 sm:px-3" data-testid="card-stage">
          <div className="mb-1.5 text-[9px] font-bold uppercase tracking-[.1em] text-[#72809a]">Stage</div>
          <PillPicker
            value={status}
            formatLabel={caseStageLabel}
            options={STATUSES}
            colorFn={getHeaderStatusColor}
            onChange={onStatusChange}
            testId="btn-status"
            label=""
            ariaLabel="Current Stage"
            compact
          />
        </section>
        <section className="min-w-0 rounded-md border border-[#f3cfca] bg-[#fff6f5] px-2.5 py-2 sm:px-3">
          <div className="mb-1.5 text-[9px] font-bold uppercase tracking-[.1em] text-[#8d7c82]">Priority</div>
          <PillPicker
            value={priority}
            options={PRIORITIES}
            colorFn={getHeaderPriorityColor}
            onChange={onPriorityChange}
            testId="btn-priority"
            label=""
            ariaLabel="Priority"
            compact
          />
        </section>
        <section className="min-w-0 overflow-x-auto rounded-md border border-[#e2daf3] bg-[#f7f4ff] px-2.5 py-2 sm:px-3" data-testid="card-category">
          <div className="mb-1.5 text-[9px] font-bold uppercase tracking-[.1em] text-[#72809a]">Category</div>
          <PillPicker
            value={category}
            options={mockCategories}
            colorFn={getCategoryColor}
            onChange={onCategoryChange}
            testId="select-category"
            label=""
            ariaLabel="Category"
            compact
          />
        </section>
        <section className="min-w-0 rounded-md border border-[#dfe5ef] bg-[#f8fafc] px-2.5 py-2 sm:px-3" data-testid="card-assigned-to">
          <div className="mb-1.5 text-[9px] font-bold uppercase tracking-[.1em] text-[#72809a]">Assigned To</div>
          <div className="flex min-w-0 items-center">
            <Button
              ref={reassignBtnRef}
              variant="ghost"
              className={`min-h-0 h-auto min-w-0 max-w-full px-0 py-0 border-0 bg-transparent text-primary hover:bg-transparent hover:text-primary rounded-none text-sm font-semibold ${showReassignPop ? "underline underline-offset-2" : ""}`}
              onClick={openReassignPop}
              data-testid="btn-reassign"
            >
              <UserRound className="mr-1 h-3.5 w-3.5 shrink-0" />
              <span className="truncate rounded-full border border-[#dbe2ed] bg-white px-2.5 py-1 text-xs font-bold leading-normal">
                {formatPersonDisplayName(owner)}
              </span>
            </Button>
          </div>
        </section>
        <section className={`min-w-0 rounded-md border border-[#cfe6d7] bg-[#f1fbf4] px-2.5 py-1.5 sm:px-3 ${compact ? "col-span-2" : ""}`} data-testid="card-next-action">
          <div className="mb-1 flex items-center justify-between gap-1 text-[9px] font-bold uppercase tracking-[.1em] text-[#64806e]">
            <span>Next action</span>
            {nextActionByIsManual && onResetNextActionBy && (
              <button type="button" onClick={onResetNextActionBy} title="Reset to stage default"
                aria-label="Reset next action date to stage default"
                className="rounded p-0.5 text-primary/70 hover:bg-[#e4f5e8] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>
          <NextActionCard
            value={nextActionBy}
            onChange={onNextActionByChange}
            assignedTo={assignedTo}
            assignedButtonRef={assignedBtnRef}
            onOpenAssigned={openAssignedPop}
            showAssignedPop={showAssignedPop}
          />
        </section>
        <section className={`min-w-0 overflow-x-auto rounded-md border border-[#d7e3fb] bg-[#f1f6ff] px-2.5 py-2 sm:px-3 ${compact ? "col-span-3" : ""}`} data-testid="card-target">
          <div className="mb-1.5 flex items-center gap-1 text-[9px] font-bold uppercase tracking-[.1em] text-[#72809a]"><Target className="h-3 w-3" aria-hidden="true" />Target</div>
          <SLAPillGroup
            priority={priority}
            status={status}
            createdAt={caseData.createdAt}
            solutionIdentifiedAt={caseData.solutionIdentifiedAt}
            resolvedAt={caseData.resolvedAt}
            compact
            grouped
          />
        </section>
      </div>

      {/* Read-only journey is always visible. */}
      <section aria-label="Case Journey" className="mt-3">
        <h3 className="mb-1 text-[9px] font-bold uppercase tracking-[.1em] text-[#72809a]">Case Journey</h3>
        <div className="overflow-x-auto">
          <CaseLifecycleStepper
            caseData={caseData}
            logEntries={logEntries}
            status={status}
            compact={compact}
          />
        </div>
      </section>

      {/* Reassign popover portal */}
      {showReassignPop && createPortal(
        <div
          ref={reassignPopRef}
          data-testid="popover-reassign"
          role="dialog"
          aria-label="Set Assigned To"
          style={reassignPopStyle}
          className="fixed overflow-y-auto overscroll-contain bg-white border border-[#E5E5EA] rounded-xl shadow-2xl z-[9999] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground uppercase tracking-wider">Set Assigned To</span>
            <button aria-label="Close Assigned To picker" onClick={closeReassign} className="text-muted-foreground hover:text-foreground">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Agent list */}
          <div>
            <label className="text-xs text-muted-foreground font-medium block mb-1.5">Assign to</label>
            <div className="relative mb-1.5">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <input
                value={agentSearch}
                onChange={e => setAgentSearch(e.target.value)}
                placeholder="Search employees…"
                aria-label="Search employees"
                data-testid="input-reassign-search"
                className="w-full text-sm border border-[#E5E5EA] rounded-md pl-8 pr-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <div className="flex flex-col gap-1 max-h-44 overflow-y-auto pr-0.5">
              {filteredAgents.length > 0 ? (
                filteredAgents.map(agent => (
                  <button
                    key={agent.value}
                    aria-label={`${agent.name} ${agent.email}`}
                    onClick={() => setSelectedAgent(agent.value)}
                    data-testid={`agent-option-${agent.value.replace(/\W+/g, "-").toLowerCase()}`}
                    className={`flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg text-left transition-colors ${
                      selectedAgent === agent.value
                        ? "bg-primary text-white"
                        : "hover:bg-[#F0F2F5] text-foreground"
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5 shrink-0" />
                    <span><span className="block">{agent.name}</span><span className="block text-[10px] opacity-75">{agent.email}</span></span>
                  </button>
                ))
              ) : (
                <div className="px-3 py-2 text-xs text-muted-foreground">
                  {agentSearch ? "No employees found." : "No employees available."}
                </div>
              )}
            </div>
          </div>

          {/* Optional note */}
          <div>
            <label className="text-xs text-muted-foreground font-medium block mb-1">Note <span className="font-normal">(optional)</span></label>
            <textarea
              value={reassignNote}
              onChange={e => setReassignNote(e.target.value)}
              placeholder="Reason for reassignment…"
              data-testid="input-reassign-note"
              rows={2}
              className="w-full text-sm border border-[#E5E5EA] rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none"
            />
          </div>

          <button
            onClick={confirmReassign}
            disabled={!selectedAgent}
            data-testid="btn-confirm-reassign"
            className="w-full flex items-center justify-center gap-1.5 text-sm font-semibold bg-primary text-white rounded-lg py-2 hover:bg-primary/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Repeat className="w-3.5 h-3.5" />
            Confirm Reassign
          </button>
        </div>,
        document.body,
      )}

      {/* Assigned popover portal */}
      {showAssignedPop && createPortal(
        <div
          ref={assignedPopRef}
          data-testid="popover-assigned"
          role="dialog"
          aria-label="Set next-action person"
          style={assignedPopStyle}
          className="fixed overflow-y-auto overscroll-contain bg-white border border-[#E5E5EA] rounded-xl shadow-2xl z-[9999] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground uppercase tracking-wider">Set next-action person</span>
            <button aria-label="Close next-action person picker" onClick={closeAssigned} className="text-muted-foreground hover:text-foreground">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            <input
              value={assignedSearch}
              onChange={e => setAssignedSearch(e.target.value)}
              placeholder="Search people…"
              aria-label="Search next-action person"
              data-testid="input-assigned-search"
              className="w-full text-sm border border-[#E5E5EA] rounded-md pl-8 pr-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          <div className="flex flex-col gap-0.5 max-h-52 overflow-y-auto pr-0.5">
            <div data-testid="next-action-customer-section" className="space-y-1 pb-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-1 pt-1 pb-0.5">Customer</div>
              <label htmlFor={`next-action-customer-${caseData.id}`} className="sr-only">Customer contact name</label>
              <input
                id={`next-action-customer-${caseData.id}`}
                aria-label="Customer contact name"
                value={customerPersonName}
                maxLength={200}
                onChange={event => {
                  setCustomerPersonName(event.target.value);
                  setSelectedAssignee(event.target.value.trim());
                }}
                placeholder="Enter customer contact name"
                className="w-full rounded-md border border-input px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              <button
                type="button"
                disabled={!customerPersonName.trim()}
                onClick={() => setSelectedAssignee(customerPersonName.trim())}
                data-testid="next-action-customer-option"
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm disabled:opacity-40 ${
                  selectedAssignee && selectedAssignee === customerPersonName.trim() ? "bg-primary text-white" : "hover:bg-[#F0F2F5] text-foreground"
                }`}
              >
                <User className="h-3.5 w-3.5 shrink-0" /> {customerPersonName.trim() || "Select customer contact"}
              </button>
            </div>
            {/* Internal employees */}
            {(() => {
              const q = assignedSearch.trim().toLowerCase();
              const internalList = CASE_RESPONSIBILITY_PEOPLE
                .filter(person => !q || person.name.toLowerCase().includes(q) || person.value.includes(q));
              const externalSeen = new Set<string>();
              const externalList = externalContacts
                .map(c => ({ name: c.name?.trim() ?? "", value: c.name?.trim() ?? "" }))
                .filter(person => Boolean(person.name))
                .filter(person => person.name !== customerPersonName.trim() && person.name !== (getContact(crm, caseData.contactId)?.name || caseData.contact))
                .filter(person => !q || person.name.toLowerCase().includes(q))
                .filter(person => {
                  if (externalSeen.has(person.value)) return false;
                  externalSeen.add(person.value);
                  return true;
                });
              const hasInternal = internalList.length > 0;
              const hasExternal = externalList.length > 0;
              return (
                <>
                  {hasInternal && (
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-1 pt-1 pb-0.5">Internal</div>
                  )}
                  {internalList.map((person, i) => (
                    <button
                      key={`int-${i}-${person.value}`}
                      aria-label={`${person.name} ${person.email}`}
                      data-testid={`next-action-internal-${person.value}`}
                      onClick={() => setSelectedAssignee(prev => prev === person.value ? "" : person.value)}
                      className={`flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg text-left transition-colors ${
                        selectedAssignee === person.value ? "bg-primary text-white" : "hover:bg-[#F0F2F5] text-foreground"
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span><span className="block">{person.name}</span><span className="block text-[10px] opacity-75">{person.email}</span></span>
                    </button>
                  ))}
                  {hasExternal && (
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-1 pt-2 pb-0.5">External</div>
                  )}
                  {externalList.map((person, i) => (
                    <button
                      key={`ext-${i}-${person.value}`}
                      onClick={() => setSelectedAssignee(prev => prev === person.value ? "" : person.value)}
                      className={`flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg text-left transition-colors ${
                        selectedAssignee === person.value ? "bg-primary text-white" : "hover:bg-[#F0F2F5] text-foreground"
                      }`}
                    >
                      <User className="w-3.5 h-3.5 shrink-0" /> {person.name}
                    </button>
                  ))}
                  {!hasInternal && !hasExternal && (
                    <div className="px-3 py-2 text-xs text-muted-foreground">No people found.</div>
                  )}
                </>
              );
            })()}
          </div>

          <button
            onClick={confirmAssigned}
            disabled={!selectedAssignee}
            data-testid="btn-confirm-assigned"
            className="w-full flex items-center justify-center gap-1.5 text-sm font-semibold bg-primary text-white rounded-lg py-2 hover:bg-primary/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <UserRound className="w-3.5 h-3.5" />
            {selectedAssignee ? "Set as next-action person" : "Select a person"}
          </button>
        </div>,
        document.body,
      )}

    </div>
  );
}
