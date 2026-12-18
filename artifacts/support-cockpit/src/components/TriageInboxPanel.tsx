/**
 * TriageInboxPanel.tsx
 *
 * Slide-in drawer that shows emails awaiting human triage.
 * Uses OutlookReadingWorkspace for a folder/message/reading pane layout.
 */

import { useState, useCallback, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent } from "react";
import { useQuery, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import {
  X, CheckCircle2, Trash2, RefreshCw, Inbox, Paperclip,
  Reply, ReplyAll, Forward, Send, Loader2, ChevronDown, ChevronLeft, ChevronRight,
  FolderOpen, Link2, CheckSquare2, Square, Search, MailOpen, Mail, Settings2
} from "lucide-react";
import {
  getListDirectoryUsersQueryKey,
  useListDirectoryUsers,
} from "@workspace/api-client-react";
import type { CreateCaseResult, DirectoryUser } from "@workspace/api-client-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InboxComposeDialog, type InboxSendInput } from "./InboxComposeDialog";
import { useEmailWorkspace, useMessageReadState } from "../hooks/use-email-workspace";
import { buildQuoteHtml, wrapQuoteHtml } from "../lib/rich-html";
import { OutlookReadingWorkspace } from "./OutlookReadingWorkspace";
import { runWithComposeGuard } from "../lib/compose-guard";
import { useSessionKey } from "../hooks/use-session-key";
import { clearPendingResume, peekPendingResume, subscribeDraftResume, type DraftResumeRequest } from "../lib/draft-resume";
import type { DraftSummary } from "../lib/email-workspace-api";
import { EmailSettingsDialog } from "./EmailSettingsDialog";
import { EmailAttachmentSection } from "./EmailAttachmentSection";
import { emailPreview, formatEmailContent } from "../lib/email-content";
import { EmailHtmlContent } from "./EmailHtmlContent";
import { NewCaseModal } from "./NewCaseModal";
import { personalTriageQueryKey } from "../lib/personalInboxCache";
import type { Case, Priority } from "../lib/types";
import type { CrmData } from "../lib/crm";
import { combineCrm, emptyCrm, readCrmSelection, useCrmSearch, CrmSearchStatus } from "../lib/crm-search";
import {
  OutlookRecipientPicker,
  emptyRecipientDrafts,
  emptyRecipientState,
  normalizeRecipientState,
  type RecipientDraftState,
  type RecipientOption,
  type RecipientState,
} from "./OutlookRecipientPicker";
import {
  fetchMailboxFolders,
  fetchMailboxMessages,
  fetchMailboxMessageBody,
  fetchMailboxAttachments,
  moveMailboxMessage,
  PersonalInboxError,
  type InboxMode,
  type MailboxMessage,
  type MailboxFolder
} from "../lib/mailbox-api";

export { PersonalInboxError };

const SUPPORT_MAILBOX_EMAIL = "technicalsupport@tiniusolsen.com";

// ---------------------------------------------------------------------------
// Backward-compatibility Types & API helpers
// ---------------------------------------------------------------------------

export interface TriageItem {
  id: number;
  graphMessageId: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  receivedAt: string;
  bodyPreview: string;
  hasAttachments?: boolean;
  isRead?: boolean;
  status: "pending" | "accepted" | "rejected";
  caseId: string | null;
  createdAt: string;
}

export interface PersonalInboxData {
  mailboxEmail: string;
  items: TriageItem[];
}

export async function fetchTriageItems(): Promise<TriageItem[]> {
  const res = await fetch("/api/email-triage");
  if (!res.ok) throw new Error("Failed to load triage queue");
  return res.json() as Promise<TriageItem[]>;
}

export async function fetchSupportTriage(): Promise<PersonalInboxData> {
  return {
    mailboxEmail: SUPPORT_MAILBOX_EMAIL,
    items: await fetchTriageItems(),
  };
}

export async function fetchPersonalTriage(): Promise<PersonalInboxData> {
  const res = await fetch("/api/personal-email-triage");
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new PersonalInboxError(body.error ?? "Failed to load personal inbox", body.code);
  }
  return res.json() as Promise<PersonalInboxData>;
}

export async function fetchPersonalTriageChanges(): Promise<{ changedAt: number }> {
  const res = await fetch("/api/personal-email-triage/changes");
  if (!res.ok) throw new Error("Failed to load personal inbox change marker");
  return res.json() as Promise<{ changedAt: number }>;
}

async function createCaseFromTriage(
  item: MailboxMessage,
  mode: InboxMode,
  reviewed: Record<string, unknown>,
): Promise<CreateCaseResult> {
  const url = item.triageId
    ? `${mode === "personal" ? "/api/personal-email-triage" : "/api/email-triage"}/${item.triageId}/create`
    : `/api/mailbox/messages/${encodeURIComponent(item.graphMessageId)}/create?mode=${mode}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(reviewed),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Case creation failed");
  }
  return res.json() as Promise<CreateCaseResult>;
}

type TriageCaseSuggestion = {
  title: string;
  accountId: string;
  contactId: string | null;
  assetId: string | null;
  assetSerialNumber?: string | null;
  priority: Priority;
  category: string;
  description: string;
  assignedTo?: string;
  suggestedContact: {
    name: string;
    email: string | null;
    phone: string | null;
  } | null;
};

async function analyzeTriageItem(item: MailboxMessage, mode: InboxMode): Promise<TriageCaseSuggestion> {
  const url = item.triageId
    ? `${mode === "personal" ? "/api/personal-email-triage" : "/api/email-triage"}/${item.triageId}/analyze`
    : `/api/mailbox/messages/${encodeURIComponent(item.graphMessageId)}/analyze?mode=${mode}`;
  const res = await fetch(url, { method: "POST" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Email analysis failed");
  }
  return res.json() as Promise<TriageCaseSuggestion>;
}

async function rejectTriageItem(id: number, mode: InboxMode): Promise<void> {
  const base = mode === "personal" ? "/api/personal-email-triage" : "/api/email-triage";
  const res = await fetch(`${base}/${id}/reject`, { method: "POST" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Delete failed");
  }
}

async function getTriageRouting(id: number, mode: InboxMode): Promise<{
  toRecipients: Array<{ address: string; name?: string }>;
  ccRecipients: Array<{ address: string; name?: string }>;
}> {
  const base = mode === "personal" ? "/api/personal-email-triage" : "/api/email-triage";
  const res = await fetch(`${base}/${id}/routing`);
  if (!res.ok) throw new Error("Could not load original recipients");
  return res.json() as Promise<{
    toRecipients: Array<{ address: string; name?: string }>;
    ccRecipients: Array<{ address: string; name?: string }>;
  }>;
}

type SendInput = {
  subject: string; body: string; bodyHtml?: string; toEmail: string; cc?: string; bcc?: string;
  sourceMessageId?: string; replyToMessageId?: string;
  workspaceDraftId?: string; workspaceDraftRevision?: number;
};
type SendResult = { caseHistorySaved?: boolean; workspaceDraftCleanup?: boolean };

async function sendTriageEmail(
  id: number,
  mode: InboxMode,
  input: SendInput,
): Promise<SendResult> {
  const base = mode === "personal" ? "/api/personal-email-triage" : "/api/email-triage";
  const res = await fetch(`${base}/${id}/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const response = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new PersonalInboxError(response.error ?? "Could not send email", response.code);
  }
  return res.json() as Promise<SendResult>;
}

async function getMailboxRouting(messageId: string, mode: InboxMode) {
  const res = await fetch(`/api/mailbox/messages/${encodeURIComponent(messageId)}/routing?mode=${mode}`);
  if (!res.ok) throw new Error("Could not load original recipients");
  return res.json() as Promise<{
    toRecipients: Array<{ address: string; name?: string }>;
    ccRecipients: Array<{ address: string; name?: string }>;
  }>;
}

async function sendMailboxEmail(
  mode: InboxMode,
  input: SendInput,
): Promise<SendResult> {
  const res = await fetch(`/api/mailbox/send?mode=${mode}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const response = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new PersonalInboxError(response.error ?? "Could not send email", response.code);
  }
  return res.json() as Promise<SendResult>;
}

async function deleteMailboxMessage(messageId: string, mode: InboxMode) {
  const res = await fetch(`/api/mailbox/messages/${encodeURIComponent(messageId)}/delete?mode=${mode}`, { method: "POST" });
  if (!res.ok) {
    const response = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(response.error ?? "Could not delete email");
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatReceivedAt(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60_000);
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}h ago`;
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso;
  }
}

