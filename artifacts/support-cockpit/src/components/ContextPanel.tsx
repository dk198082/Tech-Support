import { isOutlookWorkspace } from "../lib/outlook-workspace";
import { runWithComposeGuard } from "../lib/compose-guard";
import { useState, useEffect, useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Case, LogEntry, Status, InternalDependency, KBEntry, EmailMessage, EmailComposeDraft, EmailComposeAction, KnowledgeBaseEmailAttachment } from "../lib/types";
import { CrmData } from "../lib/crm";
import { TeamsChat } from "./TeamsChat";
import { InternalHandoff } from "./InternalHandoff";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";
import { TeamsConnectionControls } from "./TeamsConnectionControls";
import { KbSearchPanel } from "./KbSearchPanel";
import { EmailComposePane } from "./EmailComposePane";
import { EmailSplitPane } from "./EmailSplitPane";
import { CaseEmailRail } from "./CaseEmailRail";
import { RelatedTab } from "./RelatedTab";
import ResolutionTab from "./ResolutionTab";
import { MessageSquare, BookOpen, Mail, ChevronLeft, ChevronRight, GitBranch, Lightbulb } from "lucide-react";
import "./proposal-a.css";
import "./context-panel.css";
import type { AssignmentRecipient } from "./RecipientAssignmentDialog";

export type ContextPanelMode = "teams" | "kb" | "email";
type KbView = "articles" | "related" | "resolution";

const WIDTH_STORAGE_KEY = "techdesk-teams-pane-width-v2";
const DEFAULT_PANEL_WIDTH = 640;
const MIN_PANEL_WIDTH = 280;
const MAX_PANEL_WIDTH = 640;

function clampPanelWidth(width: number): number {
  return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, Math.round(width)));
}

// Width is intentionally NOT restored from localStorage on mount.
// The panel always opens at its default width; persisted value is kept
// only so a future "remember my layout" feature can opt back in.
function loadPanelWidth(): number | null {
  return null;
}

interface Props {
  caseData: Case | null;
  cases?: Case[];
  onSelectRelatedCase?: (caseId: string) => void;
  agentName?: string;
  onLoopInDept: (dept: string, note: string, logEntry: LogEntry, dep: InternalDependency) => void;
  /** Increment to expand (open) the panel from outside in Teams mode */
  openTrigger?: number;
  /** Increment to open (or toggle) the panel in Knowledge Base mode */
  kbOpenTrigger?: number;
  /** Initial query for the KB pane (usually the case title or an explicit search) */
  kbInitialQuery?: string;
  onUseSolution?: (entry: KBEntry) => void;
  onPinArticle?: (entry: KBEntry) => void;
  onAttachKbDocument?: (entry: KBEntry) => void;
  /** Increment to open the panel in Email compose mode */
  emailOpenTrigger?: number;
  /** Prepared from a specific thread message when Reply, Reply All, or Forward is used. */
  emailDraft?: EmailComposeDraft | null;
  /** Increment when a case is opened from Home; collapse and reset its context. */
  collapseSignal?: number;
  /** Props required for the Email compose pane */
  crm?: CrmData;
  emailMessages?: EmailMessage[];
  onSendAndLog?: (msg: EmailMessage, logEntry: LogEntry) => void;
  /** Called after a successful email send — used to update the case assignee. */
  onEmailAfterSend?: (recipient: AssignmentRecipient) => void;
  knowledgeBaseAttachments?: KnowledgeBaseEmailAttachment[];
  onRemoveKnowledgeBaseAttachment?: (documentId: string) => void;
  onKnowledgeBaseAttachmentsSent?: () => void;
  onRestoreKnowledgeBaseAttachments?: (attachments: KnowledgeBaseEmailAttachment[]) => void;
  onOpenEmailThread?: () => void;
  onStartEmailCompose?: () => void;
  onEmailComposeAction?: (action: EmailComposeAction, message: EmailMessage, thread: EmailMessage[]) => void;
  toolsOpenTrigger?: number;
}

