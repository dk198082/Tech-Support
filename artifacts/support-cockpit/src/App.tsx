import { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { toast } from "sonner";
import { runWithComposeGuard } from "./lib/compose-guard";
import { getCaseLanding } from "./lib/case-landing";
import { getOutlookSelection, isOutlookWorkspace, outlookWorkspacePath, requestOutlookLargerView } from "./lib/outlook-workspace";
import { useSessionKey } from "./hooks/use-session-key";
import { clearPendingResume, peekPendingResume, subscribeDraftResume, type DraftResumeRequest } from "./lib/draft-resume";
import type { DraftSummary } from "./lib/email-workspace-api";
import { emailHistoryThrough } from "./lib/email-content";
import { NavBar } from "./components/NavBar";
import { MicrosoftConnectionBanner } from "./components/MicrosoftAccountStatus";
import { NewCaseModal } from "./components/NewCaseModal";
import type { SlaNotification, NotificationSeverity } from "./lib/notifications";
import { SLA_TARGETS, parseStoredTs as parseSlaTs } from "./lib/sla-config";
import { MyCasesList } from "./components/MyCasesList";
import { HomeScreen } from "./components/HomeScreen";
import { CaseWorkspace } from "./components/CaseWorkspace";
import type { ConfirmedResolutionData } from "./components/ResolutionPanel";
import { ContextPanel } from "./components/ContextPanel";
import type { AssignmentRecipient } from "./components/RecipientAssignmentDialog";
import { TriageInboxPanel, fetchPersonalTriageChanges, fetchSupportTriage } from "./components/TriageInboxPanel";
import { AccountsReport } from "./components/AccountsReport";
import type { TriageShortcutRequest } from "./components/TriageInboxPanel";
import type { PersonalInboxData, TriageItem } from "./components/TriageInboxPanel";
import {
  Case, EmailMessage, LogEntry, Status, Priority, EmailComposeAction, EmailComposeDraft,
  InternalDependency, ResolutionData, ResolutionDraft, KBEntry, CrmRefs, CaseFieldEdits, KnowledgeBaseEmailAttachment,
} from "./lib/types";
import { CrmData, getAccount, getAsset, getContact, resolveCase } from "./lib/crm";
import type { CrmAccount, CrmContact, CrmAsset } from "./lib/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";

const KB_QUERY_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have",
  "in", "is", "it", "of", "on", "or", "that", "the", "their", "this", "to",
  "was", "with", "customer", "email", "indicates", "requires", "immediate",
  "forwarded", "internally", "case", "creation", "support", "urgent",
  "experiencing",
]);

function issueQueryFromCase(caseData: Case | undefined): string {
  if (!caseData) return "";
  const summary = (caseData.aiSummary || caseData.description || "").trim();
  if (!summary) return "";

  // Prefer the sentence that describes the problem, rather than workflow
  // narration such as "the email was forwarded for case creation".
  const sentences = summary.split(/[.!?]+/).map(sentence => sentence.trim()).filter(Boolean);
  const issueSentence =
    sentences.find(sentence => /\b(issue|problem|error|failure|stoppage|stopped|unable|fails?|not working)\b/i.test(sentence))
    ?? sentences[0]
    ?? summary;
  const keywords = issueSentence.match(/[A-Za-z0-9][A-Za-z0-9-]*/g)
    ?.filter(word => !KB_QUERY_STOP_WORDS.has(word.toLowerCase()))
    .filter((word, index, words) => words.findIndex(candidate => candidate.toLowerCase() === word.toLowerCase()) === index)
    .slice(0, 8);
  return keywords?.join(" ") || issueSentence;
}
import {
  useListEmailMessages,
  useMarkEmailMessagesRead,
  useGetGraphStatus,
  useGetCase,
  useSaveKbArticle,
  useUpdateCase,
  summariseLatestCaseUpdate,
  useRecordCaseResolution,
  useGetCaseLog,
  useCreateCaseLog,
  useListQuickSteps,
  getListEmailMessagesQueryKey,
  getGetGraphStatusQueryKey,
  getGetCaseQueryKey,
  getListCrmAccountsQueryKey,
  getListCrmContactsQueryKey,
  getListCrmAssetsQueryKey,
  getGetCrmSourceQueryKey,
  getListKbArticlesQueryKey,
  getGetCaseLogQueryKey,
  getListCasesQueryKey,
} from "@workspace/api-client-react";
import type { CrmSourceInfo } from "@workspace/api-client-react";
import {
  KB_QUEUE_STALE_MS,
  getKbQueue,
  enqueueKbArticle as enqueueKbArticleToStorage,
  dequeueKbArticle as dequeueKbArticleFromStorage,
  migrateSessionStorageQueue,
  type QueuedKBArticle,
} from "./lib/kbQueue";
import { QuickStepsSettingsDialog } from "./components/QuickStepsSettingsDialog";
import { useQuickStepActionRecorder } from "./hooks/useQuickStepActionRecorder";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";
import type { QuickStep } from "@workspace/api-client-react";
export type { QueuedKBArticle } from "./lib/kbQueue";
import { loadNotifications, saveNotifications } from "./lib/notifications";
import { resolveEmailRecipientKind } from "./lib/email-recipient";
import {
  personalTriageChangesQueryKey,
  personalTriageQueryKey,
  useClearPreviousPersonalInboxCache,
} from "./lib/personalInboxCache";
import {
  fetchMailboxFolders,
  type MailboxFoldersResponse,
} from "./lib/mailbox-api";

/* ─── seeders ─────────────────────────────────────────────── */
import { Dashboard } from "./pages/Dashboard";
import { useLocation } from "wouter";
function seedLogs(cases: Case[]):      Record<string, LogEntry[]>      { return Object.fromEntries(cases.map(c => [c.id, [...(c.log ?? [])]])); }
function seedStatuses(cases: Case[]):  Record<string, Status>          { return Object.fromEntries(cases.map(c => [c.id, c.status])); }
function seedPriorities(cases: Case[]):Record<string, Priority>        { return Object.fromEntries(cases.map(c => [c.id, c.priority])); }
function seedNull<T>(cases: Case[]):   Record<string, T | null>        { return Object.fromEntries(cases.map(c => [c.id, null])); }

function nowTs() {
  return new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}
