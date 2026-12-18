import { isOutlookWorkspace } from "../lib/outlook-workspace";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";
import { CaseEmailRail } from "./CaseEmailRail";
import { useState, useEffect, useCallback, useRef } from "react";
import type { RefObject } from "react";
import {
  Clock,
  Activity,
  ListChecks,
  Mail,
  Paperclip,
  ArrowLeft,
  AlertTriangle,
  CircleCheck,
  CircleHelp,
} from "lucide-react";
import { useGetServerConfig, getGetServerConfigQueryKey } from "@workspace/api-client-react";
import { Case, CrmRefs, CaseFieldEdits, Priority, Status, LogEntry, EmailMessage, InternalDependency, ResolutionData, ResolutionDraft, KBEntry, EmailComposeAction } from "../lib/types";
import { CrmData, getContactsForAccount } from "../lib/crm";
import { CaseHeader } from "./CaseHeader";
import { InternalDependencyBanner } from "./InternalDependencyBanner";
import { ResolutionPanel } from "./ResolutionPanel";
import type { ConfirmedResolutionData } from "./ResolutionPanel";
import { PinnedArticleStrip } from "./PinnedArticleStrip";
import { CaseClosedView } from "./CaseClosedView";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { SummaryTab } from "./SummaryTab";
import { LogTab } from "./LogTab";
import { EmailTab } from "./EmailTab";
import { AttachmentsTab } from "./AttachmentsTab";
import { InboxBrowserModal } from "./InboxBrowserModal";
import { motion, AnimatePresence } from "framer-motion";
import type { AssignmentRecipient } from "./RecipientAssignmentDialog";

interface Props {
  caseData: Case | null;
  /** Shown only when this case was opened from Customer Lookup. */
  onReturnToCustomerLookup?: () => void;
  /** Open the current case account in Customer Lookup. */
  onOpenCustomerRecord?: (accountId: string) => void;
  crm: CrmData;
  status: Status;
  priority: Priority;
  onStatusChange: (s: Status) => void;
  onPriorityChange: (p: Priority) => void;
  internalDependency: InternalDependency | null;
  onMarkDependencyResolved: (newStatus: Status) => void;
  logEntries: LogEntry[];
  onAddLogEntry: (entry: LogEntry) => void;
  emailMessages: EmailMessage[];
  emailMessagesLoading?: boolean;
  emailMessagesError?: boolean;
  onRetryEmailMessages?: () => void;
  onSendAndLog: (msg: EmailMessage, logEntry: LogEntry) => void;
  onMarkEmailRead: () => void;
  centerEmailComposerRef: RefObject<HTMLTextAreaElement | null>;
  centerComposerTrigger?: number;
  /** Increment to programmatically switch to the Email tab */
  emailTabTrigger?: number;
  /** Open the shared right-side Email pane from an individual thread message. */
  onEmailComposeAction?: (action: EmailComposeAction, message: EmailMessage, thread: EmailMessage[]) => void;
  onEmailAfterSend?: (recipient: AssignmentRecipient) => void;
  /** Open the Knowledge Base pane (optionally with an explicit query) */
  onFindInKb: (query?: string) => void;
  onOpenEmailPane?: () => void;
  onOpenTeamsPane?: () => void;
  onOpenToolsPane?: () => void;
  /** Pinned KB articles for the current case (owned by App) */
  pinnedArticles: KBEntry[];
  onDismissPinnedArticle: (id: string) => void;
  onClearPinnedArticles: () => void;
  onOwnerChange: (agent: string) => void;
  owner: string;
  assignedTo: string;
  onAssignedToChange: (name: string) => void;
  /** Increment to open the inline "Attach new email" inbox browser. */
  attachEmailTrigger?: number;
  /** Increment to programmatically open the resolve panel (e.g. from the NavBar Resolve button) */
  resolveClickTrigger?: number;
  // Resolution
  resolutionData: ResolutionData | null;
  /** Immediate resolve response, until the case query returns the persisted delivery state. */
  resolutionEmailOutcome?: { status: "claimed" | "sent" | "failed" | "unknown"; error?: string | null };
  resolutionPrefill: Partial<ResolutionData> | null;
  onConfirmResolution: (data: ConfirmedResolutionData) => void | Promise<void>;
  onClearPrefill: () => void;
  onReopenCase: () => void;
  onMarkClosed: () => void;
  onCrmChange: (refs: CrmRefs) => void;
  fieldEdits: CaseFieldEdits;
  onFieldChange: (edits: CaseFieldEdits) => void;
  onSummarySave?: (field: "aiSummary" | "latestUpdate", value: string) => Promise<void>;
  resolutionDraft?: ResolutionDraft | null;
  onResolutionDraftChange?: (draft: ResolutionDraft) => void;
  onResolutionDraftSave?: (draft: { summary: string; steps: string[]; expectedRevision: number | null }) => Promise<void>;
  /** Reset Next Action By to the stage-rule default, clearing any manual override. */
  onResetNextActionBy?: () => void;
  /** LLM-generated status summary of the most recent email — refreshed in the background. */
  latestUpdate?: string;
}