const MIN_PANEL_WIDTH = 320;
const MAX_PANEL_WIDTH = 1200;

function clampPanelWidth(width: number): number {
  return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, Math.round(width)));
}

function bareSubject(subject: string): string {
  return subject.replace(/^(\s*(?:re|fw|fwd)\s*:\s*)+/i, "").trim() || subject;
}

function uniqueAddresses(addresses: string[], excluded: Set<string>): string[] {
  const seen = new Set<string>();
  return addresses.filter(address => {
    const normalized = address.trim().toLowerCase();
    if (!normalized || excluded.has(normalized) || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

type InboxComposeAction = "reply" | "replyAll" | "forward";

export type TriageShortcutAction = "create" | "delete";

export interface TriageShortcutRequest {
  action: TriageShortcutAction;
  nonce: number;
}

interface TriageInboxPanelProps {
  onClose: () => void;
  onCaseCreated: (caseId: string) => void;
  fullPage?: boolean;
  mode?: InboxMode;
  agentId?: string;
  cases?: Case[];
  crm?: CrmData;
  onSelectCase?: (caseId: string) => void;
  shortcutRequest?: TriageShortcutRequest | null;
  agentName?: string;
  agentIdentity?: string;
}

export function TriageInboxPanel({
  onClose,
  onCaseCreated,
  fullPage = false,
  mode = "support",
  agentId,
  cases = [],
  crm = { accounts: [], contacts: [], assets: [], serviceLocations: [] },
  onSelectCase,
  shortcutRequest = null,
  agentName = "Support Agent",
  agentIdentity,
}: TriageInboxPanelProps) {
  const queryClient = useQueryClient();
  const sessionKey = useSessionKey();
  const workspace = useEmailWorkspace(mode, sessionKey);
  const readState = useMessageReadState(mode);
  const personalTriageKey = personalTriageQueryKey(agentId ?? "anonymous");

  const [panelWidth, setPanelWidth] = useState<number | null>(fullPage ? null : 900);
  const [isResizing, setIsResizing] = useState(false);
  const resizeStartRef = useRef({ x: 0, width: 0 });

  // Navigation State
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(() => new Set());
  const selectionAnchorRef = useRef<string | null>(null);
  const [daysFilter, setDaysFilter] = useState<"30" | "90" | "all">("30");
  const [searchDraft, setSearchDraft] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  useEffect(() => {
    setSearchDraft("");
    setSearchQuery("");
    setSelectedMessageId(null);
    setSelectedMessageIds(new Set());
    selectionAnchorRef.current = null;
  }, [mode, agentId]);
  const [movingMessageId, setMovingMessageId] = useState<string | null>(null);
  const [moveItem, setMoveItem] = useState<MailboxMessage | null>(null);
  const [bulkMoveItems, setBulkMoveItems] = useState<MailboxMessage[]>([]);
  const [moveDestinationId, setMoveDestinationId] = useState("");
  const [bulkActionPending, setBulkActionPending] = useState(false);
  const [draggedMessageId, setDraggedMessageId] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<string>>(() => new Set());
  const moveListRef = useRef<HTMLDivElement>(null);

  // Compose State
  const [composeItem, setComposeItem] = useState<MailboxMessage | null>(null);
  const [composeAction, setComposeAction] = useState<InboxComposeAction>("reply");
  const [composeSubject, setComposeSubject] = useState("");
  const [composeRecipients, setComposeRecipients] = useState<RecipientState>(() => emptyRecipientState());
  const [composeRecipientSearch, setComposeRecipientSearch] = useState<RecipientDraftState>(() => emptyRecipientDrafts());
  const [composeQuoteHtml, setComposeQuoteHtml] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const composeRequestRef = useRef(0);
  const composeTouchedRef = useRef(false);

  const [busyId, setBusyId] = useState<number | null>(null);
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);
  const [attachItem, setAttachItem] = useState<MailboxMessage | null>(null);
  const [attachCaseId, setAttachCaseId] = useState("");
  const [attachPending, setAttachPending] = useState(false);
  const [reviewItem, setReviewItem] = useState<MailboxMessage | null>(null);
  const [reviewSuggestion, setReviewSuggestion] = useState<TriageCaseSuggestion | null>(null);
  const [reviewCrm, setReviewCrm] = useState<CrmData>(emptyCrm);
  const toSearch = useCrmSearch({ kind: "contact", q: composeRecipientSearch.to }, Boolean(crm.remote && composeItem && composeRecipientSearch.to.trim()));
  const ccSearch = useCrmSearch({ kind: "contact", q: composeRecipientSearch.cc }, Boolean(crm.remote && composeItem && composeRecipientSearch.cc.trim()));
  const bccSearch = useCrmSearch({ kind: "contact", q: composeRecipientSearch.bcc }, Boolean(crm.remote && composeItem && composeRecipientSearch.bcc.trim()));
  const recipientContacts = useMemo(() => combineCrm(crm, toSearch.data, ccSearch.data, bccSearch.data).contacts,
    [crm, toSearch.data, ccSearch.data, bccSearch.data]);
  const handledShortcutNonceRef = useRef(0);

  // Queries
  const { data: foldersData, error: foldersError, isLoading: foldersLoading, refetch: refetchFolders } = useQuery({
    queryKey: ["mailbox", mode, "folders"],
    queryFn: () => fetchMailboxFolders(mode),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
  const directoryQuery = useListDirectoryUsers(undefined, {
    query: {
      queryKey: getListDirectoryUsersQueryKey(),
      staleTime: 5 * 60 * 1000,
    },
  });

  const composeRecipientOptions = useMemo<RecipientOption[]>(() => {
    const seen = new Set<string>();
    const external = recipientContacts
      .filter(contact => Boolean(contact.email))
      .map(contact => ({
        address: contact.email!.trim(),
        label: contact.name,
        detail: "CRM contact",
        kind: "external" as const,
      }));
    const internal = (directoryQuery.data ?? [])
      .filter((user: DirectoryUser) => Boolean(user.email) && user.email!.trim().toLowerCase().endsWith("@tiniusolsen.com"))
      .map((user: DirectoryUser) => ({
        address: user.email!.trim(),
        label: user.displayName,
        detail: user.jobTitle || "Internal",
        kind: "internal" as const,
      }));
    return [...external, ...internal]
      .filter(option => {
        const address = option.address.toLowerCase();
        if (seen.has(address)) return false;
        seen.add(address);
        return true;
      });
  }, [recipientContacts, directoryQuery.data]);

  // Default to first folder if available
  useEffect(() => {
    if (!foldersData?.folders.length) return;
    if (selectedFolderId && foldersData.folders.some(folder => folder.id === selectedFolderId)) return;
    setSelectedFolderId(foldersData.folders.find(folder => folder.id === "inbox")?.id ?? foldersData.folders[0].id);
    setSelectedMessageId(null);
  }, [foldersData, selectedFolderId]);

  const {
    data: messagesData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetching: messagesFetching,
    isLoading: messagesLoading,
    error: messagesError,
    refetch: refetchMessages
  } = useInfiniteQuery({
    queryKey: ["mailbox", mode, selectedFolderId, daysFilter, "messages", searchQuery, mode === "personal" ? agentId : "support"],
    queryFn: ({ pageParam }) => fetchMailboxMessages({
      mode,
      folderId: selectedFolderId!,
      days: daysFilter,
      cursor: pageParam as string | undefined,
      search: searchQuery || undefined,
    }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !!selectedFolderId,
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const messages = useMemo(() => {
    const byId = new Map<string, MailboxMessage>();
    for (const page of messagesData?.pages ?? []) {
      for (const item of page.items) byId.set(item.graphMessageId, item);
    }
    return [...byId.values()];
  }, [messagesData]);
  const selectedMessages = useMemo(
    () => messages.filter(message => selectedMessageIds.has(message.graphMessageId)),
    [messages, selectedMessageIds],
  );
  const selectedMessage = messages.find(m => m.graphMessageId === selectedMessageId);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const previousSelectedRef = useRef<string | null>(null);
  const markReadOnChange = workspace.preferences.markReadOnSelectionChange;
  const markReadMutate = readState.mutate;
  // Captured Outlook behavior (configurable): mark the PREVIOUS message read when selection changes.
  useEffect(() => {
    const previous = previousSelectedRef.current;
    previousSelectedRef.current = selectedMessageId;
    // Only a user click from one message to another counts; deletion, move, case creation,
    // folder change and deselection all go through null and must not mark anything read.
    if (!markReadOnChange || !previous || !selectedMessageId || previous === selectedMessageId) return;
    const previousMessage = messagesRef.current.find(m => m.graphMessageId === previous);
    if (!previousMessage || previousMessage.isRead !== false) return;
    markReadMutate({ messageId: previous, isRead: true }, {
      onError: err => toast.error("Could not mark message read", { description: err instanceof Error ? err.message : String(err) }),
    });
  }, [selectedMessageId, markReadOnChange, markReadMutate]);
  useEffect(() => {
    if (selectedMessageId && !messagesFetching && !selectedMessage) {
      setSelectedMessageId(null);
    }
  }, [messagesFetching, selectedMessage, selectedMessageId]);
  useEffect(() => {
    const visibleIds = new Set(messages.map(message => message.graphMessageId));
    setSelectedMessageIds(previous => {
      const next = new Set([...previous].filter(id => visibleIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
    if (selectionAnchorRef.current && !visibleIds.has(selectionAnchorRef.current)) {
      selectionAnchorRef.current = null;
    }
  }, [messages]);

  const { data: bodyData, isLoading: bodyLoading } = useQuery({
    queryKey: ["mailbox", mode, "message-body", selectedMessageId],
    queryFn: () => fetchMailboxMessageBody(mode, selectedMessageId!),
    enabled: !!selectedMessageId,
  });
  const {
    data: attachmentsData,
    isLoading: attachmentsLoading,
    isError: attachmentsError,
  } = useQuery({
    queryKey: ["mailbox", mode, "message-attachments", selectedMessageId],
    queryFn: () => fetchMailboxAttachments(mode, selectedMessageId!),
    enabled: Boolean(selectedMessageId && selectedMessage?.hasAttachments),
  });

  // Derived mobile view
  let mobileView: "folders" | "messages" | "reading" = "folders";
  if (selectedMessageId) mobileView = "reading";
  else if (selectedFolderId) mobileView = "messages";

  const isPersonalConnectionError = mode === "personal" && (foldersError instanceof PersonalInboxError || messagesError instanceof PersonalInboxError);
  const moveDestinations = useMemo(
    () => (foldersData?.folders ?? []).filter(folder => folder.id !== selectedFolderId),
    [foldersData?.folders, selectedFolderId],
  );
  const folderIds = useMemo(
    () => new Set((foldersData?.folders ?? []).map(folder => folder.id)),
    [foldersData?.folders],
  );
  const foldersByParent = useMemo(() => {
    const grouped = new Map<string | null, MailboxFolder[]>();
    for (const folder of foldersData?.folders ?? []) {
      const parentId = folder.parentId && folderIds.has(folder.parentId) ? folder.parentId : null;
      const siblings = grouped.get(parentId) ?? [];
      siblings.push(folder);
      grouped.set(parentId, siblings);
    }
    return grouped;
  }, [folderIds, foldersData?.folders]);

  const connectMicrosoft = useCallback(() => {
    const popup = window.open(
      "/api/auth/microsoft/begin",
      "connect-microsoft",
      "width=520,height=680",
    );
    if (!popup) {
      toast.error("Popup blocked", { description: "Allow popups for this site, then try connecting Microsoft again." });
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "microsoft-connected") {
        void refetchFolders();
        void refetchMessages();
        toast.success("Microsoft account connected");
      }
      if (event.data?.type === "microsoft-connect-failed") {
        toast.error("Microsoft connection was not completed");
      }
      window.removeEventListener("message", onMessage);
    };
    window.addEventListener("message", onMessage);
  }, [refetchFolders, refetchMessages]);

  function handleResizeStart(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const currentWidth = event.currentTarget.parentElement?.getBoundingClientRect().width ?? window.innerWidth / 2;
    resizeStartRef.current = { x: event.clientX, width: currentWidth };
    setIsResizing(true);
  }

  function handleResizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? 16 : -16;
    const currentWidth = panelWidth ?? window.innerWidth / 2;
    setPanelWidth(clampPanelWidth(currentWidth + delta));
  }

  useEffect(() => {
    if (!isResizing) return;
    function handlePointerMove(event: PointerEvent) {
      setPanelWidth(clampPanelWidth(resizeStartRef.current.width - (event.clientX - resizeStartRef.current.x)));
    }
    function handlePointerUp() { setIsResizing(false); }
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [isResizing]);

  const openCompose = useCallback((item: MailboxMessage, action: InboxComposeAction, options: { resumeOnly?: boolean } = {}) => {
    composeTouchedRef.current = false;
    const requestId = composeRequestRef.current + 1;
    composeRequestRef.current = requestId;
    if (options.resumeOnly) {
      // Fields, body and quote come from the saved Microsoft draft once it loads.
      setComposeItem(item);
      setComposeAction(action);
      setComposeSubject("");
      setComposeRecipients(emptyRecipientState());
      setComposeQuoteHtml("");
      setComposeRecipientSearch(emptyRecipientDrafts());
      return;
    }
    const replyAddress = item.fromEmail.trim();
    const messageBody = bodyData?.bodyHtml || bodyData?.bodyPreview || item.bodyPreview;
    setComposeItem(item);
    setComposeAction(action);
    setComposeSubject(`${action === "forward" ? "FW" : "RE"}: ${bareSubject(item.subject)}`);
    setComposeRecipients(action === "forward"
      ? emptyRecipientState()
      : {
          to: [{
            address: replyAddress,
            label: item.fromName.trim() || replyAddress,
            kind: "external",
          }],
          cc: [],
          bcc: [],
        });
    setComposeQuoteHtml(wrapQuoteHtml(buildQuoteHtml({
      from: item.fromName.trim() || item.fromEmail,
      fromEmail: item.fromEmail,
      sent: new Date(item.receivedAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }),
      subject: item.subject,
      body: messageBody,
    })));
    setComposeRecipientSearch(emptyRecipientDrafts());

    if (action !== "replyAll") return;
    const routingPromise = item.triageId
      ? getTriageRouting(item.triageId, mode)
      : getMailboxRouting(item.graphMessageId, mode);
    void routingPromise.then(routing => {
      const ownMailbox = (foldersData?.mailboxEmail ?? (mode === "personal" ? "" : SUPPORT_MAILBOX_EMAIL)).toLowerCase();
      const sender = item.fromEmail.toLowerCase();
      const additional = uniqueAddresses(
        [...routing.toRecipients, ...routing.ccRecipients].map(recipient => recipient.address),
        new Set([ownMailbox, sender]),
      );
      // A delayed routing lookup must never overwrite resumed or user-edited recipients.
      if (composeRequestRef.current === requestId && !composeTouchedRef.current) {
        setComposeRecipients(previous => normalizeRecipientState({
          ...previous,
          cc: additional.map(address => {
            const known = composeRecipientOptions.find(option => option.address.trim().toLowerCase() === address.trim().toLowerCase());
            return known ?? { address, label: address, kind: "external" as const };
          }),
        }));
      }
    }).catch(() => { });
  }, [bodyData?.bodyHtml, bodyData?.bodyPreview, composeRecipientOptions, foldersData?.mailboxEmail, mode]);

  const handleSend = useCallback(async (draftInput: InboxSendInput): Promise<SendResult | null> => {
    if (!composeItem || composeRecipients.to.length === 0) return null;
    try {
      const input: SendInput = {
        ...draftInput,
        sourceMessageId: composeItem.graphMessageId,
        ...(composeAction !== "forward" ? { replyToMessageId: composeItem.graphMessageId } : {}),
        toEmail: composeRecipients.to.map(recipient => recipient.address).join(","),
        ...(composeRecipients.cc.length > 0 ? { cc: composeRecipients.cc.map(recipient => recipient.address).join(",") } : {}),
        ...(composeRecipients.bcc.length > 0 ? { bcc: composeRecipients.bcc.map(recipient => recipient.address).join(",") } : {}),
      };
      // Sent exactly once: never retried or followed by a draft delete here.
      const result = composeItem.triageId
        ? await sendTriageEmail(composeItem.triageId, mode, input)
        : await sendMailboxEmail(mode, input);
      if (result.caseHistorySaved === false) toast.warning("Email sent; shared case history is awaiting recovery. Do not resend.");
      else toast.success(mode === "personal" ? "Email sent from your personal mailbox." : "Email sent from the support mailbox.");
      void queryClient.invalidateQueries({ queryKey: ["email-workspace"] });
      return result;
    } catch (err) {
      const needsReconnect = mode === "personal"
        && err instanceof PersonalInboxError
        && err.code === "personal_mail_send_permission_required";
      toast.error("Failed to send email", {
        description: err instanceof Error ? err.message : String(err),
        ...(needsReconnect
          ? { action: { label: "Reconnect Microsoft", onClick: connectMicrosoft } }
          : {}),
      });
      return null;
    }
  }, [composeAction, composeItem, composeRecipients, connectMicrosoft, mode, queryClient]);

  const resumeInboxDraft = useCallback(async (saved: DraftSummary) => {
    if (!saved.sourceMessageId || saved.action === "new") {
      toast.info("This draft has no source message to reopen");
      return;
    }
    const action = saved.action as InboxComposeAction;
    let source = messagesRef.current.find(m => m.graphMessageId === saved.sourceMessageId);
    if (!source) {
      // Not in the paginated list: load the real message from the native API. Never invent a source.
      try {
        const body = await fetchMailboxMessageBody(mode, saved.sourceMessageId);
        if (!body) throw new Error("The original message was not returned");
        const loaded = body as unknown as Partial<MailboxMessage>;
        source = {
          graphMessageId: saved.sourceMessageId,
          fromEmail: loaded.fromEmail ?? "", fromName: loaded.fromName ?? "",
          subject: loaded.subject ?? "", receivedAt: loaded.receivedAt ?? saved.updatedAt,
          bodyPreview: body.bodyPreview ?? "", folderId: "",
        } as MailboxMessage;
      } catch (err) {
        toast.error("Draft could not be opened", {
          description: `The original message could not be loaded (${err instanceof Error ? err.message : String(err)}). Your current editor was left unchanged and the saved draft is untouched.`,
        });
        return;
      }
    }
    openCompose(source, action, { resumeOnly: true });
  }, [mode, openCompose]);
  const resumeInboxDraftRef = useRef(resumeInboxDraft);
  resumeInboxDraftRef.current = resumeInboxDraft;
  const sessionKeyRef = useRef(sessionKey);
  sessionKeyRef.current = sessionKey;
  useEffect(() => {
    if (!sessionKey) return;
    const handle = (request: DraftResumeRequest) => {
      if (request.draft.caseId || request.mode !== mode || request.sessionKey !== sessionKeyRef.current) return;
      clearPendingResume(request);
      runWithComposeGuard(() => { void resumeInboxDraftRef.current(request.draft); });
    };
    const pending = peekPendingResume();
    if (pending) handle(pending);
    return subscribeDraftResume(handle);
  }, [mode, sessionKey]);

  const handleCreate = useCallback(async (item: MailboxMessage) => {
    if (item.associatedCaseId || busyId !== null || busyMessageId !== null) return;
    if (item.triageId) setBusyId(item.triageId);
    else setBusyMessageId(item.graphMessageId);
    try {
      const suggestion = await analyzeTriageItem(item, mode);
      setReviewCrm(crm.remote ? { ...crm, ...combineCrm(crm, await readCrmSelection(suggestion)) } : crm);
      setReviewItem(item);
      setReviewSuggestion(suggestion);
    } catch (err) {
      toast.error("Failed to create case", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyId(null);
      setBusyMessageId(null);
    }
  }, [busyId, busyMessageId, mode, crm]);

  const handleReject = useCallback(async (item: MailboxMessage) => {
    if (busyId !== null || busyMessageId !== null) return;
    if (item.triageId) setBusyId(item.triageId);
    else setBusyMessageId(item.graphMessageId);
    try {
      if (item.triageId) await rejectTriageItem(item.triageId, mode);
      else await deleteMailboxMessage(item.graphMessageId, mode);
      await queryClient.invalidateQueries({ queryKey: mode === "personal" ? personalTriageKey : ["email-triage"] });
      await queryClient.invalidateQueries({ queryKey: ["mailbox", mode] });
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
      setBusyMessageId(null);
    }
  }, [busyId, busyMessageId, queryClient, mode, personalTriageKey]);

  // App-level shortcuts use the same handlers as the visible inbox buttons,
  // preserving the mailbox-specific delete behavior and loading states.
  useEffect(() => {
    if (!shortcutRequest || shortcutRequest.nonce <= handledShortcutNonceRef.current) return;
    handledShortcutNonceRef.current = shortcutRequest.nonce;
    if (!selectedMessage) {
      toast.info("Select an email first", {
        description: shortcutRequest.action === "create"
          ? "Choose an email to create a case from."
          : "Choose an email to move to Deleted Items.",
      });
      return;
    }
    if (shortcutRequest.action === "create") {
      if (selectedMessage.associatedCaseId) {
        toast.info("Case creation unavailable", {
          description: `This email is already linked to ${selectedMessage.associatedCaseId}.`,
        });
        return;
      }
      void handleCreate(selectedMessage);
    } else {
      void handleReject(selectedMessage);
    }
  }, [handleCreate, handleReject, selectedMessage, shortcutRequest]);

  const closeMovePicker = useCallback(() => {
    if (movingMessageId || bulkActionPending) return;
    setMoveItem(null);
    setBulkMoveItems([]);
    setMoveDestinationId("");
  }, [bulkActionPending, movingMessageId]);

  const openMovePicker = useCallback((item: MailboxMessage) => {
    const firstDestination = foldersData?.folders.find(folder => folder.id !== item.folderId)?.id ?? "";
    setMoveItem(item);
    setBulkMoveItems([]);
    setMoveDestinationId(firstDestination);
    setTimeout(() => moveListRef.current?.focus(), 0);
  }, [foldersData?.folders]);

  const openBulkMovePicker = useCallback(() => {
    if (selectedMessages.length === 0) return;
    const firstDestination = foldersData?.folders.find(folder => folder.id !== selectedFolderId)?.id ?? "";
    setMoveItem(null);
    setBulkMoveItems(selectedMessages);
    setMoveDestinationId(firstDestination);
    setTimeout(() => moveListRef.current?.focus(), 0);
  }, [foldersData?.folders, selectedFolderId, selectedMessages]);

  const handleMove = useCallback(async (item: MailboxMessage, destinationFolderId: string) => {
    if (movingMessageId || !destinationFolderId || destinationFolderId === item.folderId) return;
    const destinationFolder = foldersData?.folders.find(folder => folder.id === destinationFolderId);
    if (!destinationFolder) return;
    setMovingMessageId(item.graphMessageId);
    try {
      await moveMailboxMessage(mode, item.graphMessageId, destinationFolderId);
      await queryClient.invalidateQueries({ queryKey: ["mailbox", mode] });
      if (selectedMessageId === item.graphMessageId) setSelectedMessageId(null);
      toast.success("Email moved", {
        description: `Moved to ${destinationFolder.displayName}.`,
      });
      setMoveItem(null);
      setMoveDestinationId("");
    } catch (err) {
      toast.error("Move failed", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setMovingMessageId(null);
      setDraggedMessageId(null);
      setDragOverFolderId(null);
    }
  }, [foldersData?.folders, mode, movingMessageId, queryClient, selectedMessageId]);

  const clearMultiSelection = useCallback(() => {
    setSelectedMessageIds(new Set());
    selectionAnchorRef.current = null;
  }, []);

  const handleBulkMove = useCallback(async (destinationFolderId: string) => {
    if (bulkActionPending || bulkMoveItems.length === 0 || !destinationFolderId) return;
    const destinationFolder = foldersData?.folders.find(folder => folder.id === destinationFolderId);
    if (!destinationFolder) return;
    setBulkActionPending(true);
    const results = await Promise.allSettled(
      bulkMoveItems.map(item => moveMailboxMessage(mode, item.graphMessageId, destinationFolderId)),
    );
    const succeededIds = new Set(
      bulkMoveItems.filter((_, index) => results[index].status === "fulfilled").map(item => item.graphMessageId),
    );
    const failed = results.length - succeededIds.size;
    if (succeededIds.has(selectedMessageId ?? "")) setSelectedMessageId(null);
    setSelectedMessageIds(previous => new Set([...previous].filter(id => !succeededIds.has(id))));
    await queryClient.invalidateQueries({ queryKey: ["mailbox", mode] });
    if (succeededIds.size > 0) {
      toast.success(`${succeededIds.size} email${succeededIds.size === 1 ? "" : "s"} moved`, {
        description: `Moved to ${destinationFolder.displayName}.`,
      });
    }
    if (failed > 0) {
      toast.error(`${failed} email${failed === 1 ? "" : "s"} could not be moved`, {
        description: "The failed messages remain selected so you can try again.",
      });
    }
    setBulkMoveItems([]);
    setMoveDestinationId("");
    setBulkActionPending(false);
  }, [bulkActionPending, bulkMoveItems, foldersData?.folders, mode, queryClient, selectedMessageId]);

  const handleBulkDelete = useCallback(async () => {
    if (bulkActionPending || selectedMessages.length === 0) return;
    setBulkActionPending(true);
    const results = await Promise.allSettled(selectedMessages.map(item =>
      item.triageId
        ? rejectTriageItem(item.triageId, mode)
        : deleteMailboxMessage(item.graphMessageId, mode),
    ));
    const succeededIds = new Set(
      selectedMessages.filter((_, index) => results[index].status === "fulfilled").map(item => item.graphMessageId),
    );
    const failed = results.length - succeededIds.size;
    if (succeededIds.has(selectedMessageId ?? "")) setSelectedMessageId(null);
    setSelectedMessageIds(previous => new Set([...previous].filter(id => !succeededIds.has(id))));
    await queryClient.invalidateQueries({ queryKey: mode === "personal" ? personalTriageKey : ["email-triage"] });
    await queryClient.invalidateQueries({ queryKey: ["mailbox", mode] });
    if (succeededIds.size > 0) {
      toast.success(`${succeededIds.size} email${succeededIds.size === 1 ? "" : "s"} deleted`, {
        description: "Moved to Deleted Items.",
      });
    }
    if (failed > 0) {
      toast.error(`${failed} email${failed === 1 ? "" : "s"} could not be deleted`, {
        description: "The failed messages remain selected so you can try again.",
      });
    }
    setBulkActionPending(false);
  }, [bulkActionPending, mode, personalTriageKey, queryClient, selectedMessageId, selectedMessages]);

  function handleMessageClick(
    event: ReactMouseEvent<HTMLButtonElement>,
    item: MailboxMessage,
  ) {
    const itemIndex = messages.findIndex(message => message.graphMessageId === item.graphMessageId);
    if (event.shiftKey && selectionAnchorRef.current) {
      const anchorIndex = messages.findIndex(message => message.graphMessageId === selectionAnchorRef.current);
      if (anchorIndex >= 0 && itemIndex >= 0) {
        const [start, end] = anchorIndex <= itemIndex ? [anchorIndex, itemIndex] : [itemIndex, anchorIndex];
        setSelectedMessageIds(previous => {
          const next = event.ctrlKey || event.metaKey ? new Set(previous) : new Set<string>();
          messages.slice(start, end + 1).forEach(message => next.add(message.graphMessageId));
          return next;
        });
        setSelectedMessageId(item.graphMessageId);
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) {
      setSelectedMessageIds(previous => {
        const next = new Set(previous);
        if (next.has(item.graphMessageId)) next.delete(item.graphMessageId);
        else next.add(item.graphMessageId);
        return next;
      });
      selectionAnchorRef.current = item.graphMessageId;
      setSelectedMessageId(item.graphMessageId);
      return;
    }
    clearMultiSelection();
    selectionAnchorRef.current = item.graphMessageId;
    setSelectedMessageId(item.graphMessageId);
  }

  function handleMessageKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, item: MailboxMessage) {
    if (event.key.toLowerCase() !== "v" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    openMovePicker(item);
  }

  function handleFolderDragOver(event: ReactDragEvent<HTMLButtonElement>, folderId: string) {
    if (!draggedMessageId || folderId === selectedFolderId || movingMessageId) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    setDragOverFolderId(folderId);
  }

  function handleFolderDrop(event: ReactDragEvent<HTMLButtonElement>, folderId: string) {
    event.preventDefault();
    const messageId = draggedMessageId ?? event.dataTransfer.getData("text/plain");
    const item = messages.find(message => message.graphMessageId === messageId);
    setDragOverFolderId(null);
    if (item && folderId !== item.folderId) void handleMove(item, folderId);
  }

  function renderFolderRows(parentId: string | null, depth = 0, ancestors = new Set<string>()): React.ReactNode {
    return (foldersByParent.get(parentId) ?? []).map(folder => {
      if (ancestors.has(folder.id)) return null;
      const children = foldersByParent.get(folder.id) ?? [];
      const isCollapsed = collapsedFolderIds.has(folder.id);
      const nextAncestors = new Set(ancestors).add(folder.id);
      return (
        <div key={folder.id}>
          <div className="relative">
            {children.length > 0 && (
              <button
                type="button"
                aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${folder.displayName}`}
                aria-expanded={!isCollapsed}
                onClick={() => setCollapsedFolderIds(previous => {
                  const next = new Set(previous);
                  if (next.has(folder.id)) next.delete(folder.id);
                  else next.add(folder.id);
                  return next;
                })}
                className="absolute top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-black/5 hover:text-foreground"
                style={{ left: `${depth * 16 + 4}px` }}
              >
                {isCollapsed
                  ? <ChevronRight className="h-3.5 w-3.5" />
                  : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            )}
            <button
              type="button"
              onDragOver={event => handleFolderDragOver(event, folder.id)}
              onDragEnter={event => handleFolderDragOver(event, folder.id)}
              onDragLeave={() => setDragOverFolderId(current => current === folder.id ? null : current)}
              onDrop={event => handleFolderDrop(event, folder.id)}
              onClick={() => {
                setSelectedFolderId(folder.id);
                setSelectedMessageId(null);
                clearMultiSelection();
              }}
              aria-label={`Move messages to ${folder.displayName}`}
              className={`w-full flex items-center justify-between py-2 pr-3 rounded-md text-sm transition-colors ${
                dragOverFolderId === folder.id
                  ? "bg-[#D6E4FF] text-primary font-semibold ring-2 ring-primary/30"
                  : selectedFolderId === folder.id ? "bg-[#E8EEFF] text-primary font-medium" : "text-foreground hover:bg-[#F0F2F5]"
              }`}
              style={{ paddingLeft: `${depth * 16 + (children.length > 0 ? 32 : 12)}px` }}
            >
              <div className="flex items-center gap-2 truncate">
                <FolderOpen className="w-4 h-4 opacity-70 shrink-0" />
                <span className="truncate">{folder.displayName}</span>
              </div>
              {folder.unreadItemCount > 0 && (
                <span className="text-[11px] font-bold bg-primary text-white px-1.5 rounded-full leading-relaxed">
                  {folder.unreadItemCount}
                </span>
              )}
            </button>
          </div>
          {!isCollapsed && renderFolderRows(folder.id, depth + 1, nextAncestors)}
        </div>
      );
    });
  }

  const handleAttach = useCallback(async () => {
    if (!attachItem || !attachCaseId || attachPending) return;
    setAttachPending(true);
    try {
      const res = await fetch(`/api/email/${encodeURIComponent(attachCaseId)}/attach`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ graphMessageId: attachItem.graphMessageId, mailbox: mode === "personal" ? "personal" : "shared" }),
      });
      if (!res.ok) {
        const response = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(response.error ?? "Could not attach email");
      }
      toast.success("Email attached to case", { description: attachCaseId });
      setAttachItem(null);
      setAttachCaseId("");
      await queryClient.invalidateQueries({ queryKey: ["mailbox", mode] });
    } catch (err) {
      toast.error("Failed to attach email", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setAttachPending(false);
    }
  }, [attachCaseId, attachItem, attachPending, mode, queryClient]);

  // Folder Pane Render
  const folderPane = (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 shrink-0 border-b border-[#E5E5EA]">
        <h2 className="text-[13px] font-bold text-muted-foreground uppercase tracking-wider">
          {mode === "personal" ? "Personal folders" : "Folders"}
        </h2>
          <span className="text-[10px] text-muted-foreground/70">Drop or press V</span>
      </div>
      <div className="flex-1 overflow-y-auto py-2">
        {foldersLoading ? (
          <div className="px-4 py-4 text-xs text-muted-foreground text-center">Loading folders...</div>
        ) : isPersonalConnectionError ? (
          <div className="flex flex-col items-center justify-center p-4 gap-3 text-center">
            <span className="text-xs text-red-600">{(foldersError as any)?.message ?? "Connection required"}</span>
            <button
              onClick={connectMicrosoft}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary/90"
            >
              Reconnect
            </button>
          </div>
        ) : foldersError ? (
          <div className="px-4 py-4 text-xs text-red-600 text-center">Failed to load folders</div>
        ) : foldersData?.folders.length === 0 ? (
          <div className="px-4 py-4 text-xs text-muted-foreground text-center">No folders found</div>
        ) : (
          <div className="space-y-0.5 px-2">
            {renderFolderRows(null)}
          </div>
        )}
      </div>
    </div>
  );

  // Message List Pane Render
  const messagePane = (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 shrink-0 border-b border-[#E5E5EA]">
        <button className="@[800px]:hidden p-1 -ml-1 text-muted-foreground hover:bg-black/5 rounded" onClick={() => setSelectedFolderId(null)}>
          <ChevronLeft className="w-5 h-5" />
        </button>
        <h2 className="text-[13px] font-bold text-muted-foreground uppercase tracking-wider flex-1 truncate">
          {foldersData?.folders.find(f => f.id === selectedFolderId)?.displayName ?? "Messages"}
        </h2>
        <select
          value={daysFilter}
          onChange={e => {
            setDaysFilter(e.target.value as "30"|"90"|"all");
            setSelectedMessageId(null);
            clearMultiSelection();
          }}
          className="text-xs border border-[#E5E5EA] rounded px-1.5 py-1 bg-white outline-none cursor-pointer"
        >
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="all">All time</option>
        </select>
      </div>
      <form
        role="search"
        aria-label="Email search"
        className="shrink-0 border-b border-[#E5E5EA] px-3 py-2.5"
        onSubmit={event => {
          event.preventDefault();
          setSearchQuery(searchDraft.trim());
          setSelectedMessageId(null);
          clearMultiSelection();
        }}
      >
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="search"
              aria-label={mode === "personal" ? "Search personal emails" : "Search Tech Support emails"}
              placeholder="Sender, subject, or message text"
              maxLength={256}
              value={searchDraft}
              onChange={event => setSearchDraft(event.target.value)}
              className="w-full rounded-md border border-[#D7DBE0] bg-white py-2 pl-8 pr-2 text-xs outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>
          <button type="submit" className="rounded-md bg-primary px-2.5 py-2 text-xs font-semibold text-primary-foreground">
            Search
          </button>
          {(searchDraft || searchQuery) && (
            <button
              type="button"
              aria-label="Clear email search"
              title="Clear search"
              onClick={() => {
                setSearchDraft("");
                setSearchQuery("");
                setSelectedMessageId(null);
                clearMultiSelection();
              }}
              className="rounded p-1.5 text-muted-foreground hover:bg-black/5"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <p className="mt-1.5 break-words text-[10px] text-muted-foreground">
          {searchQuery ? `Results for “${searchQuery}”. ` : ""}Search this folder and date range · Up to 1,000 matches
        </p>
      </form>
      {selectedMessageIds.size > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 border-b border-[#D7DBE0] bg-[#F0F6FF] px-3 py-2"
          data-testid="mailbox-bulk-toolbar"
        >
          <span className="mr-auto text-xs font-semibold text-primary">
            {selectedMessageIds.size} selected
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedMessageIds(new Set(messages.map(message => message.graphMessageId)));
              selectionAnchorRef.current = messages[0]?.graphMessageId ?? null;
            }}
            disabled={selectedMessageIds.size === messages.length || bulkActionPending}
            className="rounded border border-[#D7DBE0] bg-white px-2 py-1 text-xs font-semibold hover:bg-[#F5F7FA] disabled:opacity-50"
          >
            Select all
          </button>
          <button
            type="button"
            onClick={openBulkMovePicker}
            disabled={bulkActionPending || moveDestinations.length === 0}
            className="inline-flex items-center gap-1 rounded border border-[#D7DBE0] bg-white px-2 py-1 text-xs font-semibold hover:bg-[#F5F7FA] disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5" /> Move
          </button>
          <button
            type="button"
            onClick={() => void handleBulkDelete()}
            disabled={bulkActionPending}
            className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
          >
            {bulkActionPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            Delete
          </button>
          <button
            type="button"
            onClick={clearMultiSelection}
            disabled={bulkActionPending}
            className="px-1 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            Clear
          </button>
        </div>
      )}
      <div className="flex-1 overflow-y-auto divide-y-2 divide-[#CBD5E1]">
        {messagesLoading && !messages.length ? (
          <div className="p-4 text-xs text-muted-foreground text-center">Loading messages...</div>
        ) : messagesError ? (
          <div className="p-4 text-xs text-red-600 text-center">Failed to load messages</div>
        ) : messages.length === 0 ? (
          <div className="p-6 text-center text-muted-foreground">
            <Inbox className="w-8 h-8 opacity-20 mx-auto mb-2" />
            <span className="text-xs">{searchQuery ? "No emails match this search. Try other words or select All time." : "No messages found."}</span>
          </div>
        ) : (
          <>
            {messages.map(item => (
              <button
                key={item.graphMessageId}
                 type="button"
                 draggable={movingMessageId !== item.graphMessageId}
                 onDragStart={event => {
                   setDraggedMessageId(item.graphMessageId);
                   if (event.dataTransfer) {
                     event.dataTransfer.setData("text/plain", item.graphMessageId);
                     event.dataTransfer.effectAllowed = "move";
                   }
                 }}
                 onDragEnd={() => {
                   setDraggedMessageId(null);
                   setDragOverFolderId(null);
                 }}
                 onKeyDown={event => handleMessageKeyDown(event, item)}
                onClick={event => handleMessageClick(event, item)}
                 aria-label={`${item.subject || "(no subject)"}. Ctrl or Command click to toggle selection; Shift click to select a range; press V to move.`}
                 aria-pressed={selectedMessageIds.has(item.graphMessageId)}
                 className={`w-full text-left px-4 py-3 flex flex-col gap-1 border-b-2 border-[#CBD5E1] last:border-b-0 transition-colors ${
                  selectedMessageIds.has(item.graphMessageId)
                    ? "bg-[#E8EEFF] ring-1 ring-inset ring-primary/30"
                    : selectedMessageId === item.graphMessageId
                    ? "bg-[#F0F6FF]"
                     : draggedMessageId === item.graphMessageId ? "bg-[#E8EEFF] opacity-70" : !item.isRead ? "bg-white" : "bg-[#FAFAFC]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {selectedMessageIds.has(item.graphMessageId)
                      ? <CheckSquare2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      : <Square className="h-4 w-4 shrink-0 text-muted-foreground/50" aria-hidden="true" />}
                    <span className={`text-sm truncate ${!item.isRead ? "font-bold text-foreground" : "font-medium text-muted-foreground"}`}>
                      {item.fromName || item.fromEmail}
                    </span>
                  </span>
                   <span className="flex items-center gap-1 text-[11px] text-muted-foreground whitespace-nowrap pt-0.5">
                     {item.hasAttachments && <Paperclip className="h-3 w-3" aria-label="Has attachments" />}
                    {formatReceivedAt(item.receivedAt)}
                  </span>
                </div>
                <div className="text-[13px] font-bold leading-snug text-foreground">
                  {item.subject || "(no subject)"}
                </div>
                {item.associatedCaseId && (
                  <span className="mt-1 inline-flex w-fit items-center gap-1 rounded-full bg-[#E8EEFF] px-2 py-0.5 text-[10px] font-semibold text-primary">
                    <Link2 className="h-3 w-3" />
                    {item.associatedCaseId}
                  </span>
                )}
                <div className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                  {item.bodyPreview || "No preview available."}
                </div>
              </button>
            ))}
            {hasNextPage && (
              <button
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
                className="w-full text-center py-3 text-xs font-semibold text-primary hover:bg-[#F0F6FF] disabled:opacity-50"
              >
                {isFetchingNextPage ? "Loading more..." : "Load more"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );

  // Reading Pane Render
  const readingPane = (
    <div className="flex flex-col h-full overflow-hidden">
      {!selectedMessage ? (
        <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground">
          <Inbox className="w-12 h-12 opacity-20 mb-3" />
          <p className="text-sm font-medium">Select a message to read</p>
        </div>
      ) : (
        <>
          <div className="shrink-0 px-6 pt-5 pb-4 border-b border-[#E5E5EA]">
            <div className="flex items-start justify-between gap-4">
              <button className="@[600px]:hidden p-1 -ml-2 mb-2 text-muted-foreground hover:bg-black/5 rounded" onClick={() => setSelectedMessageId(null)}>
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  disabled={readState.isPending}
                  onClick={() => readState.mutate(
                    { messageId: selectedMessage.graphMessageId, isRead: selectedMessage.isRead === false },
                    { onError: err => toast.error("Could not update read state", { description: err instanceof Error ? err.message : String(err) }) },
                  )}
                  data-testid="button-toggle-read"
                  className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-black/5 disabled:opacity-50"
                >
                  {selectedMessage.isRead === false ? <MailOpen className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}
                  {selectedMessage.isRead === false ? "Mark as read" : "Mark as unread"}
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="Email settings"
                  title="Email settings and signatures"
                  data-testid="button-email-settings"
                  className="rounded p-1.5 text-muted-foreground hover:bg-black/5"
                >
                  <Settings2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            <h1 className="text-xl font-bold text-foreground leading-tight mb-4">
              {selectedMessage.subject || "(no subject)"}
            </h1>
            {selectedMessage.associatedCaseId && (
              <button
                type="button"
                onClick={() => onSelectCase?.(selectedMessage.associatedCaseId!)}
                className="mb-3 inline-flex items-center gap-1.5 self-start rounded-full bg-[#E8EEFF] px-2.5 py-1 text-xs font-semibold text-primary hover:bg-[#D6E4FF]"
              >
                <Link2 className="h-3.5 w-3.5" />
                Linked to {selectedMessage.associatedCaseId}
              </button>
            )}
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold bg-[#E8EEFF] text-primary shrink-0">
                  {(selectedMessage.fromName || selectedMessage.fromEmail).charAt(0)}
                </div>
                <div>
                  <div className="text-sm font-semibold text-foreground">
                    {selectedMessage.fromName || selectedMessage.fromEmail}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {selectedMessage.fromEmail}
                  </div>
                </div>
              </div>
              <div className="text-xs text-muted-foreground whitespace-nowrap">
                {formatReceivedAt(selectedMessage.receivedAt)}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-5">
                <button
                  type="button"
                  onClick={() => openCompose(selectedMessage, "reply")}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#D7DBE0] px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-[#F5F7FA]"
                >
                  <Reply className="h-3.5 w-3.5" />
                  Reply
                </button>
                <button
                  type="button"
                  onClick={() => openCompose(selectedMessage, "replyAll")}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#D7DBE0] px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-[#F5F7FA]"
                >
                  <ReplyAll className="h-3.5 w-3.5" />
                  Reply all
                </button>
                <button
                  type="button"
                  onClick={() => openCompose(selectedMessage, "forward")}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#D7DBE0] px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-[#F5F7FA]"
                >
                  <Forward className="h-3.5 w-3.5" />
                  Forward
                </button>

                <div className="flex-1" />

                <button
                  type="button"
                  onClick={() => {
                    setAttachItem(selectedMessage);
                    setAttachCaseId(selectedMessage.associatedCaseId ?? "");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#D7DBE0] px-3 py-1.5 text-xs font-semibold text-primary hover:bg-[#F0F6FF]"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {selectedMessage.associatedCaseId ? "Attach to another case" : "Attach to existing case"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleReject(selectedMessage)}
                  disabled={busyId !== null || busyMessageId !== null}
                  title="Move to Deleted Items (Ctrl/Cmd+Shift+Delete)"
                  aria-keyshortcuts="Control+Shift+Delete Meta+Shift+Delete"
                  className="inline-flex items-center gap-1.5 rounded-md border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreate(selectedMessage)}
                  disabled={busyId !== null || busyMessageId !== null || Boolean(selectedMessage.associatedCaseId)}
                  title={selectedMessage.associatedCaseId ? `Already linked to ${selectedMessage.associatedCaseId}` : "Create case (Ctrl+Alt+C)"}
                  aria-keyshortcuts="Control+Alt+C"
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-50"
                >
                  {(selectedMessage.triageId ? busyId === selectedMessage.triageId : busyMessageId === selectedMessage.graphMessageId) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  Create Case
                </button>
              </div>
          </div>
          {selectedMessage.hasAttachments && (
            <EmailAttachmentSection
              attachments={attachmentsData?.attachments}
              isLoading={attachmentsLoading}
              error={attachmentsError}
              emptyMessage="This email has attachments, but their files are no longer available to open."
              getViewUrl={attachment => `/api/mailbox/messages/${encodeURIComponent(
                selectedMessage.graphMessageId,
              )}/attachments/${encodeURIComponent(attachment.id)}/view?mode=${mode}`}
              testId={`mailbox-attachments-${selectedMessage.graphMessageId}`}
              attachmentTestId={attachment => `mailbox-attachment-view-${selectedMessage.graphMessageId}-${attachment.id}`}
            />
          )}

          <div className="flex-1 overflow-y-auto px-6 py-5 min-h-0">
            {bodyLoading ? (
              <div className="text-sm text-muted-foreground animate-pulse">Loading message content...</div>
            ) : bodyData?.bodyHtml || bodyData?.bodyPreview ? (
              <EmailHtmlContent
                html={bodyData.bodyHtml || bodyData.bodyPreview || ""}
                className="text-sm text-foreground"
                testId="triage-email-html-body"
              />
            ) : (
              <EmailHtmlContent
                html={selectedMessage.bodyPreview}
                className="text-sm text-foreground"
                testId="triage-email-html-body"
              />
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <>
      <Dialog open={moveItem !== null || bulkMoveItems.length > 0} onOpenChange={open => { if (!open) closeMovePicker(); }}>
        <DialogContent className="max-w-md" data-testid="move-message-dialog">
          <DialogHeader>
            <DialogTitle>{bulkMoveItems.length > 0 ? `Move ${bulkMoveItems.length} emails` : "Move email"}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {bulkMoveItems.length > 0
              ? "Choose a destination folder for the selected emails."
              : `Choose a folder for “${moveItem?.subject || "(no subject)"}”.`}
          </p>
          {moveDestinations.length === 0 ? (
            <p className="rounded-md bg-[#F0F2F5] px-3 py-2 text-sm text-muted-foreground">
              No other folders are available.
            </p>
          ) : (
            <div
              ref={moveListRef}
              role="listbox"
              aria-label="Move destination folder"
              tabIndex={0}
              data-testid="move-folder-list"
              onKeyDown={event => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeMovePicker();
                  return;
                }
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const currentIndex = Math.max(0, moveDestinations.findIndex(folder => folder.id === moveDestinationId));
                  const delta = event.key === "ArrowDown" ? 1 : -1;
                  const nextIndex = Math.max(0, Math.min(moveDestinations.length - 1, currentIndex + delta));
                  setMoveDestinationId(moveDestinations[nextIndex].id);
                  return;
                }
                if (event.key === "Enter" && (moveItem || bulkMoveItems.length > 0) && moveDestinationId) {
                  event.preventDefault();
                  if (bulkMoveItems.length > 0) void handleBulkMove(moveDestinationId);
                  else if (moveItem) void handleMove(moveItem, moveDestinationId);
                }
              }}
              className="max-h-60 overflow-y-auto rounded-md border border-[#D7DBE0] p-1 outline-none focus:ring-2 focus:ring-primary/30"
            >
              {moveDestinations.map(folder => (
                <button
                  key={folder.id}
                  type="button"
                  role="option"
                  aria-selected={folder.id === moveDestinationId}
                  onClick={() => setMoveDestinationId(folder.id)}
                  className={`w-full rounded px-3 py-2 text-left text-sm ${
                    folder.id === moveDestinationId ? "bg-[#E8EEFF] text-primary font-semibold" : "hover:bg-[#F5F7FA]"
                  }`}
                >
                  {folder.displayName}
                </button>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={closeMovePicker} disabled={movingMessageId !== null || bulkActionPending} className="rounded-md border border-[#D7DBE0] px-3 py-2 text-sm font-semibold hover:bg-[#F5F7FA] disabled:opacity-50">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (bulkMoveItems.length > 0) void handleBulkMove(moveDestinationId);
                else if (moveItem) void handleMove(moveItem, moveDestinationId);
              }}
              disabled={(!moveItem && bulkMoveItems.length === 0) || !moveDestinationId || movingMessageId !== null || bulkActionPending || moveDestinations.length === 0}
              data-testid="move-folder-confirm"
              className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-50"
            >
              {movingMessageId || bulkActionPending ? <><Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" /> Moving…</> : "Move"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={attachItem !== null} onOpenChange={open => {
        if (!open && !attachPending) {
          setAttachItem(null);
          setAttachCaseId("");
        }
      }}>
        <DialogContent className="max-w-md" data-testid="attach-existing-case-dialog">
          <DialogHeader>
            <DialogTitle>Attach to existing case</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Choose the case that should include “{attachItem?.subject}”.</p>
            <select
              value={attachCaseId}
              onChange={event => setAttachCaseId(event.target.value)}
              data-testid="attach-existing-case-select"
              className="w-full rounded-md border border-[#D7DBE0] bg-white px-3 py-2 text-sm"
            >
              <option value="">Select a case…</option>
              {cases.map(caseData => (
                <option key={caseData.id} value={caseData.id}>
                  {caseData.id} — {caseData.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handleAttach()}
              disabled={!attachCaseId || attachPending}
              data-testid="btn-confirm-attach-existing-case"
              className="w-full rounded-md bg-primary px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {attachPending ? "Attaching…" : "Attach email"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <EmailSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        mode={mode}
        sessionKey={sessionKey}
      />
      <InboxComposeDialog
        item={composeItem}
        action={composeAction}
        mode={mode}
        sessionKey={sessionKey}
        senderLabel={mode === "personal" ? foldersData?.mailboxEmail ?? "your personal mailbox" : SUPPORT_MAILBOX_EMAIL}
        quoteHtml={composeQuoteHtml}
        subject={composeSubject}
        onSubjectChange={setComposeSubject}
        recipients={composeRecipients}
        onRecipientsChange={next => { composeTouchedRef.current = true; setComposeRecipients(next); }}
        onDraftResumed={() => { composeTouchedRef.current = true; }}
        recipientSearch={composeRecipientSearch}
        onRecipientSearchChange={setComposeRecipientSearch}
        recipientOptions={composeRecipientOptions}
        directoryLoading={directoryQuery.isLoading}
        directoryError={directoryQuery.isError}
        crmSearchStatus={crm.remote && <>{[toSearch, ccSearch, bccSearch].map((search, i) =>
          <CrmSearchStatus key={i} search={search} label={`${["To", "Cc", "Bcc"][i]} contacts`} />)}</>}
        onSend={handleSend}
        onClose={() => { composeRequestRef.current += 1; setComposeItem(null); }}
      />

      {reviewItem && reviewSuggestion && (
        <NewCaseModal
          crm={reviewCrm}
          agentName={agentName}
          agentIdentity={agentIdentity}
          initialAccount={reviewCrm.accounts.find(account => account.id === reviewSuggestion.accountId) ?? null}
          initialContact={reviewCrm.contacts.find(contact => contact.id === reviewSuggestion.contactId) ?? null}
          initialAsset={reviewCrm.assets.find(asset => asset.id === reviewSuggestion.assetId) ?? null}
          initialNewContact={reviewSuggestion.suggestedContact}
          autoOpenNewContact={!reviewSuggestion.contactId}
          initialValues={{
            title: reviewSuggestion.title,
            priority: reviewSuggestion.priority,
            category: reviewSuggestion.category,
            description: reviewSuggestion.description,
            assignedTo: reviewSuggestion.assignedTo,
            serialNumber: reviewSuggestion.assetSerialNumber ?? undefined,
          }}
          autoDraftSummary
          onClose={() => {
            setReviewItem(null);
            setReviewSuggestion(null);
          }}
          submitCase={input => createCaseFromTriage(reviewItem, mode, input)}
          onCreated={newCase => {
            void Promise.all([
              queryClient.invalidateQueries({ queryKey: mode === "personal" ? personalTriageKey : ["email-triage"] }),
              queryClient.invalidateQueries({ queryKey: ["mailbox", mode] }),
              queryClient.invalidateQueries({ queryKey: ["cases"] }),
            ]);
            onCaseCreated(newCase.id);
          }}
        />
      )}

      {!(reviewItem && reviewSuggestion) && (
        <div
          role={fullPage ? "main" : "dialog"}
          aria-label={mode === "personal" ? "Personal Email Inbox" : "Tech Support Inbox"}
          className={`${fullPage
            ? "flex-1 min-h-0 w-full bg-white"
            : "fixed top-0 right-0 h-full w-full sm:w-1/2 max-w-full bg-white shadow-2xl z-[9001]"
          } flex flex-col ${isResizing ? "select-none" : ""}`}
          style={!fullPage && panelWidth !== null ? { width: `${panelWidth}px` } : undefined}
        >
          {!fullPage && (
            <div
              role="separator"
              aria-label="Resize Triage Inbox pane"
              aria-orientation="vertical"
              aria-valuemin={MIN_PANEL_WIDTH}
              aria-valuemax={MAX_PANEL_WIDTH}
              aria-valuenow={panelWidth ?? undefined}
              tabIndex={0}
              onPointerDown={handleResizeStart}
              onKeyDown={handleResizeKeyDown}
              title="Drag to resize Triage Inbox"
              data-testid="triage-resize-handle"
              className={`absolute top-0 -left-1 z-20 h-full w-2 cursor-col-resize touch-none ${
                isResizing ? "bg-primary/30" : "hover:bg-primary/20"
              }`}
            />
          )}

          <div className="flex items-center justify-between px-5 py-3 shrink-0 border-b border-[#E5E5EA] bg-[#1E2761]">
            <div className="flex items-center gap-2.5">
              <Inbox className="w-5 h-5 text-amber-300" />
              <span className="text-base font-semibold text-white">
                {mode === "personal" ? "Personal Email Inbox" : "Tech Support Inbox"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setSettingsOpen(true)}
                title="Email settings and signatures"
                aria-label="Email settings"
                data-testid="button-email-settings-header"
                className="p-1.5 rounded-md text-white/70 hover:bg-white/10 hover:text-white transition-colors"
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => { refetchFolders(); refetchMessages(); }}
                title="Refresh"
                className="p-1.5 rounded-md text-white/70 hover:bg-white/10 hover:text-white transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => runWithComposeGuard(onClose)}
                title="Close"
                className="p-1.5 rounded-md text-white/70 hover:bg-white/10 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 bg-white">
            <OutlookReadingWorkspace
              folderPane={folderPane}
              messagePane={messagePane}
              readingPane={readingPane}
              mobileView={mobileView}
              folderLabel={mode === "personal" ? "Personal folders" : "Folders"}
              messageLabel="Messages"
              readingLabel="Reading pane"
            />
          </div>
        </div>
      )}
    </>
  );
}