function nowStr() {
  return new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/* ─── Next Action By stage helpers ────────────────────────── */
function pad2(n: number): string { return String(n).padStart(2, "0"); }

/** Format a Date as a datetime-local input value (YYYY-MM-DDTHH:mm). */
function toDatetimeLocal(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Return the default Next Action By datetime-local string for a given status,
 * or null if the status has no automatic rule (field should not be touched).
 *
 * Stage rules:
 *   New/Unassigned        → null (no rule — case not yet active)
 *   In Progress           → SLA deadline (actively working; SLA is the next hard deadline)
 *   Solution Identified   → null (milestone event; no prescribed follow-up window)
 *   Pending Resolution    → +7 calendar days (existing auto-close window)
 *   Closed                → "" (clear the field)
 */
function stageNextActionBy(status: Status, slaSecondsRemaining: number): string | null {
  const now = new Date();
  switch (status) {
    case "In Progress":
      return toDatetimeLocal(new Date(now.getTime() + slaSecondsRemaining * 1000));
    case "Pending Resolution": {
      const d = new Date(now);
      d.setDate(d.getDate() + 7);
      return toDatetimeLocal(d);
    }
    case "Closed":
      return "";
    default:
      return null;
  }
}

/* ─── App ─────────────────────────────────────────────── */
function App({
  cases: baseCases,
  crm,
  crmSource,
  agentId,
  agentName,
  agentIdentity,
  onLogout,
}: {
  cases: Case[];
  crm: CrmData;
  crmSource?: CrmSourceInfo;
  agentId: string;
  agentName: string;
  /** Canonical Entra email for matching CRM case ownership and assignments. */
  agentIdentity?: string;
  onLogout: () => void;
}) {

  const [location, navigateRoute] = useLocation();
  const navigate = useCallback<typeof navigateRoute>((path, options) =>
    options === undefined
      ? navigateRoute(typeof path === "string" ? outlookWorkspacePath(path) : path)
      : navigateRoute(typeof path === "string" ? outlookWorkspacePath(path) : path, options), [navigateRoute]);
  const isDashboard = location.replace(/\/+$/, "") === "/dashboard";
  const isAccountsReport = location.replace(/\/+$/, "") === "/accounts";
  const [showTriageInbox,  setShowTriageInbox]  = useState(false);
  const [showPersonalInbox, setShowPersonalInbox] = useState(false);
  const [showNewCase,      setShowNewCase]      = useState(false);
  const [triageShortcutRequest, setTriageShortcutRequest] = useState<TriageShortcutRequest | null>(null);
  const shortcutNonceRef = useRef(0);
  const [newCasePrefill,   setNewCasePrefill]   = useState<{
    account?: CrmAccount; contact?: CrmContact; asset?: CrmAsset;
  } | null>(null);
  const [localCases,    setLocalCases]    = useState<Case[]>([]);
  const landingSearch = isOutlookWorkspace()
    ? `?caseId=${encodeURIComponent(getOutlookSelection() ?? "")}`
    : window.location.search;
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(() =>
    getCaseLanding(landingSearch, baseCases).selectedCaseId);
  /** Landing view: "home" = home screen (stats + inbox); "cockpit" = case queue + workspace. */
  const [view, setView] = useState<"home" | "cockpit">(() =>
    getCaseLanding(landingSearch, baseCases).view);
  /** Incremented when Home opens a case so both side panes start collapsed. */
  const [caseOpenCollapseSignal, setCaseOpenCollapseSignal] = useState(() => isOutlookWorkspace() ? 1 : 0);
  /** Set only when "Open Full Case" was used from Customer Lookup. */
  const [canReturnToCustomerLookup, setCanReturnToCustomerLookup] = useState(false);
  const [customerLookupTargetAccountId, setCustomerLookupTargetAccountId] = useState<string | null>(null);
  const [customerLookupOriginCaseId, setCustomerLookupOriginCaseId] = useState<string | null>(null);

  const [showQuickStepsSettings, setShowQuickStepsSettings] = useState(false);
  const {
    isRecording: isRecordingQuickStep,
    startRecording: startQuickStepRecording,
    recordAction: recordQuickStepAction,
    cancelRecording: cancelQuickStepRecording,
  } = useQuickStepActionRecorder();

  // Reset the selected case whenever the case set changes (seed↔csv↔live switches).
  const firstCaseId = baseCases[0]?.id ?? null;
  useEffect(() => {
    setSelectedCaseId(getCaseLanding(landingSearch, baseCases).selectedCaseId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstCaseId]);
  const queryClient = useQueryClient();

  const [logEntries,      setLogEntries]       = useState<Record<string, LogEntry[]>>(() => seedLogs(baseCases));
  const [statuses,        setStatuses]         = useState<Record<string, Status>>(() => seedStatuses(baseCases));
  useEffect(() => {
    setStatuses(previous => {
      const next = { ...previous };
      let changed = false;
      for (const c of baseCases) {
        if (previous[c.id] === "Pending Resolution" && c.status === "Closed") {
          next[c.id] = "Closed";
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [baseCases]);
  const [priorities,      setPriorities]       = useState<Record<string, Priority>>(() => seedPriorities(baseCases));
  const [internalDeps,    setInternalDeps]     = useState<Record<string, InternalDependency | null>>(() => seedNull(baseCases));
  const [resolutions,     setResolutions]      = useState<Record<string, ResolutionData | null>>({});
  const [resolutionEmailOutcomes, setResolutionEmailOutcomes] = useState<Record<string, { status: "claimed" | "sent" | "failed" | "unknown" }>>({});
  useEffect(() => {
    setResolutionEmailOutcomes(previous => {
      let changed = false;
      const next = { ...previous };
      for (const updatedCase of baseCases) {
        const persistedStatus = (updatedCase as Case & { resolutionEmailStatus?: string | null }).resolutionEmailStatus;
        if (persistedStatus != null && next[updatedCase.id]) {
          delete next[updatedCase.id];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [baseCases]);
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, ResolutionDraft | null>>({});
  const [resPrefills,     setResPrefills]      = useState<Record<string, Partial<ResolutionData> | null>>(() => seedNull(baseCases));
  const [assignments,     setAssignments]      = useState<Record<string, string>>(() =>
    Object.fromEntries(baseCases.map(c => [c.id, c.assignedTo]))
  );
  const [owners,          setOwners]          = useState<Record<string, string>>(() =>
    Object.fromEntries(baseCases.map(c => [c.id, c.owner]))
  );

  const saveKbMutation = useSaveKbArticle({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListKbArticlesQueryKey() });
      },
    },
  });

  // Fire-and-forget mutations that sync cockpit state to the server-side case
  // store so the supervisor dashboard always reflects the live queue.
  const updateCaseMutation       = useUpdateCase();
  const recordResolutionMutation = useRecordCaseResolution();
  const createLogMutation        = useCreateCaseLog();

  /* ── KB queue React state (mirrors sessionStorage) ───── */
  const [kbQueue, setKbQueue_] = useState<QueuedKBArticle[]>(() => getKbQueue());
  const [kbLastAttempted, setKbLastAttempted] = useState<Record<string, string>>({});

  const enqueueKbArticle = useCallback((article: QueuedKBArticle) => {
    enqueueKbArticleToStorage(article);
    setKbQueue_(getKbQueue());
  }, []);

  const dequeueKbArticle = useCallback((caseId: string) => {
    dequeueKbArticleFromStorage(caseId);
    setKbQueue_(getKbQueue());
  }, []);

  const handleRetryKbQueue = useCallback(() => {
    const queue = getKbQueue();
    if (queue.length === 0) return;
    queue.forEach(article => {
      saveKbMutation.mutate(
        { data: article },
        {
          onSuccess: () => {
            dequeueKbArticleFromStorage(article.caseId);
            setKbQueue_(getKbQueue());
            queryClient.invalidateQueries({ queryKey: getListKbArticlesQueryKey() });
            toast.success(`Queued KB article for "${article.caseTitle}" saved successfully`);
          },
          onError: (err) => {
            const message = err instanceof Error ? err.message : "KB unavailable";
            const ts = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
            setKbLastAttempted(prev => ({ ...prev, [article.caseId]: ts }));
            toast.warning(`Queued KB article for "${article.caseTitle}" still could not be saved`, {
              description: message,
              duration: 8000,
            });
          },
        },
      );
    });
  }, [saveKbMutation, queryClient]);

  // Per-case LLM latest-update text — refreshed in background when email thread changes.
  const [latestUpdateMap, setLatestUpdateMap] = useState<Record<string, string>>({});
  // Tracks the last email ID that was summarised per case to avoid duplicate calls.
  const lastSummarisedEmailIdRef = useRef<Record<string, string>>({});

  const [crmRefs, setCrmRefs] = useState<Record<string, CrmRefs>>({});
  const [fieldEdits, setFieldEdits] = useState<Record<string, CaseFieldEdits>>(() => {
    try {
      const raw = localStorage.getItem("cockpit:fieldEdits");
      if (raw) return JSON.parse(raw) as Record<string, CaseFieldEdits>;
    } catch { /* ignore */ }
    return {};
  });

  useEffect(() => {
    try {
      localStorage.setItem("cockpit:fieldEdits", JSON.stringify(fieldEdits));
    } catch { /* ignore */ }
  }, [fieldEdits]);

  /* ── notifications ──────────────────────────────────────── */
  const [notifications, setNotifications] = useState<SlaNotification[]>(() => loadNotifications());

  // Live SLA seconds per case (for threshold crossing detection)
  const slaLiveRef = useRef<Record<string, number>>(
    Object.fromEntries(baseCases.map(c => [c.id, c.slaSecondsRemaining]))
  );

  // Cases already notified this session — seeded from sessionStorage to avoid
  // re-alerting for alerts already shown before an HMR reload.
  const notifiedCasesRef = useRef<Set<string>>(
    new Set(loadNotifications().filter(n => !n.id.startsWith("sla-si-") && !n.id.startsWith("sla-res-")).map(n => n.caseId))
  );
  // Separate dedup refs for the two new SLA types
  const notifiedSIRef = useRef<Set<string>>(
    new Set(loadNotifications().filter(n => n.id.startsWith("sla-si-")).map(n => n.caseId))
  );
  const notifiedResRef = useRef<Set<string>>(
    new Set(loadNotifications().filter(n => n.id.startsWith("sla-res-")).map(n => n.caseId))
  );

  // Persist notifications whenever they change
  useEffect(() => {
    saveNotifications(notifications);
  }, [notifications]);

  // SLA tick: check for threshold crossings once per second across all three SLA clocks
  useEffect(() => {
    const FR_THRESHOLD  = 30 * 60;       // 30 min — first response
    const SI_THRESHOLD  = 30 * 60;       // 30 min — solution identified
    const RES_THRESHOLD = 24 * 60 * 60;  // 24 h  — resolution

    const interval = setInterval(() => {
      const now = Date.now();
      baseCases.forEach(c => {
        const st = statuses[c.id] ?? c.status;
        const severity: NotificationSeverity =
          c.priority === "CRITICAL" || c.priority === "HIGH" ? "critical" : "warning";

        // ── First Response SLA ────────────────────────────────────────────
        if (st !== "Closed" && st !== "Pending Resolution") {
          const prev = slaLiveRef.current[c.id] ?? c.slaSecondsRemaining;
          const next = prev - 1;
          slaLiveRef.current[c.id] = next;

          if (prev > FR_THRESHOLD && next <= FR_THRESHOLD && !notifiedCasesRef.current.has(c.id)) {
            notifiedCasesRef.current.add(c.id);
            setNotifications(p => [{
              id: `sla-${c.id}-${now}`,
              caseId: c.id,
              caseTitle: c.title,
              message: "1st Response Target breach in < 30 minutes",
              severity,
              createdAt: new Date().toISOString(),
              isRead: false,
            }, ...p]);
          }
        }

        // ── Solution Identified SLA ───────────────────────────────────────
        const createdMs = parseSlaTs(c.createdAt)?.getTime() ?? null;
        if (!createdMs) return;

        if (!c.solutionIdentifiedAt && st !== "Closed") {
          const siDeadlineMs = createdMs + SLA_TARGETS[c.priority].solutionIdentified * 1_000;
          const siSecsLeft = Math.round((siDeadlineMs - now) / 1_000);
          if (siSecsLeft > 0 && siSecsLeft <= SI_THRESHOLD && !notifiedSIRef.current.has(c.id)) {
            notifiedSIRef.current.add(c.id);
            setNotifications(p => [{
              id: `sla-si-${c.id}-${now}`,
              caseId: c.id,
              caseTitle: c.title,
              message: "Solution ID Target breach in < 30 minutes",
              severity,
              createdAt: new Date().toISOString(),
              isRead: false,
            }, ...p]);
          }
        }

        // ── Resolution SLA ────────────────────────────────────────────────
        if (st !== "Closed") {
          const resDeadlineMs = createdMs + SLA_TARGETS[c.priority].resolution * 1_000;
          const resSecsLeft = Math.round((resDeadlineMs - now) / 1_000);
          if (resSecsLeft > 0 && resSecsLeft <= RES_THRESHOLD && !notifiedResRef.current.has(c.id)) {
            notifiedResRef.current.add(c.id);
            setNotifications(p => [{
              id: `sla-res-${c.id}-${now}`,
              caseId: c.id,
              caseTitle: c.title,
              message: "Resolution Target breach in < 24 hours",
              severity,
              createdAt: new Date().toISOString(),
              isRead: false,
            }, ...p]);
          }
        }
      });
    }, 1000);
    return () => clearInterval(interval);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseCases, statuses]);

  // Seed alerts on mount for cases already within threshold that have no saved alert yet
  useEffect(() => {
    const FR_THRESHOLD  = 30 * 60;
    const SI_THRESHOLD  = 30 * 60;
    const RES_THRESHOLD = 24 * 60 * 60;
    const now = Date.now();
    const toAdd: SlaNotification[] = [];

    baseCases.forEach(c => {
      const st = statuses[c.id] ?? c.status;
      const severity: NotificationSeverity =
        c.priority === "CRITICAL" || c.priority === "HIGH" ? "critical" : "warning";

      // First Response
      if (st !== "Closed" && st !== "Pending Resolution") {
        if (c.slaSecondsRemaining <= FR_THRESHOLD && c.slaSecondsRemaining > -3600 && !notifiedCasesRef.current.has(c.id)) {
          notifiedCasesRef.current.add(c.id);
          toAdd.push({
            id: `sla-${c.id}-init`,
            caseId: c.id,
            caseTitle: c.title,
            message: c.slaSecondsRemaining <= 0 ? "1st Response Target already breached" : "1st Response Target breach in < 30 minutes",
            severity,
            createdAt: new Date().toISOString(),
            isRead: false,
          });
        }
      }

      const createdMs = parseSlaTs(c.createdAt)?.getTime() ?? null;
      if (!createdMs) return;

      // Solution Identified
      if (!c.solutionIdentifiedAt && st !== "Closed") {
        const siSecsLeft = Math.round((createdMs + SLA_TARGETS[c.priority].solutionIdentified * 1_000 - now) / 1_000);
        if (siSecsLeft <= SI_THRESHOLD && siSecsLeft > -86_400 && !notifiedSIRef.current.has(c.id)) {
          notifiedSIRef.current.add(c.id);
          toAdd.push({
            id: `sla-si-${c.id}-init`,
            caseId: c.id,
            caseTitle: c.title,
            message: siSecsLeft <= 0 ? "Solution ID Target already breached" : "Solution ID Target breach in < 30 minutes",
            severity,
            createdAt: new Date().toISOString(),
            isRead: false,
          });
        }
      }

      // Resolution
      if (st !== "Closed") {
        const resSecsLeft = Math.round((createdMs + SLA_TARGETS[c.priority].resolution * 1_000 - now) / 1_000);
        if (resSecsLeft <= RES_THRESHOLD && resSecsLeft > -604_800 && !notifiedResRef.current.has(c.id)) {
          notifiedResRef.current.add(c.id);
          toAdd.push({
            id: `sla-res-${c.id}-init`,
            caseId: c.id,
            caseTitle: c.title,
            message: resSecsLeft <= 0 ? "Resolution Target already breached" : "Resolution Target breach in < 24 hours",
            severity,
            createdAt: new Date().toISOString(),
            isRead: false,
          });
        }
      }
    });

    if (toAdd.length > 0) {
      setNotifications(prev => {
        const existingIds = new Set(prev.map(n => n.id));
        const fresh = toAdd.filter(n => !existingIds.has(n.id));
        return fresh.length > 0 ? [...fresh, ...prev] : prev;
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDismissNotification = useCallback((id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
  }, []);

  const handleMarkAllRead = useCallback(() => {
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
  }, []);

  // Mark a notification as read when the agent navigates to that case
  const handleSelectCaseFromNotification = useCallback((caseId: string) => {
    navigate("/");
    setSelectedCaseId(caseId);
    setView("cockpit");
    setNotifications(prev => prev.map(n => n.caseId === caseId ? { ...n, isRead: true } : n));
  }, [navigate]);

  /** Called when a case is created from the triage inbox — navigate to it. */
  const handleTriageCaseCreated = useCallback((newCaseId: string) => {
    setShowTriageInbox(false);
    setTriageShortcutRequest(null);
    setSelectedCaseId(newCaseId);
    setView("cockpit");
    // Invalidate only the case list and triage inbox — not the large CRM
    // datasets (accounts / contacts / assets) which are expensive to reload
    // and are unaffected by a new case being created from triage.
    void queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
    void queryClient.invalidateQueries({ queryKey: ["email-triage"] });
  }, [queryClient]);

  useEffect(() => {
    if (!isOutlookWorkspace()) return;
    const select = (event: Event) => {
      const id = getOutlookSelection();
      if (id === undefined) return;
      if ((event as CustomEvent<{ refresh?: boolean }>).detail?.refresh) {
        void queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
        if (id) {
          void queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) });
          void queryClient.invalidateQueries({ queryKey: getGetCaseLogQueryKey(id) });
          void queryClient.invalidateQueries({ queryKey: getListEmailMessagesQueryKey(id) });
        }
      }
      setSelectedCaseId(id);
      setView(id ? "cockpit" : "home");
      if (id) setCaseOpenCollapseSignal(signal => signal + 1);
      setShowTriageInbox(false);
      setShowPersonalInbox(false);
      navigate("/");
    };
    window.addEventListener("techdesk-workspace-selection", select);
    return () => window.removeEventListener("techdesk-workspace-selection", select);
  }, [navigate, queryClient]);

  const handlePersonalTriageCaseCreated = useCallback((newCaseId: string) => {
    setShowPersonalInbox(false);
    setTriageShortcutRequest(null);
    setSelectedCaseId(newCaseId);
    setView("cockpit");
    void queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
    void queryClient.invalidateQueries({ queryKey: personalTriageQueryKey(agentId) });
  }, [agentId, queryClient]);

  /** Open a case in the cockpit view (from home screen lists or the queue). */
  const handleOpenCase = useCallback((caseId: string, afterOpen?: () => void) => {
    runWithComposeGuard(() => {
      setCanReturnToCustomerLookup(false);
      navigate("/");
      setShowTriageInbox(false);
      setShowPersonalInbox(false);
      setSelectedCaseId(caseId);
      // These are one-shot commands for the currently mounted case workspace.
      // Clear them when Home opens a case so a previous Email/Teams/KB action
      // cannot replay while the new workspace is mounting.
      setTeamsOpenTrigger(0);
      setEmailTabTrigger(0);
      setResolveClickTrigger(0);
      setKbSearchTrigger(0);
      setKbInitialQuery("");
      setEmailOpenTrigger(0);
      setCaseOpenCollapseSignal(signal => signal + 1);
      setView("cockpit");
      afterOpen?.();
    });
  }, [navigate]);

  // Selecting a different case must not destroy a dirty draft.
  const guardedSelectCase = useCallback((id: string) => {
    runWithComposeGuard(() => setSelectedCaseId(id));
  }, []);

  const handleOpenCaseFromCustomerLookup = useCallback((caseId: string) => {
    handleOpenCase(caseId);
    setCanReturnToCustomerLookup(true);
  }, [handleOpenCase]);

  const handleReturnToCustomerLookup = useCallback(() => {
    runWithComposeGuard(() => {
      setCanReturnToCustomerLookup(false);
      navigate("/accounts");
    });
  }, [navigate]);

  /** Outlook returns to the selected email's case; desktop returns to Home. */
  const handleGoHome = useCallback(() => {
    runWithComposeGuard(() => {
      if (recordQuickStepAction({ type: "navigate", target: "home" })) return;
      setCanReturnToCustomerLookup(false);
      setCustomerLookupTargetAccountId(null);
      setCustomerLookupOriginCaseId(null);
      navigate("/");
      setShowTriageInbox(false);
      setShowPersonalInbox(false);
      setTriageShortcutRequest(null);
      const emailCaseId = isOutlookWorkspace() ? getOutlookSelection() : null;
      if (emailCaseId) {
        setSelectedCaseId(emailCaseId);
        setCaseOpenCollapseSignal(signal => signal + 1);
        setView("cockpit");
      } else {
        if (isOutlookWorkspace()) setSelectedCaseId(null);
        setView("home");
      }
    });
  }, [navigate, recordQuickStepAction]);

  const handleCloseAccountsReport = useCallback(() => {
    if (isOutlookWorkspace() || !customerLookupOriginCaseId) {
      handleGoHome();
      return;
    }
    setCanReturnToCustomerLookup(false);
    setCustomerLookupTargetAccountId(null);
    setSelectedCaseId(customerLookupOriginCaseId);
    setCustomerLookupOriginCaseId(null);
    setView("cockpit");
    navigate("/");
  }, [customerLookupOriginCaseId, handleGoHome, navigate]);

  const handleOpenTriage = useCallback(() => {
    if (!LEGACY_COMMUNICATION_UI) return;
    runWithComposeGuard(() => {
      if (recordQuickStepAction({ type: "navigate", target: "triage" })) return;
      navigate("/");
      setShowPersonalInbox(false);
      setTriageShortcutRequest(null);
      setShowTriageInbox(true);
    });
  }, [navigate, recordQuickStepAction]);

  const handleOpenPersonal = useCallback(() => {
    if (!LEGACY_COMMUNICATION_UI) return;
    runWithComposeGuard(() => {
      if (recordQuickStepAction({ type: "navigate", target: "personal" })) return;
      navigate("/");
      setShowTriageInbox(false);
      setTriageShortcutRequest(null);
      setShowPersonalInbox(true);
    });
  }, [navigate, recordQuickStepAction]);

  const handleOpenDashboard = useCallback(() => {
    runWithComposeGuard(() => {
      if (recordQuickStepAction({ type: "navigate", target: "dashboard" })) return;
      navigate("/dashboard");
      setShowTriageInbox(false);
      setShowPersonalInbox(false);
      setTriageShortcutRequest(null);
    });
  }, [navigate, recordQuickStepAction]);

  const handleOpenAccountsReport = useCallback(() => {
    runWithComposeGuard(() => {
      setCanReturnToCustomerLookup(false);
      setCustomerLookupTargetAccountId(null);
      setCustomerLookupOriginCaseId(null);
      navigate("/accounts");
      setShowTriageInbox(false);
      setShowPersonalInbox(false);
      setTriageShortcutRequest(null);
    });
  }, [navigate]);

  const handleOpenCustomerRecord = useCallback((accountId: string) => {
    runWithComposeGuard(() => {
      const account = getAccount(crm, accountId);
      if (!account) {
        toast.error("Customer record is no longer available.");
        return;
      }
      setCanReturnToCustomerLookup(false);
      setCustomerLookupTargetAccountId(account.id);
      setCustomerLookupOriginCaseId(selectedCaseId);
      setShowTriageInbox(false);
      setShowPersonalInbox(false);
      setTriageShortcutRequest(null);
      navigate("/accounts");
    });
  }, [crm, navigate, selectedCaseId]);

  /** Called by NewCaseModal when a case is successfully created. */
  const handleNewCase = useCallback((newCase: Case) => {
    setLocalCases(prev => [newCase, ...prev]);
    setLogEntries(prev => ({ ...prev, [newCase.id]: [] }));
    setStatuses(prev => ({ ...prev, [newCase.id]: newCase.status }));
    setPriorities(prev => ({ ...prev, [newCase.id]: newCase.priority }));
    setAssignments(prev => ({ ...prev, [newCase.id]: newCase.assignedTo }));
    setInternalDeps(prev => ({ ...prev, [newCase.id]: null }));
    setResolutions(prev => ({ ...prev, [newCase.id]: null }));
    setResPrefills(prev => ({ ...prev, [newCase.id]: null }));
    setSelectedCaseId(newCase.id);
    setView("cockpit");
  }, []);

  // Triggers for cross-pane actions (increment to fire)
  const [teamsOpenTrigger,    setTeamsOpenTrigger]    = useState(0);
  const [toolsOpenTrigger, setToolsOpenTrigger] = useState(0);
  const [emailTabTrigger,     setEmailTabTrigger]     = useState(0);
  const [resolveClickTrigger, setResolveClickTrigger] = useState(0);
  const [kbSearchTrigger,   setKbSearchTrigger]   = useState(0);
  const [kbInitialQuery,    setKbInitialQuery]    = useState("");
  const [emailOpenTrigger,  setEmailOpenTrigger]  = useState(0);
  const [emailDraft, setEmailDraft] = useState<EmailComposeDraft | null>(null);
  const [kbEmailAttachments, setKbEmailAttachments] = useState<Record<string, KnowledgeBaseEmailAttachment[]>>({});

  // Pinned KB articles for the currently selected case. Lives here because
  // pinning happens in the right-hand KB pane while the strip renders in the
  // center workspace.
  const [pinnedArticles, setPinnedArticles] = useState<KBEntry[]>([]);

  const centerEmailComposerRef   = useRef<HTMLTextAreaElement>(null);
  const [centerComposerTrigger, setCenterComposerTrigger] = useState(0);

  const cases = useMemo(
    () => [
      ...localCases.map(c => ({
        ...c,
        priority: priorities[c.id] ?? c.priority,
      })),
      ...baseCases.map(c => {
        const refs = crmRefs[c.id];
        const resolved = refs ? resolveCase({ ...c, ...refs }, crm) : c;
        return {
          ...resolved,
          priority: priorities[c.id] ?? resolved.priority,
          owner: owners[c.id] ?? resolved.owner,
          assignedTo: assignments[c.id] ?? resolved.assignedTo,
        };
      }),
    ],
    [localCases, baseCases, crm, crmRefs, priorities, owners, assignments],
  );

  const selectedCase   = cases.find(c => c.id === selectedCaseId) ?? null;
  const caseId         = selectedCase?.id ?? "";

  useEffect(() => {
    if (!caseId) return;
    let cancelled = false;
    void fetch(`/api/cases/${encodeURIComponent(caseId)}/resolution-draft`)
      .then(response => {
        if (!response.ok) throw new Error("Resolution draft unavailable");
        return response.json() as Promise<ResolutionDraft | null>;
      })
      .then(draft => {
        if (!cancelled) setResolutionDrafts(previous => {
          const local = previous[caseId];
          return local && draft && local.revision > draft.revision ? previous : { ...previous, [caseId]: draft };
        });
      })
      .catch(() => { /* panel reports generation errors explicitly */ });
    return () => { cancelled = true; };
  }, [caseId]);

  // Fetch live log entries from the DB whenever a case is selected.
  const caseLogQuery = useGetCaseLog(caseId, {
    query: {
      queryKey: getGetCaseLogQueryKey(caseId),
      enabled: !!caseId,
      staleTime: 5 * 60 * 1000, // 5 minutes — log entries change infrequently
    },
  });

  const emailQuery = useListEmailMessages(caseId, {
    query: {
      queryKey: getListEmailMessagesQueryKey(caseId),
      enabled: !!caseId,
      // Cache email for 2 minutes: switching back to a previously-viewed case
      // reuses the cached result instead of refetching immediately.
      staleTime: 2 * 60 * 1000,
      refetchInterval: 30_000,
    },
  });
  const serverCaseQuery = useGetCase(caseId, {
    query: {
      queryKey: getGetCaseQueryKey(caseId),
      enabled: !!caseId,
      refetchInterval: 30_000,
      refetchIntervalInBackground: isOutlookWorkspace(),
    },
  });
  useEffect(() => {
    const current = serverCaseQuery.data;
    if (!current || current.id !== caseId || !current.status || updateCaseMutation.isPending) return;
    const stage = current.status === "Assigned" ? "In Progress" : current.status;
    if (stage !== "New/Unassigned" && stage !== "In Progress" && stage !== "Solution Identified"
      && stage !== "Pending Resolution" && stage !== "Closed") return;
    setStatuses(previous => previous[caseId] === stage ? previous : {
      ...previous, [caseId]: stage,
    });
  }, [caseId, serverCaseQuery.data?.id, serverCaseQuery.data?.status, serverCaseQuery.dataUpdatedAt]);
  useEffect(() => {
    const serverCase = serverCaseQuery.data;
    if (!serverCase || serverCase.id !== caseId || !serverCase.assignedTo || updateCaseMutation.isPending) return;
    // Case reconciliation runs even with Outlook as the work surface. Do not
    // let persisted browser overrides hide the server's latest handoff.
    setAssignments(previous => {
      if (previous[caseId] === serverCase.assignedTo) return previous;
      return { ...previous, [caseId]: serverCase.assignedTo };
    });
    const raw = serverCase.nextActionBy ?? "";
    const date = new Date(raw);
    const value = raw && Number.isFinite(date.getTime()) && /(?:Z|[+-]\d\d:\d\d)$/.test(raw)
      ? toDatetimeLocal(date) : raw;
    setFieldEdits(previous => {
      if (previous[caseId]?.nextActionBy === value) return previous;
      return { ...previous, [caseId]: {
        ...previous[caseId], nextActionBy: value, nextActionByIsManual: false,
      } };
    });
  }, [caseId, serverCaseQuery.data?.id, serverCaseQuery.data?.assignedTo, serverCaseQuery.data?.nextActionBy]);
  const markReadMutation  = useMarkEmailMessagesRead();
  const graphStatusQuery  = useGetGraphStatus({
    // Graph status is a nav-bar indicator — polling every 5 minutes is plenty.
    // The previous 60s interval caused a re-render + potential token round-trip
    // every minute, making the UI noticeably less responsive.
    query: { queryKey: getGetGraphStatusQueryKey(), refetchInterval: 5 * 60_000 },
  });

  const triageQuery = useQuery<PersonalInboxData>({
    enabled: LEGACY_COMMUNICATION_UI,
    queryKey: ["email-triage"],
    queryFn: fetchSupportTriage,
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
  const personalMailboxFoldersQuery = useQuery<MailboxFoldersResponse>({
    enabled: LEGACY_COMMUNICATION_UI,
    queryKey: ["mailbox", "personal", "folders"],
    queryFn: () => fetchMailboxFolders("personal"),
    // Share this query with the open personal mailbox view so the badge and
    // folder list use the same Outlook metadata and refresh cadence.
    refetchInterval: 30_000,
    staleTime: 15_000,
    retry: false,
  });
  const personalTriageChangesQuery = useQuery<{ changedAt: number }>({
    enabled: LEGACY_COMMUNICATION_UI,
    queryKey: personalTriageChangesQueryKey(agentId),
    queryFn: fetchPersonalTriageChanges,
    // This endpoint only returns an in-memory timestamp. It lets a Graph
    // webhook prompt the normal owner-scoped inbox reconciliation quickly
    // without polling the full mailbox every few seconds.
    refetchInterval: 5_000,
    staleTime: 0,
    retry: false,
  });
  // The support inbox formerly cached a bare array. Keep the badge resilient
  // while an already-open browser session transitions to the shared object
  // shape used by both the badge and full inbox panel.
  const triagePendingCount = Array.isArray(triageQuery.data)
    ? triageQuery.data.length
    : triageQuery.data?.items?.length ?? 0;
  const personalInboxUnreadCount =
    personalMailboxFoldersQuery.data?.folders?.find(folder => folder.id === "inbox")?.unreadItemCount ?? 0;

  const lastPersonalChangeAtRef = useRef(0);
  useEffect(() => {
    const changedAt = personalTriageChangesQuery.data?.changedAt ?? 0;
    if (!changedAt || changedAt <= lastPersonalChangeAtRef.current) return;
    lastPersonalChangeAtRef.current = changedAt;
    void queryClient.invalidateQueries({ queryKey: personalTriageQueryKey(agentId) });
  }, [agentId, personalTriageChangesQuery.data?.changedAt, queryClient]);

  useClearPreviousPersonalInboxCache(agentId, queryClient);

  useEffect(() => {
    lastPersonalChangeAtRef.current = 0;
  }, [agentId]);

  const currentEmails   = (emailQuery.data ?? []) as EmailMessage[];

  // Background latest-update refresh: when the latest email in the thread
  // changes, call the summarise-latest endpoint and update local state so the
  // SummaryTab panel refreshes without a page reload.
  useEffect(() => {
    if (!caseId || currentEmails.length === 0) return;
    const latest = currentEmails[currentEmails.length - 1];
    if (!latest?.id) return;

    const savedManualSourceEmailId =
      fieldEdits[caseId]?.latestUpdateSourceEmailId ??
      (selectedCase?.latestUpdateIsManual ? selectedCase.latestUpdateEmailId : undefined);
    if (savedManualSourceEmailId === latest.id) {
      lastSummarisedEmailIdRef.current[caseId] = latest.id;
      return;
    }

    // Skip if we already summarised this email for this case.
    if (lastSummarisedEmailIdRef.current[caseId] === latest.id) return;

    let cancelled = false;

    const run = async () => {
      try {
        const data = await summariseLatestCaseUpdate(caseId, {
          subject: latest.subject ?? "",
          body: latest.body ?? "",
          emailId: latest.id,
          emailTimestamp: latest.timestamp,
        });
        if (data.latestUpdate && data.applied !== false && !cancelled) {
          lastSummarisedEmailIdRef.current[caseId] = latest.id;
          setLatestUpdateMap(prev => ({ ...prev, [caseId]: data.latestUpdate! }));
          setFieldEdits(previous => {
            const current = previous[caseId];
            if (current?.latestUpdate === undefined && current?.latestUpdateSourceEmailId === undefined) {
              return previous;
            }
            const { latestUpdate: _latestUpdate, latestUpdateSourceEmailId: _sourceEmailId, ...remaining } = current;
            return { ...previous, [caseId]: remaining };
          });
          void queryClient.invalidateQueries({ queryKey: getGetCaseLogQueryKey(caseId) });
        }
      } catch {
        // Fire-and-forget — silently ignore network/AI failures
      }
    };

    void run();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, currentEmails]);

  // Merge DB log entries with locally-added entries (agent notes, etc.).
  // DB entries form the base; local entries (added this session) are prepended.
  const currentLog = useMemo<LogEntry[]>(() => {
    const dbEntries: LogEntry[] = (caseLogQuery.data ?? []).map(e => ({
      id: e.id,
      type: e.type as LogEntry["type"],
      actor: e.actor,
      timestamp: e.timestamp,
      description: e.description,
    }));
    const localEntries = logEntries[caseId] ?? [];
    const dbIds = new Set(dbEntries.map(e => e.id));
    // Keep local entries that are not already in the DB response (new additions)
    const newLocalEntries = localEntries.filter(e => !dbIds.has(e.id));
    return [...newLocalEntries, ...dbEntries];
  }, [caseId, caseLogQuery.data, logEntries]);
  const currentStatus   = statuses[caseId]        ?? selectedCase?.status  ?? "New/Unassigned";
  const currentPriority = priorities[caseId]      ?? selectedCase?.priority ?? "MEDIUM";
  const currentDep        = internalDeps[caseId]    ?? null;
  const currentRes        = Object.prototype.hasOwnProperty.call(resolutions, caseId)
    ? resolutions[caseId]
    : selectedCase?.resolutionData ?? null;
  const currentPrefill    = resPrefills[caseId]     ?? null;
  // Confirmed resolution text is not an editable draft. Keep it separate so
  // an edit never sends a fabricated revision and receives a CAS conflict.
  const currentDraft      = resolutionDrafts[caseId] ?? selectedCase?.resolutionDraft ?? null;
  const currentAssignedTo = assignments[caseId]     ?? selectedCase?.assignedTo ?? "Unassigned";
  const currentOwner      = owners[caseId]          ?? selectedCase?.owner ?? "Unassigned";

  const handleResolutionDraftSave = useCallback(async (draft: { summary: string; steps: string[]; expectedRevision: number | null }) => {
    if (!caseId) throw new Error("No case is selected.");
    const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/resolution-draft`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft),
    });
    if (!response.ok) throw new Error(response.status === 409 ? "Draft changed elsewhere. Reload before saving." : "Could not save this draft.");
    const saved = await response.json() as ResolutionDraft;
    setResolutionDrafts(previous => ({ ...previous, [caseId]: saved }));
  }, [caseId]);

  const handleResolutionDraftChange = useCallback((draft: ResolutionDraft) => {
    setResolutionDrafts(previous => {
      const current = previous[caseId];
      return current && current.revision > draft.revision ? previous : { ...previous, [caseId]: draft };
    });
  }, [caseId]);

  // The header's Assigned To control and the Case Fields "Assigned To" picker
  // represent the same per-case owner. Keep the owner map as the shared
  // source so either control immediately reflects the other.
  const currentFieldEdits: CaseFieldEdits = {
    ...(fieldEdits[caseId] ?? {}),
    owner: currentOwner,
    assignedTo: currentAssignedTo,
  };

  const addLog = useCallback((entry: LogEntry) => {
    setLogEntries(prev => ({ ...prev, [caseId]: [entry, ...(prev[caseId] ?? [])] }));
  }, [caseId]);

  const setStatus = useCallback((s: Status) => {
    setStatuses(prev => ({ ...prev, [caseId]: s }));
    // Sync to server store so the supervisor dashboard reflects live queue state.
    if (caseId) updateCaseMutation.mutate({ caseId, data: { status: s } });
  // updateCaseMutation is a stable React Query mutation ref — safe to omit from deps.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId]);

  const handleSendAndLog = useCallback((msg: EmailMessage, logEntry: LogEntry) => {
    // Stamp the server-assigned message ID onto the entry so the Case Log
    // can link directly to this email in the thread.
    addLog({ ...logEntry, actor: agentName, emailId: msg.id });
  }, [addLog, agentName]);

  const handleMarkEmailRead = useCallback(() => {
    markReadMutation.mutate(
      { caseId },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListEmailMessagesQueryKey(caseId) });
        },
      },
    );
  }, [caseId, markReadMutation, queryClient]);

  const handleReplyEmail = useCallback(() => {
    if (!LEGACY_COMMUNICATION_UI) return;
    if (recordQuickStepAction({ type: "openWorkspace", workspace: "email" })) return;
    // Open the right-pane Email compose mode instead of the bottom composer.
    runWithComposeGuard(() => {
      setEmailDraft(null);
      setEmailOpenTrigger(t => t + 1);
    });
  }, [recordQuickStepAction]);

  const handleThreadEmailAction = useCallback((
    action: EmailComposeAction,
    message: EmailMessage,
    thread: EmailMessage[],
  ) => {
    if (!LEGACY_COMMUNICATION_UI) return;
    runWithComposeGuard(() => {
      setEmailDraft({
        requestId: Date.now(),
        caseId,
        action,
        message,
        thread,
      });
      setEmailOpenTrigger(t => t + 1);
    });
  }, [caseId]);

  const handleOwnerChange = useCallback((targetAgent: string) => {
    const prevOwner = owners[caseId] ?? selectedCase?.owner ?? "Unassigned";
    setOwners(prev => ({ ...prev, [caseId]: targetAgent }));
    updateCaseMutation.mutate({ caseId, data: { owner: targetAgent } });
    addLog({
      id: `owner-${Date.now()}`,
      type: "status_change",
      actor: agentName,
      timestamp: `Today ${nowTs()}`,
      description: `Assigned To changed from ${prevOwner} to ${targetAgent}.`,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, owners, selectedCase, addLog, agentName, updateCaseMutation]);

  const handleFieldChange = useCallback((edits: CaseFieldEdits) => {
    if (isRecordingQuickStep) {
      const assignee = edits.assignedTo?.trim().toLowerCase();
      if (assignee === "unassigned") {
        recordQuickStepAction({ type: "assign", to: "unassigned" });
      } else if (assignee && [agentName.toLowerCase(), agentIdentity?.toLowerCase()].includes(assignee)) {
        recordQuickStepAction({ type: "assign", to: "self" });
      } else {
        toast.info("Choose assignment to Me or Unassigned to record a Quick Step.");
      }
      return;
    }
    if (!selectedCase) return;
    const changes: string[] = [];
    const prev = fieldEdits[caseId] ?? {};
    const effectiveOwner      = currentOwner;
    const effectiveAssignedTo = currentAssignedTo;
    const effectiveCategory   = prev.category   ?? selectedCase.category;

    if (edits.owner !== undefined && edits.owner !== effectiveOwner) {
      changes.push(`owner → ${edits.owner}`);
      setOwners(previous => ({ ...previous, [caseId]: edits.owner! }));
      updateCaseMutation.mutate({ caseId, data: { owner: edits.owner } });
    }
    if (edits.assignedTo !== undefined && edits.assignedTo !== effectiveAssignedTo) {
      changes.push(`assigned to → ${edits.assignedTo}`);
      setAssignments(previous => ({ ...previous, [caseId]: edits.assignedTo! }));
      const shouldStartWork = edits.assignedTo !== "Unassigned"
        && currentStatus === "New/Unassigned";
      if (shouldStartWork) {
        changes.push("stage → In Progress");
        setStatuses(previous => ({ ...previous, [caseId]: "In Progress" }));
      }
      updateCaseMutation.mutate({
        caseId,
        data: {
          assignedTo: edits.assignedTo,
          ...(shouldStartWork ? { status: "In Progress" } : {}),
        },
      });
    }
    if (edits.category !== undefined && edits.category !== effectiveCategory) {
      changes.push(`category → ${edits.category}`);
      updateCaseMutation.mutate(
        { caseId, data: { category: edits.category } },
        {
          onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
          },
          onError: () => {
            setFieldEdits(current => {
              if (current[caseId]?.category !== edits.category) return current;
              const nextCaseEdits = { ...(current[caseId] ?? {}) };
              delete nextCaseEdits.category;
              return { ...current, [caseId]: nextCaseEdits };
            });
            toast.error("Category could not be saved. Please try again.");
          },
        },
      );
    }
    if (edits.nextActionBy !== undefined) {
      const currentNextActionBy = (fieldEdits[caseId] ?? {}).nextActionBy ?? selectedCase?.nextActionBy ?? "";
      if (edits.nextActionBy !== currentNextActionBy) {
        changes.push(`next action by → ${edits.nextActionBy || "cleared"}`);
        updateCaseMutation.mutate({ caseId, data: { nextActionBy: edits.nextActionBy } });
      }
    }
    setFieldEdits(prev => ({
      ...prev,
      [caseId]: {
        ...(prev[caseId] ?? {}),
        ...edits,
        // Agent directly editing nextActionBy marks it as a manual override
        ...(edits.nextActionBy !== undefined ? { nextActionByIsManual: true } : {}),
      },
    }));
    if (changes.length > 0) {
      addLog({
        id: `fields-${Date.now()}`,
        type: "status_change",
        actor: agentName,
        timestamp: `Today ${nowTs()}`,
        description: `Case fields updated: ${changes.join(", ")}.`,
      });
    }
  // updateCaseMutation is a stable React Query mutation ref.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, selectedCase, fieldEdits, currentOwner, currentAssignedTo, currentStatus, addLog, agentName, agentIdentity, isRecordingQuickStep, recordQuickStepAction]);

  const handleSummarySave = useCallback(async (
    field: "aiSummary" | "latestUpdate",
    value: string,
  ) => {
    if (!caseId) throw new Error("No case is selected.");

    const latestEmail = currentEmails[currentEmails.length - 1];
    const latestEmailId = latestEmail?.id;
    try {
      await updateCaseMutation.mutateAsync({
        caseId,
        data: field === "aiSummary"
          ? { aiSummary: value }
          : {
              latestUpdate: value,
              latestUpdateEmailId: latestEmailId,
              latestUpdateEmailAt: latestEmail?.timestamp,
            },
      });
    } catch {
      throw new Error("Could not save this change. Please try again.");
    }

    setFieldEdits(previous => ({
      ...previous,
      [caseId]: {
        ...(previous[caseId] ?? {}),
        [field]: value,
        ...(field === "latestUpdate" ? { latestUpdateSourceEmailId: latestEmailId } : {}),
      },
    }));
    if (field === "latestUpdate") {
      setLatestUpdateMap(previous => ({ ...previous, [caseId]: value }));
    }
    await queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
    await queryClient.invalidateQueries({ queryKey: getGetCaseLogQueryKey(caseId) });
  }, [caseId, currentEmails, updateCaseMutation, queryClient]);

  const handleCrmChange = useCallback((refs: CrmRefs) => {
    if (!selectedCase) return;
    const changes: string[] = [];
    if (refs.accountId !== selectedCase.accountId) {
      changes.push(`customer → ${getAccount(crm, refs.accountId)?.name ?? refs.accountId}`);
    }
    if (refs.contactId !== selectedCase.contactId) {
      changes.push(`contact → ${getContact(crm, refs.contactId)?.name ?? refs.contactId}`);
    }
    if (refs.assetId !== selectedCase.assetId) {
      changes.push(`asset → ${refs.assetId === null ? "none" : getAsset(crm, refs.assetId)?.name ?? refs.assetId}`);
    }
    setCrmRefs(prev => ({ ...prev, [caseId]: refs }));
    updateCaseMutation.mutate(
      { caseId, data: refs },
      {
        onSuccess: () => {
          void queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
        },
        onError: () => {
          setCrmRefs(current => {
            if (current[caseId] !== refs) return current;
            const next = { ...current };
            delete next[caseId];
            return next;
          });
          toast.error("Customer details could not be saved. Please try again.");
        },
      },
    );
    if (changes.length > 0) {
      addLog({
        id: `crm-${Date.now()}`,
        type: "status_change",
        actor: agentName,
        timestamp: `Today ${nowTs()}`,
        description: `CRM references updated: ${changes.join(", ")}.`,
      });
    }
  }, [caseId, selectedCase, crm, addLog, agentName, updateCaseMutation, queryClient]);

  const handleSetPriority = useCallback((p: Priority) => {
    if (!caseId) return;
    const previousPriority = priorities[caseId] ?? selectedCase?.priority ?? "MEDIUM";
    setPriorities(prev => ({ ...prev, [caseId]: p }));
    updateCaseMutation.mutate(
      { caseId, data: { priority: p } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
        },
        onError: () => {
          // Do not overwrite a newer priority selection if an earlier request fails.
          setPriorities(prev => prev[caseId] === p
            ? { ...prev, [caseId]: previousPriority }
            : prev);
          toast.error("Priority could not be saved. Please try again.");
        },
      },
    );
  }, [caseId, priorities, selectedCase, updateCaseMutation, queryClient]);

  /**
   * Auto-set Next Action By when a status transition has a defined stage rule.
   * Skipped if the agent has manually overridden the field (nextActionByIsManual).
   */
  const applyStageNextAction = useCallback((newStatus: Status) => {
    if (fieldEdits[caseId]?.nextActionByIsManual) return;
    const sla = selectedCase?.slaSecondsRemaining ?? 0;
    const value = stageNextActionBy(newStatus, sla);
    if (value === null) return;
    setFieldEdits(prev => ({
      ...prev,
      [caseId]: { ...(prev[caseId] ?? {}), nextActionBy: value, nextActionByIsManual: false },
    }));
    updateCaseMutation.mutate({ caseId, data: { nextActionBy: value } });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, fieldEdits, selectedCase]);

  /** Reset Next Action By to the stage default, clearing any manual override. */
  const handleResetNextActionBy = useCallback(() => {
    const sla = selectedCase?.slaSecondsRemaining ?? 0;
    const value = stageNextActionBy(currentStatus, sla);
    if (value === null) return;
    setFieldEdits(prev => ({
      ...prev,
      [caseId]: { ...(prev[caseId] ?? {}), nextActionBy: value, nextActionByIsManual: false },
    }));
    updateCaseMutation.mutate({ caseId, data: { nextActionBy: value } });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, currentStatus, selectedCase]);

  /**
   * Status change handler — sets status and fires the stage-based Next Action By rule.
   * Passed to CaseWorkspace as onStatusChange so manual status changes also auto-set.
   */
  const handleStatusChange = useCallback((s: Status) => {
    if (recordQuickStepAction({ type: "setStatus", status: s })) return;
    if (!caseId || s === currentStatus) return;
    setStatus(s);
    applyStageNextAction(s);
    const timestamp = new Date().toISOString();
    const logEntry: LogEntry = {
      id: `status-${Date.now()}`,
      type: "status_change",
      actor: agentName,
      timestamp,
      description: `Status changed to ${s}.`,
    };
    addLog(logEntry);
    createLogMutation.mutate({
      caseId,
      data: {
        type: logEntry.type,
        actor: logEntry.actor,
        timestamp: logEntry.timestamp,
        description: logEntry.description,
      },
    }, {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getGetCaseLogQueryKey(caseId) });
      },
    });
  }, [
    caseId,
    currentStatus,
    setStatus,
    applyStageNextAction,
    agentName,
    addLog,
    createLogMutation,
    queryClient,
    recordQuickStepAction,
  ]);

  const handleLoopInDept = useCallback(async (
    dept: string, _note: string, logEntry: LogEntry,
    dep: InternalDependency,
  ) => {
    if (!LEGACY_COMMUNICATION_UI) {
      // Capture this case in the closure; completion must not update a later selection.
      await updateCaseMutation.mutateAsync({ caseId, data: { assignedTo: dept } });
      try {
        await createLogMutation.mutateAsync({ caseId, data: {
          type: "note", actor: agentName, timestamp: new Date().toISOString(),
          description: logEntry.description,
        } });
      } catch {
        throw new Error("Assignment saved, but the handoff note failed. Your request is retained; retry recording the handoff.");
      }
      setInternalDeps(prev => ({ ...prev, [caseId]: dep }));
      setAssignments(prev => ({ ...prev, [caseId]: dept }));
      await queryClient.invalidateQueries({ queryKey: getGetCaseLogQueryKey(caseId) });
      return;
    }
    addLog(logEntry);
    setInternalDeps(prev => ({ ...prev, [caseId]: dep }));
    // Auto-assign the looped-in person
    setAssignments(prev => ({ ...prev, [caseId]: dept }));
    updateCaseMutation.mutate({ caseId, data: { assignedTo: dept } });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, addLog, updateCaseMutation, createLogMutation, agentName, queryClient]);

  const handleEmailAfterSend = useCallback((recipient: AssignmentRecipient) => {
    const recipientKind = resolveEmailRecipientKind(recipient.address, recipient.kind);
    const assignee = recipientKind === "internal"
      ? recipient.address.trim().toLowerCase()
      : "Customer";
    // A successful customer handoff starts a fresh 48-hour response window,
    // independently of lifecycle-stage defaults or an older manual deadline.
    const nextActionBy = recipientKind === "external"
      ? toDatetimeLocal(new Date(Date.now() + 48 * 60 * 60 * 1000))
      : undefined;
    setAssignments(prev => ({ ...prev, [caseId]: assignee }));
    if (nextActionBy !== undefined) {
      setFieldEdits(prev => ({
        ...prev,
        [caseId]: { ...(prev[caseId] ?? {}), nextActionBy, nextActionByIsManual: false },
      }));
    }
    updateCaseMutation.mutate({
      caseId,
      data: { assignedTo: assignee, ...(nextActionBy !== undefined ? { nextActionBy } : {}) },
    });
  }, [caseId, updateCaseMutation]);

  const handleMarkDepResolved = useCallback((newStatus: Status) => {
    setStatus(newStatus);
    setInternalDeps(prev => ({ ...prev, [caseId]: null }));
    addLog({
      id: `dep-res-${Date.now()}`,
      type: "status_change",
      actor: agentName,
      timestamp: `Today ${nowTs()}`,
      description: `Internal dependency resolved. Status set to "${newStatus}".`,
    });
  }, [caseId, setStatus, addLog, agentName]);

  const handleTeamsChat = useCallback(() => {
    if (!LEGACY_COMMUNICATION_UI) return;
    if (recordQuickStepAction({ type: "openWorkspace", workspace: "teams" })) return;
    setTeamsOpenTrigger(t => t + 1);
  }, [recordQuickStepAction]);

  const handleConfirmResolution = useCallback(async (data: ConfirmedResolutionData) => {
    if (!caseId || !selectedCase) throw new Error("No case selected");
    if (data.sendEmail && !data.resolutionEmailAcknowledgment?.previewToken) {
      throw new Error("Review and acknowledge the customer email before confirming.");
    }
    const resolvedInMinutes = PRIORITY_MTTR_MINUTES[selectedCase.priority] ?? 240;
    const { resolutionEmailAcknowledgment, ...resolutionFields } = data;
    // Persist the agent-reviewed text before closing the panel or starting
    // side effects. A failed request leaves both editable fields intact.
    const result = await recordResolutionMutation.mutateAsync({
      caseId,
      data: {
        category: data.rootCause,
        resolvedInMinutes,
        confirmedResolution: resolutionFields,
        ...(data.sendEmail ? { resolutionEmailAcknowledgment } : {}),
      },
    });
    const delivery = result.delivery;
    if (data.sendEmail) {
      setResolutionEmailOutcomes(prev => ({
        ...prev,
        [caseId]: { status: delivery === "sent" || delivery === "already_sent" ? "sent" : delivery === "failed" ? "failed" : "unknown" },
      }));
      if (delivery === "sent" || delivery === "already_sent") {
        void queryClient.invalidateQueries({ queryKey: getListEmailMessagesQueryKey(caseId) });
        toast.success(delivery === "sent" ? "Resolution saved. Customer email sent." : "Resolution saved. Customer email was already sent.");
      } else if (delivery === "failed") {
        toast.warning("Resolution saved, but the customer email was not sent", {
          description: "Reopen the case to review the message and explicitly retry, or contact the customer manually.",
          duration: 15000,
        });
      } else {
        toast.warning("Resolution saved, but email delivery is not confirmed", {
          description: "Check shared Sent Items or contact support before any resend. Do not retry automatically.",
          duration: 15000,
        });
      }
    }
    setResolutions(prev => ({ ...prev, [caseId]: resolutionFields }));
    const resolvedStatus: Status = data.type === "confirmed" ? "Closed" : "Pending Resolution";
    setStatuses(prev => ({ ...prev, [caseId]: resolvedStatus }));
    applyStageNextAction(resolvedStatus);
    void queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
    addLog({
      id: `res-${Date.now()}`,
      type: "status_change",
      actor: agentName,
      timestamp: `Today ${nowTs()}`,
      description: `Case resolved (${data.type === "confirmed" ? "Confirmed" : "No Response"}). Root cause: ${data.rootCause}. ${data.type === "confirmed" ? "Case closed immediately." : "Case pending resolution; closes after 7 days without further activity."}`,
    });
    if (data.saveToKB && selectedCase) {
      const articlePayload = {
        caseId,
        caseTitle: selectedCase.title,
        rootCause: data.rootCause,
        category: data.rootCause,
        summary: data.summary,
        steps: data.steps,
      };
      saveKbMutation.mutate(
        { data: articlePayload },
        {
          onSuccess: () => {
            toast.success("Article saved to Knowledge Base");
          },
          onError: (err) => {
            const message = err instanceof Error ? err.message : "KB unavailable";
            toast.error("Knowledge Base save failed — article queued for retry", {
              description: message,
              duration: 8000,
            });
            enqueueKbArticle({ ...articlePayload, queuedAt: Date.now() });
          },
        },
      );
    }
    // Resolution complete — return the agent to the home screen.
    setView("home");
  }, [caseId, selectedCase, recordResolutionMutation, applyStageNextAction, queryClient, addLog, saveKbMutation, agentName, enqueueKbArticle]);

  /* ── retry queued KB articles on mount ──────────────── */
  useEffect(() => {
    migrateSessionStorageQueue();
    const queue = getKbQueue();
    if (queue.length === 0) return;
    const now = Date.now();
    queue.forEach(article => {
      const isStale = now - (article.queuedAt ?? 0) > KB_QUEUE_STALE_MS;
      if (isStale) {
        // Show a persistent warning for old items with an explicit dismiss action
        const daysAgo = Math.floor((now - (article.queuedAt ?? 0)) / (24 * 60 * 60 * 1000));
        const toastId = `kb-stale-${article.caseId}`;
        toast.warning(
          `KB article for "${article.caseTitle}" has been queued for ${daysAgo} day${daysAgo !== 1 ? "s" : ""} and could not be saved`,
          {
            description: "The Knowledge Base may still be unavailable. Dismiss to discard this queued article.",
            duration: Infinity,
            id: toastId,
            action: {
              label: "Dismiss",
              onClick: () => {
                dequeueKbArticle(article.caseId);
                toast.dismiss(toastId);
              },
            },
          },
        );
        return;
      }
      saveKbMutation.mutate(
        { data: article },
        {
          onSuccess: () => {
            dequeueKbArticle(article.caseId);
            queryClient.invalidateQueries({ queryKey: getListKbArticlesQueryKey() });
            toast.success(`Queued KB article for "${article.caseTitle}" saved successfully`);
          },
          onError: (err) => {
            const message = err instanceof Error ? err.message : "KB unavailable";
            const ts = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
            setKbLastAttempted(prev => ({ ...prev, [article.caseId]: ts }));
            toast.warning(`Queued KB article for "${article.caseTitle}" still could not be saved`, {
              description: message,
              duration: 8000,
            });
          },
        },
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleMarkClosed = useCallback(() => {
    setStatus("Closed");
    applyStageNextAction("Closed");
    addLog({ id: `closed-${Date.now()}`, type: "status_change", actor: "System", timestamp: `Today ${nowTs()}`, description: `Case closed — ${nowStr()}.` });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setStatus, applyStageNextAction, addLog]);

  const handleReopenCase = useCallback(() => {
    setStatus("In Progress");
    setResolutions(prev => ({ ...prev, [caseId]: null }));
    addLog({
      id: `reopen-${Date.now()}`,
      type: "status_change",
      actor: agentName,
      timestamp: `Today ${nowTs()}`,
      description: "Case reopened. Status set to In Progress.",
    });
  }, [caseId, setStatus, addLog, agentName]);

  const handleUseSolution = useCallback((entry: KBEntry) => {
    setResPrefills(prev => ({ ...prev, [caseId]: { type: "confirmed", rootCause: entry.rootCause, summary: entry.summary, steps: entry.steps.map(s => ({ ...s })) } }));
  }, [caseId]);

  // Open (or toggle) the right-hand Knowledge Base pane, optionally seeding a query.
  const handleFindInKb = useCallback((query?: string) => {
    if (recordQuickStepAction({ type: "openWorkspace", workspace: "kb" })) return;
    const searchQuery = typeof query === "string" ? query.trim() : "";
    // An explicit query is always authoritative. Otherwise seed with the
    // issue terms from the case summary, not the case title or category.
    setKbInitialQuery(searchQuery || issueQueryFromCase(selectedCase ?? undefined));
    setKbSearchTrigger(t => t + 1);
  }, [selectedCase, recordQuickStepAction]);

  const handleAttachKbDocument = useCallback((entry: KBEntry) => {
    if (!caseId) return;
    setKbEmailAttachments(previous => {
      const current = previous[caseId] ?? [];
      if (current.some(attachment => attachment.documentId === entry.id)) return previous;
      return {
        ...previous,
        [caseId]: [...current, { documentId: entry.id, name: entry.caseTitle }],
      };
    });
    setEmailDraft(null);
    setEmailOpenTrigger(trigger => trigger + 1);
    toast.success(`${entry.caseTitle} attached to email draft`);
  }, [caseId]);

  const handleRemoveKbEmailAttachment = useCallback((documentId: string) => {
    if (!caseId) return;
    setKbEmailAttachments(previous => ({
      ...previous,
      [caseId]: (previous[caseId] ?? []).filter(attachment => attachment.documentId !== documentId),
    }));
  }, [caseId]);

  const handleRestoreKbEmailAttachments = useCallback((restored: KnowledgeBaseEmailAttachment[]) => {
    if (!caseId) return;
    setKbEmailAttachments(previous => {
      const current = previous[caseId] ?? [];
      const missing = restored.filter(item => !current.some(existing => existing.documentId === item.documentId));
      return missing.length === 0 ? previous : { ...previous, [caseId]: [...current, ...missing] };
    });
  }, [caseId]);

  // Resume a saved Microsoft draft from the settings list (current session only).
  const sessionKey = useSessionKey();
  const sessionKeyRef = useRef(sessionKey);
  sessionKeyRef.current = sessionKey;
  const [pendingCaseResume, setPendingCaseResume] = useState<DraftSummary | null>(null);
  useEffect(() => {
    const handle = (request: DraftResumeRequest) => {
      if (!LEGACY_COMMUNICATION_UI) {
        clearPendingResume(request);
        toast.info("Open saved drafts in Outlook. Recovery copies are available in the user menu.");
        return;
      }
      if (!sessionKeyRef.current || request.sessionKey !== sessionKeyRef.current) return;
      if (request.draft.caseId) {
        clearPendingResume(request);
        handleOpenCase(request.draft.caseId, () => setPendingCaseResume(request.draft));
        return;
      }
      // Inbox drafts: show the matching inbox; it consumes the pending request.
      navigate("/");
      if (request.mode === "personal") { setShowTriageInbox(false); setShowPersonalInbox(true); }
      else { setShowPersonalInbox(false); setShowTriageInbox(true); }
    };
    const pending = peekPendingResume();
    if (pending && sessionKey) handle(pending);
    return subscribeDraftResume(handle);
  }, [handleOpenCase, navigate, sessionKey]);
  useEffect(() => {
    if (!pendingCaseResume || view !== "cockpit" || caseId !== pendingCaseResume.caseId || !emailQuery.isSuccess) return;
    const saved = pendingCaseResume;
    setPendingCaseResume(null);
    runWithComposeGuard(() => {
      if (saved.action === "new" || !saved.sourceMessageId) {
        setEmailDraft(null);
        setEmailOpenTrigger(trigger => trigger + 1);
        return;
      }
      const source = currentEmails.find(message => message.id === saved.sourceMessageId);
      if (!source) {
        toast.error("Draft could not be opened", { description: "The email this draft replies to is no longer in the case." });
        return;
      }
      setEmailDraft({
        requestId: Date.now(), caseId: saved.caseId!, action: saved.action as EmailComposeAction,
        message: source, thread: emailHistoryThrough(currentEmails, source.id),
      });
      setEmailOpenTrigger(trigger => trigger + 1);
    });
  }, [pendingCaseResume, view, caseId, emailQuery.isSuccess, currentEmails]);

  const handleKbEmailAttachmentsSent = useCallback(() => {
    if (!caseId) return;
    setKbEmailAttachments(previous => ({ ...previous, [caseId]: [] }));
  }, [caseId]);

  const handlePinArticle = useCallback((entry: KBEntry) => {
    setPinnedArticles(prev => {
      if (prev.some(a => a.id === entry.id)) return prev; // deduplicate
      if (prev.length >= 3) return prev;                  // cap at 3
      return [...prev, entry];
    });
  }, []);

  // Pinned articles are per-case; clear them when the agent switches cases.
  useEffect(() => {
    setPinnedArticles([]);
    setKbInitialQuery("");
  }, [selectedCaseId]);

  const handleClearPrefill = useCallback(() => {
    setResPrefills(prev => ({ ...prev, [caseId]: null }));
  }, [caseId]);

  const quickStepsQuery = useListQuickSteps({ query: { enabled: LEGACY_COMMUNICATION_UI, queryKey: ["/api/quick-steps"] } });

  const executeQuickStep = useCallback((step: QuickStep) => {
    if (!LEGACY_COMMUNICATION_UI) return;
    const action = step.action;
    if (recordQuickStepAction(action)) return;
    switch (action.type) {
      case "navigate":
        if (action.target === "home") {
          handleGoHome();
        } else if (action.target === "triage") {
          handleOpenTriage();
        } else if (action.target === "personal") {
          handleOpenPersonal();
        } else if (action.target === "dashboard") {
          handleOpenDashboard();
        }
        break;
      case "setStatus":
        if (action.type !== "setStatus") break;
        if (!selectedCaseId) {
          toast.error("No case selected", { description: "Cannot change status without an active case." });
          return;
        }
        handleStatusChange(action.status as Status);
        toast.success(`Status set to ${action.status}`);
        break;
      case "assign":
        if (action.type !== "assign") break;
        if (!selectedCaseId) {
          toast.error("No case selected", { description: "Cannot assign without an active case." });
          return;
        }
        const newAssignee = action.to === "self" ? (agentIdentity || agentName) : "Unassigned";
        handleFieldChange({ assignedTo: newAssignee });
        toast.success(`Assigned to ${action.to === "self" ? "Me" : "Unassigned"}`);
        break;
      case "addNote":
        if (action.type !== "addNote") break;
        if (!selectedCaseId) {
          toast.error("No case selected", { description: "Cannot add note without an active case." });
          return;
        }
        createLogMutation.mutate({
          caseId: selectedCaseId,
          data: {
            type: "note",
            actor: agentName,
            timestamp: new Date().toISOString(),
            description: action.content,
          }
        }, {
          onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: getGetCaseLogQueryKey(selectedCaseId) });
            toast.success("Note added");
          },
          onError: () => {
            toast.error("Failed to add note");
          }
        });
        break;
      case "openWorkspace":
        if (action.type !== "openWorkspace") break;
        if (!selectedCaseId) {
          toast.error("No case selected", { description: "Cannot open workspace without an active case." });
          return;
        }
        if (action.workspace === "email") {
          setEmailTabTrigger(t => t + 1);
        } else if (action.workspace === "teams") {
          setTeamsOpenTrigger(t => t + 1);
        } else if (action.workspace === "kb") {
          setKbSearchTrigger(t => t + 1);
        }
        break;
    }
  }, [
    setView, setShowTriageInbox, setShowPersonalInbox, navigate,
    selectedCaseId, agentName, agentIdentity, handleStatusChange, handleFieldChange, createLogMutation, queryClient, handleGoHome, handleOpenTriage, handleOpenPersonal, handleOpenDashboard, recordQuickStepAction
  ]);

  // App-level shortcuts. Editable fields keep their normal browser/input
  // behavior; all other actions are routed to the active workspace.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isRecordingQuickStep) return;
      const target = e.target as HTMLElement | null;
      const isEditable = target?.isContentEditable
        || target?.tagName === "INPUT"
        || target?.tagName === "TEXTAREA"
        || target?.tagName === "SELECT";

      const isDialogActive = document.querySelector('[role="dialog"]') !== null;
      if (isDialogActive) return;

      // Global navigation/core shortcuts (evaluates first)
      const isCreateShortcut = e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey
        && (e.code === "KeyC" || e.key.toLowerCase() === "c");
      if (isCreateShortcut) {
        if (isEditable) return;
        e.preventDefault();
        if (e.repeat) return;
        if (showTriageInbox || showPersonalInbox) {
          setTriageShortcutRequest({
            action: "create",
            nonce: ++shortcutNonceRef.current,
          });
        } else {
          setNewCasePrefill(null);
          setShowNewCase(true);
        }
        return;
      }

      const hasPrimaryModifier = e.metaKey || e.ctrlKey;
      if (LEGACY_COMMUNICATION_UI && hasPrimaryModifier && !e.altKey) {
        if (isEditable) {
          const isDeleteShortcut = e.shiftKey && (e.key === "Delete" || e.key === "Backspace");
          if (isDeleteShortcut) e.preventDefault();
          return;
        }

        // Backspace is the macOS key value for the physical Delete key.
        if (e.shiftKey && (e.key === "Delete" || e.key === "Backspace")) {
          e.preventDefault();
          if (showTriageInbox || showPersonalInbox) {
            setTriageShortcutRequest({
              action: "delete",
              nonce: ++shortcutNonceRef.current,
            });
          }
          return;
        }
      }

      // Check Quick Steps next, IF not editable
      if (LEGACY_COMMUNICATION_UI && !isEditable) {
        let pressedShortcut = "";
        const modifiers = [];
        if (e.ctrlKey || e.metaKey) modifiers.push("CmdOrCtrl");
        if (e.altKey) modifiers.push("Alt");
        if (e.shiftKey) modifiers.push("Shift");

        const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
        if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) {
          pressedShortcut = [...modifiers, key].join("+");

          if (quickStepsQuery.data) {
            const matchingAction = quickStepsQuery.data.find(s => s.enabled && s.shortcut === pressedShortcut);

            if (matchingAction) {
              e.preventDefault();
              executeQuickStep(matchingAction);
            }
          }
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [showPersonalInbox, showTriageInbox, quickStepsQuery.data, executeQuickStep, isRecordingQuickStep]);

  const cockpitView = (
    <div className="h-screen w-full flex flex-col overflow-hidden bg-background font-sans text-foreground"
      style={isOutlookWorkspace() ? { height: "100dvh", minHeight: 0 } : undefined}>
      <NavBar
        crmSource={crmSource}
        graphStatus={graphStatusQuery.data}
        notifications={notifications}
        onDismissNotification={handleDismissNotification}
        onMarkAllRead={handleMarkAllRead}
        onSelectCase={handleSelectCaseFromNotification}
        agentName={agentName}
        onLogout={() => { setNotifications([]); onLogout(); }}
        isDashboard={isDashboard}
        onToggleDashboard={() => {
          if (recordQuickStepAction({ type: "navigate", target: isDashboard ? "home" : "dashboard" })) return;
          if (isDashboard) {
            if (isOutlookWorkspace()) handleGoHome();
            else navigate("/");
            return;
          }
          setShowTriageInbox(false);
          setShowPersonalInbox(false);
          navigate("/dashboard");
        }}
        kbQueue={kbQueue}
        kbLastAttempted={kbLastAttempted}
        onRetryKbQueue={handleRetryKbQueue}
        onSelectTab={(tab) => {
          if (!LEGACY_COMMUNICATION_UI && tab !== "kb") return;
          if (recordQuickStepAction({ type: "openWorkspace", workspace: tab })) return;
          if (tab === "email") setEmailTabTrigger(t => t + 1);
          else if (tab === "teams") setTeamsOpenTrigger(t => t + 1);
          else if (tab === "kb") handleFindInKb();
        }}
        teamsOpen={teamsOpenTrigger > 0}
        onReplyEmail={handleReplyEmail}
        onTeamsChat={handleTeamsChat}
        onFindInKb={handleFindInKb}
        onResolveClick={() => setResolveClickTrigger(t => t + 1)}
        isHome={view === "home" && !isDashboard && !isAccountsReport && !showTriageInbox && !showPersonalInbox}
        isAccountsReport={isAccountsReport}
        onOpenAccountsReport={handleOpenAccountsReport}
        isTriageInbox={showTriageInbox}
        isPersonalInbox={showPersonalInbox}
        hasOpenCase={view === "cockpit" && !isDashboard && !isAccountsReport && !showTriageInbox && !showPersonalInbox && Boolean(selectedCase)}
        viewedCaseId={selectedCase?.id ?? null}
        onGoHome={handleGoHome}
        triagePendingCount={triagePendingCount}
        onOpenTriage={handleOpenTriage}
        personalInboxUnreadCount={personalInboxUnreadCount}
        onOpenPersonalInbox={handleOpenPersonal}
        onOpenQuickStepsSettings={() => {
          if (isRecordingQuickStep) cancelQuickStepRecording();
          setShowQuickStepsSettings(true);
        }}
      />
      {!isOutlookWorkspace() && <MicrosoftConnectionBanner />}
      {isOutlookWorkspace() && !isDashboard && !isAccountsReport && !showTriageInbox && !showPersonalInbox && (
        <div className="shrink-0 flex justify-end border-b border-[#E5E5EA] bg-white px-3 py-2">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E5EA] px-3 py-1.5 text-xs font-medium text-[#007AFF] hover:bg-[#F2F2F7]"
            data-testid="button-open-larger-view"
            onClick={() => requestOutlookLargerView(view === "cockpit" ? selectedCaseId : null)}
            title="Open this page in a larger window, leaving the Outlook panel in place"
          >
            Open Larger View ↗
          </button>
        </div>
      )}
      {(isAccountsReport || canReturnToCustomerLookup) && (
        <div
          className={isAccountsReport ? "contents" : "hidden"}
          aria-hidden={!isAccountsReport}
          data-testid="customer-lookup-mounted-state"
        >
          <AccountsReport
            crm={crm}
            cases={cases}
            initialAccountId={customerLookupTargetAccountId}
            returnToCaseId={customerLookupOriginCaseId}
            onSelectCase={handleOpenCaseFromCustomerLookup}
            onClose={handleCloseAccountsReport}
          />
        </div>
      )}
      {!isAccountsReport && (isDashboard ? (
        <Dashboard
          embedded
        />
      ) : LEGACY_COMMUNICATION_UI && showTriageInbox ? (
        <TriageInboxPanel
          fullPage
          cases={cases}
          crm={crm}
          onSelectCase={handleOpenCase}
          onClose={handleGoHome}
          onCaseCreated={handleTriageCaseCreated}
          shortcutRequest={triageShortcutRequest}
            agentName={agentName}
            agentIdentity={agentIdentity}
        />
      ) : LEGACY_COMMUNICATION_UI && showPersonalInbox ? (
        <TriageInboxPanel
          fullPage
          mode="personal"
          agentId={agentId}
          cases={cases}
          crm={crm}
          onSelectCase={handleOpenCase}
          onClose={handleGoHome}
          onCaseCreated={handlePersonalTriageCaseCreated}
          shortcutRequest={triageShortcutRequest}
            agentName={agentName}
            agentIdentity={agentIdentity}
        />
      ) : view === "home" ? (
        <HomeScreen
          cases={cases}
          statuses={statuses}
          agentName={agentName}
          agentIdentity={agentIdentity}
          onSelectCase={handleOpenCase}
          onNewCase={() => setShowNewCase(true)}
          onCaseCreated={handleTriageCaseCreated}
        />
      ) : (
        <div className="flex-1 flex overflow-hidden w-full" style={isOutlookWorkspace() ? { minHeight: 0 } : undefined}>
          <MyCasesList
            cases={cases}
            statuses={statuses}
            selectedCaseId={selectedCaseId}
            onSelectCase={guardedSelectCase}
            agentName={agentName}
            agentIdentity={agentIdentity}
            onNewCase={() => setShowNewCase(true)}
            collapseSignal={caseOpenCollapseSignal}
          />
          <div className="flex-1 min-w-0 flex overflow-hidden" style={isOutlookWorkspace() ? { minHeight: 0 } : undefined}>
            <CaseWorkspace
              caseData={selectedCase}
              onReturnToCustomerLookup={canReturnToCustomerLookup ? handleReturnToCustomerLookup : undefined}
              onOpenCustomerRecord={handleOpenCustomerRecord}
              crm={crm}
              status={currentStatus}
              priority={currentPriority}
              onStatusChange={handleStatusChange}
              onPriorityChange={handleSetPriority}
              internalDependency={currentDep}
              onMarkDependencyResolved={handleMarkDepResolved}
              logEntries={currentLog}
              onAddLogEntry={entry => {
                if (entry.type === "note" && recordQuickStepAction({ type: "addNote", content: entry.description })) return;
                addLog(entry);
              }}
              emailMessages={currentEmails}
              onSendAndLog={handleSendAndLog}
              onMarkEmailRead={handleMarkEmailRead}
              emailMessagesLoading={emailQuery.isLoading}
              emailMessagesError={emailQuery.isError}
              onRetryEmailMessages={() => { void emailQuery.refetch(); }}
              centerEmailComposerRef={centerEmailComposerRef}
              centerComposerTrigger={centerComposerTrigger}
              emailTabTrigger={emailTabTrigger}
              onEmailComposeAction={LEGACY_COMMUNICATION_UI ? handleThreadEmailAction : undefined}
              onEmailAfterSend={handleEmailAfterSend}
              onFindInKb={handleFindInKb}
              onOpenEmailPane={LEGACY_COMMUNICATION_UI ? handleReplyEmail : undefined}
              onOpenTeamsPane={LEGACY_COMMUNICATION_UI ? handleTeamsChat : undefined}
              onOpenToolsPane={() => setToolsOpenTrigger(trigger => trigger + 1)}
              pinnedArticles={pinnedArticles}
              onDismissPinnedArticle={id => setPinnedArticles(prev => prev.filter(a => a.id !== id))}
              onClearPinnedArticles={() => setPinnedArticles([])}
              onOwnerChange={handleOwnerChange}
              owner={currentOwner}
              assignedTo={currentAssignedTo}
              onAssignedToChange={name => handleFieldChange({ assignedTo: name })}
              resolutionData={currentRes}
              resolutionEmailOutcome={resolutionEmailOutcomes[caseId]}
              resolutionPrefill={currentPrefill}
              onConfirmResolution={handleConfirmResolution}
              onClearPrefill={handleClearPrefill}
              onReopenCase={handleReopenCase}
              onMarkClosed={handleMarkClosed}
              onCrmChange={handleCrmChange}
              fieldEdits={currentFieldEdits}
              onFieldChange={handleFieldChange}
              onSummarySave={handleSummarySave}
              resolutionDraft={currentDraft}
              onResolutionDraftChange={handleResolutionDraftChange}
              onResolutionDraftSave={handleResolutionDraftSave}
              onResetNextActionBy={handleResetNextActionBy}
              resolveClickTrigger={resolveClickTrigger}
              latestUpdate={latestUpdateMap[caseId] ?? selectedCase?.latestUpdate}
            />
            <ContextPanel
              caseData={selectedCase}
                cases={cases}
                onSelectRelatedCase={guardedSelectCase}
              onLoopInDept={handleLoopInDept}
              openTrigger={teamsOpenTrigger}
              toolsOpenTrigger={toolsOpenTrigger}
              kbOpenTrigger={kbSearchTrigger}
              kbInitialQuery={kbInitialQuery}
              onUseSolution={handleUseSolution}
              onPinArticle={handlePinArticle}
              onAttachKbDocument={handleAttachKbDocument}
              emailOpenTrigger={emailOpenTrigger}
              emailDraft={emailDraft}
              collapseSignal={caseOpenCollapseSignal}
              crm={crm}
              emailMessages={currentEmails}
              onSendAndLog={handleSendAndLog}
              onEmailAfterSend={handleEmailAfterSend}
              knowledgeBaseAttachments={kbEmailAttachments[caseId] ?? []}
              onEmailComposeAction={handleThreadEmailAction}
              onRemoveKnowledgeBaseAttachment={handleRemoveKbEmailAttachment}
              onStartEmailCompose={handleReplyEmail}
              onKnowledgeBaseAttachmentsSent={handleKbEmailAttachmentsSent}
              onRestoreKnowledgeBaseAttachments={handleRestoreKbEmailAttachments}
              onOpenEmailThread={() => {
                if (recordQuickStepAction({ type: "openWorkspace", workspace: "email" })) return;
                setEmailTabTrigger(trigger => trigger + 1);
              }}
            />
          </div>
        </div>
      ))}
      {showNewCase && (
        <NewCaseModal
          crm={crm}
          agentName={agentName}
          agentIdentity={agentIdentity}
          onClose={() => { setShowNewCase(false); setNewCasePrefill(null); }}
          onCreated={handleNewCase}
          initialAccount={newCasePrefill?.account}
          initialContact={newCasePrefill?.contact}
          initialAsset={newCasePrefill?.asset}
        />
      )}

      {LEGACY_COMMUNICATION_UI && showQuickStepsSettings && (
        <QuickStepsSettingsDialog
          open={showQuickStepsSettings}
          onOpenChange={setShowQuickStepsSettings}
          onRecordAction={startQuickStepRecording}
        />
      )}
      {LEGACY_COMMUNICATION_UI && isRecordingQuickStep && (
        <aside aria-label="Quick Step action recorder" className="fixed bottom-4 left-1/2 z-50 w-[min(42rem,calc(100%_-_2rem))] -translate-x-1/2 rounded-lg border border-primary bg-background p-4 shadow-lg">
          <div className="flex items-start justify-between gap-4">
            <div role="status">
              <p className="text-sm font-semibold">Recording one app action</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Choose Home, an inbox, Dashboard, Email/Teams/Knowledge Base, a case status,
                assignment to Me/Unassigned, or save a note template. Captured changes are not applied.
                Other actions are not recorded.
              </p>
            </div>
            <button type="button" onClick={cancelQuickStepRecording} className="shrink-0 rounded-md border px-3 py-1.5 text-xs font-semibold">
              Cancel (Esc)
            </button>
          </div>
        </aside>
      )}
    </div>
  );

  return cockpitView;
}
export default App;

/** Minutes a team lead should see for MTTR per priority tier in the absence of real timestamps. */
const PRIORITY_MTTR_MINUTES: Record<string, number> = {
  CRITICAL: 180,
  HIGH: 300,
  MEDIUM: 480,
  LOW: 240,
};