function nowTs() {
  return new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}

export function CaseWorkspace({
  caseData,
  onReturnToCustomerLookup,
  onOpenCustomerRecord,
  crm,
  status,
  priority,
  onStatusChange,
  onPriorityChange,
  internalDependency,
  onMarkDependencyResolved,
  logEntries,
  onAddLogEntry,
  emailMessages,
  emailMessagesLoading,
  emailMessagesError,
  onRetryEmailMessages,
  onSendAndLog,
  onMarkEmailRead,
  centerEmailComposerRef,
  centerComposerTrigger,
  emailTabTrigger,
  onEmailComposeAction,
  onEmailAfterSend,
  onFindInKb,
  onOpenEmailPane,
  onOpenTeamsPane,
  onOpenToolsPane,
  pinnedArticles,
  onDismissPinnedArticle,
  onClearPinnedArticles,
  onOwnerChange,
  owner,
  assignedTo,
  onAssignedToChange,
  attachEmailTrigger,
  resolveClickTrigger,
  resolutionData,
  resolutionEmailOutcome,
  resolutionPrefill,
  onConfirmResolution,
  onClearPrefill,
  onReopenCase,
  onMarkClosed,
  onCrmChange,
  fieldEdits,
  onFieldChange,
  onSummarySave = async () => { throw new Error("Summary editing is unavailable."); },
  resolutionDraft,
  onResolutionDraftChange,
  onResolutionDraftSave,
  onResetNextActionBy,
  latestUpdate,
}: Props) {
  const configQuery = useGetServerConfig({ query: { queryKey: getGetServerConfigQueryKey(), staleTime: 5 * 60_000, retry: false } });
  const sharedMailboxConfigured = configQuery.data?.sharedMailboxConfigured ?? false;

  const [showResolve,      setShowResolve]      = useState(false);
  const [showInboxBrowser, setShowInboxBrowser] = useState(false);
  const [activeTab,        setActiveTab]        = useState("summary");
  const [emailViewTrigger, setEmailViewTrigger] = useState(0);
  const [slaSeconds,       setSlaSeconds]       = useState(caseData?.slaSecondsRemaining ?? 0);
  const [highlightEmailId, setHighlightEmailId] = useState<string | undefined>(undefined);
  const workspaceContentRef = useRef<HTMLDivElement>(null);

  const resetEmailView = useCallback(() => {
    setShowInboxBrowser(false);
    setEmailViewTrigger(trigger => trigger + 1);
    workspaceContentRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  // Reset on case switch
  useEffect(() => {
    if (!caseData) return;
    setSlaSeconds(caseData.slaSecondsRemaining);
    setShowResolve(false);
    setShowInboxBrowser(false);
    setActiveTab("summary");
    setHighlightEmailId(undefined);
  }, [caseData?.id]);

  // Auto-open resolution panel when KB prefill arrives
  useEffect(() => {
    if (resolutionPrefill) setShowResolve(true);
  }, [resolutionPrefill]);

  // Open resolution panel when triggered from NavBar Resolve button
  useEffect(() => {
    if (!resolveClickTrigger || resolveClickTrigger <= 0) return;
    setShowResolve(true);
  }, [resolveClickTrigger]);

  // Switch to email tab when triggered externally (e.g. NavBar email badge)
  useEffect(() => {
    if (emailTabTrigger && emailTabTrigger > 0) {
      setActiveTab("email");
      resetEmailView();
      onMarkEmailRead();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emailTabTrigger]);

  // Open the inline attach-email browser when triggered from the right-pane compose
  useEffect(() => {
    if (!attachEmailTrigger || attachEmailTrigger <= 0) return;
    setShowInboxBrowser(true);
    setActiveTab("email");
  }, [attachEmailTrigger]);

  // Cmd+K / Ctrl+K global shortcut opens/toggles the KB pane (only when a case is open)
  useEffect(() => {
    if (!caseData) return;
    function handle(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        onFindInKb();
      }
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseData?.id, onFindInKb]);

  // SLA countdown (pause when closed or pending).
  // 10s tick is plenty of resolution for an hours-scale display; 1s caused
  // 60 unnecessary re-renders per minute per open case.
  useEffect(() => {
    if (!caseData || status === "Closed" || status === "Pending Resolution") return;
    const interval = setInterval(() => setSlaSeconds(s => Math.max(s - 10, 0)), 10_000);
    return () => clearInterval(interval);
  }, [caseData?.id, status]);

  if (!caseData) {
    return (
      <div className="flex-1 basis-0 min-w-0 bg-white h-[calc(100vh-56px)] flex items-center justify-center text-muted-foreground relative">
        <div className="text-center space-y-2">
          <div className="text-4xl">📋</div>
          <div className="text-sm font-medium">Select a case to get started</div>
        </div>
      </div>
    );
  }

  const isClosed = status === "Closed";
  const isPending = status === "Pending Resolution";
  const persistedEmailState = caseData as Case & {
    resolutionEmailStatus?: "claimed" | "sent" | "failed" | "unknown" | null;
    resolutionEmailError?: string | null;
  };
  const emailWasRequested = Boolean(resolutionData?.sendEmail ?? caseData.resolutionData?.sendEmail);
  // An immediate mutation result takes precedence over the pre-refetch case.
  // App clears this overlay as soon as a server case includes delivery status.
  const emailStatus = resolutionEmailOutcome?.status ?? persistedEmailState.resolutionEmailStatus ?? "unknown";
  const category = fieldEdits.category ?? caseData.category;
  const nextActionBy = fieldEdits.nextActionBy ?? caseData.nextActionBy;

  const openWorkspaceTab = (tab: string) => {
    setActiveTab(tab);
    if (tab === "email") {
      resetEmailView();
      onMarkEmailRead();
    }
  };

  const TAB_TRIGGER =
    "group relative flex shrink-0 items-center justify-center gap-1.5 border-b-2 border-transparent px-2.5 py-2 text-[11px] font-bold leading-tight text-[#77839A] transition-colors hover:text-[#33415c] data-[state=active]:border-[#3478F6] data-[state=active]:text-[#245BC1]";

  return (
    <div className="td-case-workspace flex-1 basis-0 min-w-0 bg-white h-[calc(100vh-56px)] flex flex-col relative border-r border-[#E5E5EA]"
      data-testid="case-details-scroll"
      ref={isOutlookWorkspace() ? workspaceContentRef : undefined}
      style={isOutlookWorkspace() ? { height: "100%", minHeight: 0, display: "block", overflowY: "auto" } : undefined}>
      <div className="case-mobile-toolbar">
        <span className="truncate font-mono text-[10px] font-bold tracking-wide text-[#3478f6]">{caseData.id}</span>
        {/* Outlook's header menu already offers Knowledge Base and Resolve; desktop keeps Tools. */}
        {!isOutlookWorkspace() && <button type="button" onClick={onOpenToolsPane} className="inline-flex items-center gap-1 rounded-md border border-[#cbd7eb] bg-white px-3 py-1.5 text-[11px] font-bold text-[#245bc1]" data-testid="button-open-case-tools">
          <Mail className="h-3.5 w-3.5" /> Tools
        </button>}
      </div>
      {onReturnToCustomerLookup && (
        <div className="flex shrink-0 items-center border-b border-[#D8E4F8] bg-[#F8FAFF] px-6 py-2">
          <button
            type="button"
            onClick={onReturnToCustomerLookup}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 focus:outline-none focus:ring-2 focus:ring-primary/30"
            data-testid="button-return-customer-lookup"
          >
            <ArrowLeft className="h-4 w-4" />
            Return to Customer Lookup
          </button>
        </div>
      )}
      <AnimatePresence>
        {isClosed && (
          <CaseClosedView
            key={`closed-banner-${caseData.id}`}
            caseData={caseData}
            resolution={resolutionData}
            onReopen={() => {
              onReopenCase();
              onAddLogEntry({
                id: `reopen-${Date.now()}`,
                type: "status_change",
                actor: "J. Martinez",
                timestamp: `Today ${nowTs()}`,
                description: "Case reopened by agent. Status set to In Progress.",
              });
            }}
          />
        )}
      </AnimatePresence>
      <CaseHeader
        caseData={caseData}
        crm={crm}
        onCrmChange={onCrmChange}
        onOpenCustomerRecord={onOpenCustomerRecord}
        logEntries={logEntries}
        priority={priority}
        status={status}
        slaSeconds={slaSeconds}
        onPriorityChange={onPriorityChange}
        onStatusChange={onStatusChange}
        category={category}
        onCategoryChange={value => onFieldChange({ category: value })}
        nextActionBy={nextActionBy}
        onNextActionByChange={value => onFieldChange({ nextActionBy: value })}
        nextActionByIsManual={fieldEdits.nextActionByIsManual}
        onResetNextActionBy={onResetNextActionBy}
        onOwnerChange={onOwnerChange}
        owner={owner}
        assignedTo={assignedTo}
        onAssignedToChange={onAssignedToChange}
        externalContacts={getContactsForAccount(crm, caseData.accountId)
          .filter(contact =>
            contact.id === caseData.contactId || contact.name === caseData.contact,
          )
          .map(contact => ({ name: contact.name }))}
        onOpenEmailPane={onOpenEmailPane}
        onOpenTeamsPane={onOpenTeamsPane}
        onFindInKb={() => onFindInKb()}
        onOpenResolution={() => setShowResolve(true)}
      />

      {/* Banners */}
      <AnimatePresence>
        {internalDependency && !isClosed && (
          <motion.div key="dep-banner"
            initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }}
          >
            <InternalDependencyBanner dependency={internalDependency} onMarkResolved={onMarkDependencyResolved} />
          </motion.div>
        )}

        {isPending && (
          <motion.div key="pending-banner"
            initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }}
          >
            <div
              className="mx-6 my-2 flex items-center justify-between gap-3 bg-[#F0FFF4] border border-[#34C759]/40 rounded-lg px-4 py-2.5 shrink-0"
              data-testid="banner-pending-resolution"
            >
              <div className="flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-[#34C759] shrink-0" />
                <span className="text-sm font-semibold text-[#1A7F37]">Pending Resolution</span>
                <span className="text-xs font-semibold bg-[#34C759]/15 text-[#1A7F37] border border-[#34C759]/30 px-2 py-0.5 rounded-full">
                  Closes after 7 days without activity
                </span>
              </div>
              <button
                onClick={onMarkClosed}
                data-testid="btn-close-case-now"
                className="text-xs font-semibold text-[#1A7F37] border border-[#34C759]/50 rounded-full px-3 py-1 hover:bg-[#34C759] hover:text-white hover:border-[#34C759] transition-colors"
              >
                Close Now
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {emailWasRequested && (
        <div
          role="status"
          aria-live="polite"
          data-testid="resolution-email-status"
          data-status={emailStatus}
          className={`relative z-[21] mx-4 sm:mx-6 my-2 rounded-lg border px-3.5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-sm ${
            emailStatus === "sent" ? "border-[#B9DFC6] bg-[#F0FFF4] text-[#1A6737]" :
            emailStatus === "failed" ? "border-[#EACAA8] bg-[#FFF8ED] text-[#865200]" :
            "border-[#CDD9EB] bg-[#F3F7FF] text-[#25477A]"
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {emailStatus === "sent" ? <CircleCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" /> :
              emailStatus === "failed" ? <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" /> :
                <CircleHelp className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />}
            <div>
              <p className="font-semibold">
                {emailStatus === "sent" ? "Customer email sent" :
                  emailStatus === "failed" ? "Resolution saved; customer email not sent" :
                    "Resolution saved; email delivery not confirmed"}
              </p>
              {emailStatus !== "sent" && <p className="text-xs mt-0.5">
                {emailStatus === "failed"
                  ? "Review the message and recipient again before an explicit retry, or contact the customer manually."
                  : "Do not retry automatically. Check shared Sent Items or support before any resend."}
              </p>}
            </div>
          </div>
          {emailStatus === "failed" && !isClosed && (
            <div className="flex gap-2 shrink-0 pl-6 sm:pl-0">
              <button type="button" data-testid="btn-review-resolution-email-retry"
                onClick={() => setShowResolve(true)}
                className="rounded-md border border-[#D9AA73] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#FFEBCF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                Review and retry
              </button>
              <button type="button" data-testid="btn-open-resolution-emails"
                onClick={() => { setActiveTab("email"); resetEmailView(); }}
                className="rounded-md border border-[#D9AA73] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#FFEBCF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                Open emails
              </button>
            </div>
          )}
        </div>
      )}

      <Tabs
        value={activeTab}
        onValueChange={openWorkspaceTab}
        className="flex-1 flex flex-col overflow-hidden w-full"
        style={isOutlookWorkspace() ? { flex: "none", overflow: "visible" } : undefined}
      >
        <div className="flex min-w-0 shrink-0 items-end border-b border-[#cbd7eb] bg-white px-3 pt-2">
          <TabsList className="td-case-tabs flex min-w-0 flex-1 items-end gap-1 overflow-x-auto border-0 bg-transparent h-auto p-0 justify-start">
            <TabsTrigger value="summary" className={TAB_TRIGGER} data-testid="tab-summary" title="Summary">
              <Activity className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Overview</span>
            </TabsTrigger>
            <TabsTrigger value="log" className={TAB_TRIGGER} data-testid="tab-log" title="Case Log / Activity" aria-label="Case Log / Activity">
              <ListChecks className="h-3.5 w-3.5 shrink-0" />
              <span className="td-tab-label-full truncate">Case Log / Activity</span>
              <span className="td-tab-label-compact hidden">Case Activity</span>
            </TabsTrigger>
            <TabsTrigger value="attachments" className={TAB_TRIGGER} data-testid="tab-attachments" title="Attachments">
              <Paperclip className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Attachments</span>
            </TabsTrigger>
          </TabsList>
        </div>

        <div ref={isOutlookWorkspace() ? undefined : workspaceContentRef} className="flex-1 overflow-y-auto"
          style={isOutlookWorkspace() ? { flex: "none", overflow: "visible" } : undefined}>
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.12 }}
            >
              <TabsContent value="summary" className="m-0 border-none outline-none">
                <SummaryTab
                  caseData={caseData}
                  fieldEdits={fieldEdits}
                  onSummarySave={onSummarySave}
                  latestEmail={emailMessages[emailMessages.length - 1]}
                  latestUpdate={latestUpdate}
                  resolutionDraft={resolutionDraft}
                  confirmedResolution={resolutionData}
                  onResolutionDraftSave={onResolutionDraftSave}
                  isClosed={isClosed}
                  onFindInKb={() => onFindInKb()}
                  emailMessages={emailMessages}
                  emailMessagesLoading={emailMessagesLoading}
                  emailMessagesError={emailMessagesError}
                  onRetryEmailMessages={onRetryEmailMessages}
                  onEmailComposeAction={onEmailComposeAction}
                />
              </TabsContent>
              <TabsContent value="log"         className="m-0 border-none outline-none"><LogTab entries={logEntries} onAddEntry={onAddLogEntry} onEmailLinkClick={emailId => { setHighlightEmailId(emailId); setShowInboxBrowser(false); setActiveTab("email"); }} /></TabsContent>
              <TabsContent value="email"       className="m-0 border-none outline-none">
                {!LEGACY_COMMUNICATION_UI ? (
                  <div className="h-[65vh] min-h-0">
                    <CaseEmailRail caseId={caseData.id} messages={emailMessages} onCompose={() => {}} onOpenThread={() => {}} />
                  </div>
                ) : showInboxBrowser ? (
                  <div className="h-[calc(100vh-56px-theme(spacing.10)-theme(spacing.14))] overflow-hidden">
                    <InboxBrowserModal
                      inline
                      open
                      caseId={caseData.id}
                      sharedMailboxConfigured={sharedMailboxConfigured}
                      onClose={() => setShowInboxBrowser(false)}
                      onAttached={() => { /* cache invalidation handled inside */ }}
                    />
                  </div>
                ) : (
                  <EmailTab
                    ref={centerEmailComposerRef}
                    caseData={caseData}
                    crm={crm}
                    messages={emailMessages}
                    onSendAndLog={onSendAndLog}
                    onMarkRead={onMarkEmailRead}
                    openTrigger={centerComposerTrigger}
                    onOpenInboxBrowser={() => { setShowInboxBrowser(true); setActiveTab("email"); }}
                    resetViewTrigger={emailViewTrigger}
                    highlightEmailId={highlightEmailId}
                    onComposeAction={onEmailComposeAction}
                    onAfterSend={onEmailAfterSend}
                  />
                )}
              </TabsContent>
              <TabsContent value="attachments" className="m-0 border-none outline-none">
                <AttachmentsTab caseId={caseData.id} emailMessages={emailMessages} />
              </TabsContent>
            </motion.div>
          </AnimatePresence>
        </div>
      </Tabs>

      {/* Pinned KB article strip — docked at the bottom of the workspace */}
      <AnimatePresence>
        {pinnedArticles.length > 0 && !isClosed && (
          <motion.div
            key="pinned-strip"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
          >
            <PinnedArticleStrip
              articles={pinnedArticles}
              onDismiss={onDismissPinnedArticle}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Resolution panel (right-side slide-in) */}
      <AnimatePresence>
        {showResolve && !isClosed && (
          <ResolutionPanel
            key={`resolution-panel-${caseData.id}`}
            caseData={caseData}
             prefill={resolutionPrefill ?? (emailStatus === "failed" ? resolutionData ?? undefined : undefined)}
            persistedDraft={resolutionDraft}
            onDraftChange={onResolutionDraftChange}
            readOnly={isClosed}
             onConfirm={async data => {
               await onConfirmResolution(data);
              onClearPrefill();
              setShowResolve(false);
              onClearPinnedArticles();
            }}
            onClose={() => {
              onClearPrefill();
              setShowResolve(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Inbox browser is now rendered inline inside the Email tab, not as a floating modal */}
    </div>
  );
}