export function ContextPanel({
  caseData, cases, onSelectRelatedCase, agentName, onLoopInDept,
  openTrigger, kbOpenTrigger, kbInitialQuery, onUseSolution, onPinArticle, onAttachKbDocument,
  emailOpenTrigger, emailDraft, collapseSignal = 0, crm, emailMessages, onSendAndLog, onEmailAfterSend,
  knowledgeBaseAttachments, onRemoveKnowledgeBaseAttachment, onKnowledgeBaseAttachmentsSent, onRestoreKnowledgeBaseAttachments,
  onOpenEmailThread, onStartEmailCompose, onEmailComposeAction, toolsOpenTrigger,
}: Props) {
  const [mode, setMode] = useState<ContextPanelMode>(LEGACY_COMMUNICATION_UI ? "email" : "kb");
  const [kbView, setKbView] = useState<KbView>("related");
  const [composingEmail, setComposingEmail] = useState(false);
  const [collapsed, setCollapsed] = useState(true);
  const [panelWidth, setPanelWidth] = useState<number | null>(loadPanelWidth);
  const [isResizing, setIsResizing] = useState(false);
  const resizeStartRef = useRef({ x: 0, width: 0 });

  useEffect(() => {
    if (collapseSignal > 0) {
      runWithComposeGuard(() => {
        setMode(LEGACY_COMMUNICATION_UI ? "email" : "kb");
        setKbView("related");
        setComposingEmail(false);
        setCollapsed(true);
      });
    }
  }, [collapseSignal]);

  useEffect(() => {
    if (!toolsOpenTrigger) return;
    runWithComposeGuard(() => {
      setMode(LEGACY_COMMUNICATION_UI ? "email" : "kb");
      setKbView("related");
      setComposingEmail(false);
      setCollapsed(false);
    });
  }, [toolsOpenTrigger]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 1100px)");
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) runWithComposeGuard(() => setCollapsed(true));
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  // Expand in Teams mode when externally triggered (e.g. Teams button click)
  useEffect(() => {
    if (LEGACY_COMMUNICATION_UI && openTrigger && openTrigger > 0) {
      runWithComposeGuard(() => {
        setMode("teams");
        setCollapsed(false);
      });
    }
  }, [openTrigger]);

  // Pane context is per-case: never carry a draft or KB view to another case.
  const prevCaseIdRef = useRef(caseData?.id);
  useEffect(() => {
    if (prevCaseIdRef.current !== caseData?.id) {
      prevCaseIdRef.current = caseData?.id;
      setMode(LEGACY_COMMUNICATION_UI ? "email" : "kb");
      setKbView("related");
      setComposingEmail(false);
      setCollapsed(true);
    }
  }, [caseData?.id]);

  // Open/toggle Knowledge Base mode when externally triggered (KB button, Ctrl+K)
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    if (!kbOpenTrigger || kbOpenTrigger <= 0) return;
    if (!collapsedRef.current && modeRef.current === "kb") {
      // Already open in KB mode — Ctrl+K acts as a toggle and closes it.
      setCollapsed(true);
    } else {
      runWithComposeGuard(() => {
        setMode("kb");
        setKbView("related");
        setCollapsed(false);
      });
    }
  }, [kbOpenTrigger]);

  // Article search handles its own Escape key; keep the other KB views consistent.
  useEffect(() => {
    if (mode !== "kb" || kbView === "articles" || collapsed) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCollapsed(true);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [mode, kbView, collapsed]);

  // Open the Email compose pane from the case header.
  useEffect(() => {
    if (!LEGACY_COMMUNICATION_UI || !emailOpenTrigger || emailOpenTrigger <= 0) return;
    runWithComposeGuard(() => {
      setMode("email");
      setComposingEmail(true);
      setCollapsed(false);
    });
  }, [emailOpenTrigger]);

  // Reset to the default width whenever the panel is expanded.
  const prevCollapsed = useRef(collapsed);
  useEffect(() => {
    if (prevCollapsed.current && !collapsed) {
      setPanelWidth(null);
    }
    prevCollapsed.current = collapsed;
  }, [collapsed]);

  function handleResizeStart(event: ReactPointerEvent<HTMLDivElement>) {
    if (collapsed) return;
    event.preventDefault();
    const currentWidth = event.currentTarget.parentElement?.getBoundingClientRect().width ?? DEFAULT_PANEL_WIDTH;
    resizeStartRef.current = { x: event.clientX, width: currentWidth };
    setIsResizing(true);
  }

  function handleResizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? 16 : -16;
    setPanelWidth(current => clampPanelWidth((current ?? DEFAULT_PANEL_WIDTH) + delta));
  }

  useEffect(() => {
    if (!isResizing) return;

    function handlePointerMove(event: PointerEvent) {
      // The divider is on the left edge of the right pane: moving it left grows
      // the right pane, while moving it right gives more room to the center.
      setPanelWidth(clampPanelWidth(resizeStartRef.current.width - (event.clientX - resizeStartRef.current.x)));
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
    if (panelWidth === null) return;
    try { localStorage.setItem(WIDTH_STORAGE_KEY, String(panelWidth)); } catch {}
  }, [panelWidth]);

  useEffect(() => {
    if (panelWidth !== null && panelWidth > MAX_PANEL_WIDTH) {
      setPanelWidth(MAX_PANEL_WIDTH);
    }
  }, [panelWidth]);

  const modeLabel = mode === "kb" ? "Knowledge Base" : mode === "email" ? "Email" : "Teams";
  const paneTitle = mode === "email" ? "Email thread"
    : mode === "teams" ? "Teams discussion"
      : "Knowledge Base";

  // Collapsed rail — matches CaseQueue collapsed style
  if (collapsed) {
    return (
      <div className="w-10 bg-[#F8F9FA] h-[calc(100vh-56px)] shrink-0 border-l border-[#E5E5EA] flex flex-col items-center pt-3 gap-2"
        style={isOutlookWorkspace() ? { height: "100%", minHeight: 0 } : undefined}>
        <button
          onClick={() => setCollapsed(false)}
          data-testid="button-expand-teams-pane"
          title={`Expand ${modeLabel} panel`}
          className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-[#E5E5EA] transition-colors text-muted-foreground"
        >
          <ChevronLeft className="w-5 h-5" strokeWidth={2.5} />
        </button>
        {/* Vertical label — top-justified beneath the expand control */}
        <span
          className="mt-4 text-[22px] font-bold tracking-widest text-muted-foreground select-none"
          style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
        >
          {modeLabel}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`case-action-panel relative bg-[#F8F9FA] h-[calc(100vh-56px)] flex flex-col border-l border-[#D8E1EF] ${
        isResizing ? "select-none" : ""
      }`}
      style={{
        flex: `0 0 ${panelWidth ?? DEFAULT_PANEL_WIDTH}px`,
        minWidth: 0,
        ...(isOutlookWorkspace() ? { height: "100%", minHeight: 0 } : {}),
      }}
    >
      {/* Header */}
      <div className="context-panel-heading">
        <div className="context-panel-heading-main">
          <div className="context-panel-heading-icon" aria-hidden="true">
            {mode === "kb" ? <BookOpen />
              : mode === "email" ? <Mail />
                : <MessageSquare />}
          </div>
          <div className="context-panel-heading-copy">
            <span data-testid="teams-pane-label">{composingEmail && mode === "email" ? "Compose email" : paneTitle}</span>
            <small>Context for {caseData?.id ?? "selected case"}</small>
          </div>
        </div>
        <div className="context-panel-heading-actions">
          {mode === "teams" && <TeamsConnectionControls caseId={caseData?.id} />}
          <button
            onClick={() => runWithComposeGuard(() => setCollapsed(true))}
            data-testid="button-collapse-teams-pane"
            title={`Collapse ${modeLabel} panel`}
            className="context-panel-collapse"
          >
            <ChevronRight className="w-5 h-5" strokeWidth={2.5} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-hidden" style={isOutlookWorkspace() ? { minHeight: 0 } : undefined}>
        {mode === "kb" ? (
          <div className="flex h-full min-h-0 flex-col" data-testid="kb-workspace">
            <div role="tablist" aria-label="Knowledge Base views" className="flex shrink-0 overflow-x-auto border-b border-[#dce4ef] bg-white px-2">
              {([
                ["related", "Related Cases", GitBranch],
                ["articles", "Articles", BookOpen],
                ["resolution", "Suggested Resolution", Lightbulb],
              ] as const).map(([view, label, Icon]) => (
                <button
                  key={view}
                  type="button"
                  role="tab"
                  id={`kb-tab-${view}`}
                  aria-selected={kbView === view}
                  aria-controls={`kb-view-${view}`}
                  data-testid={`kb-tab-${view}`}
                  onClick={() => runWithComposeGuard(() => setKbView(view))}
                  className={`flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-3 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${kbView === view ? "border-[#3478f6] text-[#245bc1]" : "border-transparent text-[#697992] hover:text-[#33415c]"}`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
            <div role="tabpanel" id="kb-view-articles" aria-labelledby="kb-tab-articles" hidden={kbView !== "articles"} className="min-h-0 flex-1">
              <KbSearchPanel
                key={`${caseData?.id ?? "none"}-${kbInitialQuery ?? ""}-${kbOpenTrigger ?? 0}`}
                active={kbView === "articles"}
                initialQuery={kbInitialQuery || caseData?.title || ""}
                caseCategory={caseData?.category}
                caseDescription={caseData?.description}
                onUseSolution={entry => onUseSolution?.(entry)}
                onPinArticle={entry => onPinArticle?.(entry)}
                onAttachDocument={LEGACY_COMMUNICATION_UI ? entry => onAttachKbDocument?.(entry) : undefined}
                onClose={() => setCollapsed(true)}
              />
            </div>
            {kbView === "related" && (
              <div role="tabpanel" id="kb-view-related" aria-labelledby="kb-tab-related" className="min-h-0 flex-1 overflow-y-auto">
                {!LEGACY_COMMUNICATION_UI && caseData && <InternalHandoff key={caseData.id} agentName={agentName ?? ""} onRecord={onLoopInDept} />}
                {caseData && <RelatedTab caseData={caseData} cases={cases} isActive onSelectCase={onSelectRelatedCase} compact />}
              </div>
            )}
            {kbView === "resolution" && (
              <div role="tabpanel" id="kb-view-resolution" aria-labelledby="kb-tab-resolution" className="min-h-0 flex-1 overflow-y-auto">
                {caseData && <ResolutionTab caseData={caseData} compact />}
              </div>
            )}
          </div>
        ) : mode === "email" ? (
          <EmailSplitPane
            thread={
              <CaseEmailRail
                key={caseData?.id ?? "none"}
                caseId={caseData?.id ?? ""}
                messages={caseData ? emailMessages ?? [] : []}
                composing={composingEmail}
                onOpenThread={() => onOpenEmailThread?.()}
                onCompose={() => { onStartEmailCompose?.(); setComposingEmail(true); setCollapsed(false); }}
                onComposeAction={onEmailComposeAction}
              />
            }
            composer={composingEmail && caseData && crm && onSendAndLog ? (
          <EmailComposePane
            key={`${caseData.id}-${emailDraft?.requestId ?? "new"}`}
            caseData={caseData}
            crm={crm}
            messages={emailMessages ?? []}
            draft={emailDraft?.caseId === caseData.id ? emailDraft : undefined}
            onSendAndLog={onSendAndLog}
            onClose={() => setComposingEmail(false)}
            onAfterSend={onEmailAfterSend}
            knowledgeBaseAttachments={knowledgeBaseAttachments}
            onRemoveKnowledgeBaseAttachment={onRemoveKnowledgeBaseAttachment}
            onKnowledgeBaseAttachmentsSent={onKnowledgeBaseAttachmentsSent}
            onRestoreKnowledgeBaseAttachments={onRestoreKnowledgeBaseAttachments}
          />
            ) : null}
          />
        ) : caseData ? (
          <TeamsChat
            caseId={caseData.id}
            caseTitle={caseData.title}
            agentName={agentName}
            assignedTo={caseData.assignedTo}
            onLoopInDept={onLoopInDept}
          />
        ) : (
          <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
            Select a case to view Teams chat
          </div>
        )}
      </div>

      {/* Drag the left edge to resize the right pane. */}
      <div
        role="separator"
        aria-label={`Resize ${modeLabel} pane`}
        aria-orientation="vertical"
        aria-valuemin={MIN_PANEL_WIDTH}
        aria-valuemax={MAX_PANEL_WIDTH}
        aria-valuenow={panelWidth ?? undefined}
        tabIndex={0}
        onPointerDown={handleResizeStart}
        onKeyDown={handleResizeKeyDown}
        title={`Drag to resize ${modeLabel} pane`}
        data-testid="teams-pane-resize-handle"
        className={`absolute top-0 -left-1 z-20 h-full w-2 cursor-col-resize touch-none ${
          isResizing ? "bg-primary/30" : "hover:bg-primary/20"
        }`}
      />
    </div>
  );
}
