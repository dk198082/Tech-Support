import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  Search,
  Send,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetMicrosoftAuthStatusQueryKey,
  getListDirectoryUsersQueryKey,
  getListTeamsThreadMembersQueryKey,
  getListTeamsThreadMessagesQueryKey,
  getListTeamsThreadsQueryKey,
  useCreateCaseLog,
  useCreateTeamsThread,
  useGetMicrosoftAuthStatus,
  useListDirectoryUsers,
  useListTeamsThreadMembers,
  useListTeamsThreadMessages,
  useListTeamsThreads,
  useSendTeamsThreadMessage,
} from "@workspace/api-client-react";
import type { DirectoryUser, TeamsThread } from "@workspace/api-client-react";
import type { InternalDependency, LogEntry, Status } from "../lib/types";
import { RecipientAssignmentDialog, type AssignmentRecipient } from "./RecipientAssignmentDialog";

interface Props {
  caseId: string;
  caseTitle: string;
  agentName?: string;
  assignedTo?: string;
  onLoopInDept: (
    dept: string,
    note: string,
    logEntry: LogEntry,
    dep: InternalDependency,
  ) => void;
}

interface TeamRecipient {
  name: string;
  email?: string;
  role: string;
  usageCount: number;
  lastSeen: number;
}

const RECENT_TEAMMATES_KEY = "techdesk-teams-recent-teammates-v1";

const ROLE_COLORS: Record<string, string> = {
  Engineering: "bg-[#5856D6] text-white",
  "Field Service": "bg-[#FF9500] text-white",
  Sales: "bg-[#34C759] text-white",
  Finance: "bg-[#AF52DE] text-white",
  "Team Member": "bg-[#8E8E93] text-white",
  You: "bg-primary text-white",
};

function roleBadge(role: string): string {
  return ROLE_COLORS[role] ?? "bg-[#8E8E93] text-white";
}

function loadRecentTeammates(): TeamRecipient[] {
  try {
    const raw = localStorage.getItem(RECENT_TEAMMATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is TeamRecipient =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as TeamRecipient).name === "string" &&
      typeof (item as TeamRecipient).role === "string" &&
      typeof (item as TeamRecipient).usageCount === "number" &&
      typeof (item as TeamRecipient).lastSeen === "number",
    );
  } catch {
    return [];
  }
}

function initials(name: string): string {
  return name
    .split(" ")
    .map(part => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function directoryNameKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");
}

function directoryNameKeys(name: string): string[] {
  const fullKey = directoryNameKey(name);
  const significantKey = name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .filter(token => token.length > 1)
    .sort()
    .join(" ");
  return significantKey && significantKey !== fullKey
    ? [fullKey, significantKey]
    : [fullKey];
}

export function resolveRecipientEmail(
  person: TeamRecipient,
  directoryUsers: DirectoryUser[],
): string | undefined {
  if (person.email) return person.email;
  const personKeys = directoryNameKeys(person.name);
  return directoryUsers.find(user =>
    user.email && directoryNameKeys(user.displayName).some(key => personKeys.includes(key)),
  )?.email ?? undefined;
}

function compactTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function queryErrorMessage(error: unknown, fallback: string): string {
  const apiError = error as { data?: { error?: string }; message?: string } | null;
  return apiError?.data?.error ?? apiError?.message ?? fallback;
}

export function TeamsChat({
  caseId,
  caseTitle,
  agentName = "Agent",
  assignedTo,
  onLoopInDept,
}: Props) {
  const queryClient = useQueryClient();
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [threadsExpanded, setThreadsExpanded] = useState(true);
  const [isCreatingThread, setIsCreatingThread] = useState(false);
  const [newThreadLabel, setNewThreadLabel] = useState("");
  const [input, setInput] = useState("");
  const [loopSearch, setLoopSearch] = useState("");
  const [loopPeople, setLoopPeople] = useState<TeamRecipient[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedRecipientIndex, setHighlightedRecipientIndex] = useState(0);
  const [recentTeammates, setRecentTeammates] = useState<TeamRecipient[]>(loadRecentTeammates);
  const [membersMenuOpen, setMembersMenuOpen] = useState(false);
  const [memberSearchOpen, setMemberSearchOpen] = useState(false);
  const [assignmentDialogOpen, setAssignmentDialogOpen] = useState(false);
  const [assignmentRecipients, setAssignmentRecipients] = useState<AssignmentRecipient[]>([]);
  const [pendingThreadAssignmentRecipients, setPendingThreadAssignmentRecipients] = useState<AssignmentRecipient[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const membersMenuRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const directoryQuery = useListDirectoryUsers(undefined, {
    query: {
      queryKey: getListDirectoryUsersQueryKey(),
      staleTime: 5 * 60 * 1000,
    },
  });
  const msStatusQuery = useGetMicrosoftAuthStatus({
    query: {
      queryKey: getGetMicrosoftAuthStatusQueryKey(),
      staleTime: 60_000,
    },
  });
  const reconnectRequired = !!msStatusQuery.data?.reconnectRequired;
  const hasDelegatedTeamsAccess =
    !msStatusQuery.data?.configured || Boolean(msStatusQuery.data?.connected);

  const threadsQuery = useListTeamsThreads(caseId, {
    query: {
      queryKey: getListTeamsThreadsQueryKey(caseId),
       enabled: !!caseId,
      refetchInterval: 15_000,
    },
  });
  const threads = threadsQuery.data ?? [];
  const activeThread = threads.find(thread => thread.id === activeThreadId) ?? null;
  const selectedThreadId = activeThreadId ?? "";
  const messagesQuery = useListTeamsThreadMessages(caseId, selectedThreadId, {
    query: {
      queryKey: getListTeamsThreadMessagesQueryKey(caseId, selectedThreadId),
       enabled: !!caseId && !!selectedThreadId,
      refetchInterval: 15_000,
    },
  });
  const membersQuery = useListTeamsThreadMembers(caseId, selectedThreadId, {
    query: {
      queryKey: getListTeamsThreadMembersQueryKey(caseId, selectedThreadId),
       enabled: !!caseId && !!selectedThreadId,
      staleTime: 60_000,
    },
  });
  const messages = messagesQuery.data ?? [];
  const members = membersQuery.data ?? activeThread?.participants ?? [];
  const threadsError = threadsQuery.isError
    ? queryErrorMessage(threadsQuery.error, "Could not load Teams discussions.")
    : null;
  const messagesError = messagesQuery.isError
    ? queryErrorMessage(messagesQuery.error, "Could not load this Teams discussion.")
    : null;

  const sendMutation = useSendTeamsThreadMessage();
  const createThreadMutation = useCreateTeamsThread();
  const persistLogMutation = useCreateCaseLog();
  const isSending = sendMutation.isPending || createThreadMutation.isPending;
  const canStartDiscussion = hasDelegatedTeamsAccess && !reconnectRequired;
  const canCompose = Boolean(activeThread && activeThread.canSend && canStartDiscussion);

  useEffect(() => {
    setActiveThreadId(null);
    setPendingThreadAssignmentRecipients([]);
    setIsCreatingThread(false);
    setNewThreadLabel("");
    setInput("");
    setLoopPeople([]);
    setLoopSearch("");
    setDropdownOpen(false);
    setMembersMenuOpen(false);
    setMemberSearchOpen(false);
  }, [caseId]);

  useEffect(() => {
    if (threads.length === 0) {
      if (activeThreadId) setActiveThreadId(null);
      return;
    }
    if (!activeThreadId || !threads.some(thread => thread.id === activeThreadId)) {
      setActiveThreadId(threads.find(thread => thread.isLegacy)?.id ?? threads[0]?.id ?? null);
    }
  }, [activeThreadId, threads]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, selectedThreadId]);

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node) &&
        searchRef.current &&
        !searchRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
      if (!membersMenuRef.current?.contains(event.target as Node)) {
        setMembersMenuOpen(false);
        setMemberSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const teammateOptions = useMemo<TeamRecipient[]>(() => {
    const byName = new Map<string, TeamRecipient>();
    messages.forEach((message, index) => {
      if (message.role === "You" || !message.from.trim()) return;
      const key = message.from.trim().toLowerCase();
      const current = byName.get(key);
      byName.set(key, {
        name: message.from.trim(),
        role: message.role,
        usageCount: (current?.usageCount ?? 0) + 1,
        lastSeen: Math.max(current?.lastSeen ?? 0, index),
      });
    });
    members.forEach(member => {
      const key = (member.email ?? member.displayName).toLowerCase();
      const current = byName.get(key);
      byName.set(key, {
        name: member.displayName,
        email: member.email ?? undefined,
        role: "Team Member",
        usageCount: current?.usageCount ?? 0,
        lastSeen: current?.lastSeen ?? 0,
      });
    });
    (directoryQuery.data ?? []).forEach((user: DirectoryUser) => {
      if (!user.email) return;
      const key = user.email.toLowerCase();
      const current = byName.get(key);
      byName.set(key, {
        name: user.displayName,
        email: user.email,
        role: user.department || user.jobTitle || "Team Member",
        usageCount: current?.usageCount ?? 0,
        lastSeen: current?.lastSeen ?? 0,
      });
    });
    recentTeammates.forEach(teammate => {
      const key = (teammate.email ?? teammate.name).toLowerCase();
      const current = byName.get(key);
      if (!current) byName.set(key, teammate);
    });
    return [...byName.values()].sort((a, b) =>
      b.usageCount - a.usageCount || b.lastSeen - a.lastSeen || a.name.localeCompare(b.name),
    );
  }, [directoryQuery.data, members, messages, recentTeammates]);

  const filteredOptions = useMemo(() => {
    const query = loopSearch.trim().toLowerCase();
    if (!query) return teammateOptions.slice(0, 8);
    return teammateOptions.filter(teammate =>
      teammate.name.toLowerCase().includes(query) ||
      teammate.role.toLowerCase().includes(query) ||
      (teammate.email ?? "").toLowerCase().includes(query),
    ).slice(0, 8);
  }, [loopSearch, teammateOptions]);

  useEffect(() => {
    setHighlightedRecipientIndex(index =>
      filteredOptions.length === 0 || index < 0 ? -1 : Math.min(index, filteredOptions.length - 1),
    );
  }, [filteredOptions.length]);

  const selectedRecipients = useMemo(() => loopPeople.map(person => {
    return {
      person,
      email: resolveRecipientEmail(person, directoryQuery.data ?? []),
    };
  }), [directoryQuery.data, loopPeople]);
  const selectedAssignmentRecipients = useMemo(
    () => selectedRecipients
      .filter((recipient): recipient is typeof recipient & { email: string } => Boolean(recipient.email))
      .map(({ person, email }) => ({
        address: email,
        label: person.name,
        kind: "internal" as const,
      })),
    [selectedRecipients],
  );
  const threadAssignmentRecipients = useMemo<AssignmentRecipient[]>(() => {
    const agentEmails = new Set(
      [msStatusQuery.data?.email]
        .filter((email): email is string => Boolean(email))
        .map(email => email.toLowerCase()),
    );
    const agentNames = new Set(
      [agentName, msStatusQuery.data?.displayName]
        .filter((name): name is string => Boolean(name))
        .map(directoryNameKey),
    );
    const seen = new Set<string>();

    return members.flatMap(member => {
      const person: TeamRecipient = {
        name: member.displayName,
        email: member.email ?? undefined,
        role: "Team Member",
        usageCount: 0,
        lastSeen: 0,
      };
      const email = resolveRecipientEmail(person, directoryQuery.data ?? []);
      if (!email || agentEmails.has(email.toLowerCase()) || agentNames.has(directoryNameKey(person.name))) {
        return [];
      }
      const key = email.toLowerCase();
      if (seen.has(key)) return [];
      seen.add(key);
      return [{
        address: email,
        label: person.name,
        kind: "internal" as const,
      }];
    });
  }, [agentName, directoryQuery.data, members, msStatusQuery.data?.displayName, msStatusQuery.data?.email]);
  const unresolvedSelectedRecipients = selectedRecipients.filter(recipient => !recipient.email);
  const canStartThread = Boolean(
    newThreadLabel.trim() &&
    selectedRecipients.length > 0 &&
    unresolvedSelectedRecipients.length === 0,
  );

  useEffect(() => {
    const currentParticipants = new Map<string, TeamRecipient>();
    messages.forEach(message => {
      if (message.role === "You" || !message.from.trim()) return;
      const key = message.from.toLowerCase();
      const current = currentParticipants.get(key);
      currentParticipants.set(key, {
        name: message.from,
        role: message.role,
        usageCount: (current?.usageCount ?? 0) + 1,
        lastSeen: Date.now(),
      });
    });
    if (currentParticipants.size === 0) return;
    setRecentTeammates(previous => {
      const merged = new Map(previous.map(teammate => [
        (teammate.email ?? teammate.name).toLowerCase(),
        teammate,
      ]));
      currentParticipants.forEach((participant, key) => {
        const prior = merged.get(key);
        merged.set(key, {
          ...participant,
          usageCount: (prior?.usageCount ?? 0) + participant.usageCount,
        });
      });
      const next = [...merged.values()].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 25);
      try {
        localStorage.setItem(RECENT_TEAMMATES_KEY, JSON.stringify(next));
      } catch {
        // Suggestions still work for this browser session if storage is full.
      }
      return next;
    });
  }, [messages]);

  function selectRecipient(teammate: TeamRecipient) {
    const email = resolveRecipientEmail(teammate, directoryQuery.data ?? []);
    const resolvedTeammate = teammate.email || !email
      ? teammate
      : { ...teammate, email };
    setLoopPeople(previous => {
      const key = (resolvedTeammate.email ?? resolvedTeammate.name).toLowerCase();
      return previous.some(person => (person.email ?? person.name).toLowerCase() === key)
        ? previous.filter(person => (person.email ?? person.name).toLowerCase() !== key)
        : [...previous, resolvedTeammate];
    });
    setLoopSearch("");
    setDropdownOpen(true);
    setHighlightedRecipientIndex(-1);
    searchRef.current?.focus();
  }

  function startThreadSetup() {
    if (!canStartDiscussion) {
      toast.error("Connect your Microsoft account to start a Teams discussion");
      return;
    }
    setIsCreatingThread(true);
    setPendingThreadAssignmentRecipients([]);
    setThreadsExpanded(true);
    setNewThreadLabel("");
    setLoopPeople([]);
    setLoopSearch("");
    setMembersMenuOpen(false);
    setMemberSearchOpen(false);
    setDropdownOpen(false);
  }

  function toggleMembersMenu() {
    setMembersMenuOpen(previous => !previous);
    setMemberSearchOpen(false);
    setLoopSearch("");
    setDropdownOpen(false);
    setHighlightedRecipientIndex(-1);
  }

  function openMemberSearch() {
    setMemberSearchOpen(true);
    setLoopSearch("");
    setDropdownOpen(true);
    setHighlightedRecipientIndex(0);
    requestAnimationFrame(() => searchRef.current?.focus());
  }

  function createThread() {
    if (!canStartDiscussion) {
      toast.error("Connect your Microsoft account to start a Teams discussion");
      return;
    }
    const label = newThreadLabel.trim();
    const recipientEmails = selectedRecipients
      .map(recipient => recipient.email)
      .filter((email): email is string => Boolean(email));
    if (!label) {
      toast.error("Give this discussion a short label");
      return;
    }
    if (recipientEmails.length !== selectedRecipients.length) {
      toast.error("Choose colleagues with directory email addresses");
      return;
    }
    if (recipientEmails.length === 0) {
      toast.error("Select at least one colleague to start this discussion");
      return;
    }
    createThreadMutation.mutate(
      { caseId, data: { label, recipientEmails } },
      {
        onSuccess: (thread) => {
          queryClient.invalidateQueries({ queryKey: getListTeamsThreadsQueryKey(caseId) });
          setActiveThreadId(thread.id);
          setPendingThreadAssignmentRecipients(selectedAssignmentRecipients);
          setIsCreatingThread(false);
          setNewThreadLabel("");
          setLoopPeople([]);
          setLoopSearch("");
           setMembersMenuOpen(false);
           setMemberSearchOpen(false);
           setDropdownOpen(false);
          toast.success("New Teams discussion ready", {
            description: "Use the same composer below to send the first message.",
          });
        },
        onError: (error: unknown) => {
          const data = (error as { data?: { error?: string } } | undefined)?.data;
          toast.error(data?.error ?? "Could not start the Teams discussion");
        },
      },
    );
  }

  function addLoopInLog(
    recipientNames: string,
    body: string,
    thread: TeamsThread,
    assignee?: AssignmentRecipient,
  ) {
    const timestamp = `Today ${new Date().toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })}`;
    const description = `Teams: ${recipientNames} engaged in ${thread.label} — ${body}`;
    const logEntry: LogEntry = {
      id: `internal-${Date.now()}`,
      type: "system",
      actor: agentName,
      timestamp,
      description,
    };
    const dep: InternalDependency = { dept: assignee?.label ?? recipientNames, loggedAt: "just now" };
    onLoopInDept(assignee?.address ?? recipientNames, body, logEntry, dep);
    persistLogMutation.mutate({
      caseId,
      data: { type: "system", actor: agentName, timestamp, description },
    });
  }

  function sendTeamsMessage(assignmentRecipient?: AssignmentRecipient) {
    if (!input.trim() || !activeThread || isSending || !canCompose) return;
    const body = input.trim();
    const selectedRecipientsWithEmail = selectedRecipients.filter(
      (recipient): recipient is typeof recipient & { email: string } => Boolean(recipient.email),
    );
    const recipients = selectedRecipientsWithEmail.map(recipient => recipient.email);
    const handoffRecipients = loopPeople.length > 0
      ? selectedAssignmentRecipients
      : pendingThreadAssignmentRecipients.length > 0
        ? pendingThreadAssignmentRecipients
        : threadAssignmentRecipients;
    const recipientNames = handoffRecipients.map(recipient => recipient.label).join(", ");
    if (loopPeople.length > 0 && recipients.length !== loopPeople.length) {
      toast.error("Select colleagues with directory email addresses");
      return;
    }
    const selectedAssignee = assignmentRecipient ?? handoffRecipients[0];
    setInput("");
    sendMutation.mutate(
      {
        caseId,
        threadId: activeThread.id,
        data: { body, ...(recipients.length > 0 ? { recipientEmails: recipients } : {}) },
      },
      {
        onSuccess: result => {
          queryClient.invalidateQueries({
            queryKey: getListTeamsThreadMessagesQueryKey(caseId, activeThread.id),
          });
          queryClient.invalidateQueries({
            queryKey: getListTeamsThreadMembersQueryKey(caseId, activeThread.id),
          });
          queryClient.invalidateQueries({ queryKey: getListTeamsThreadsQueryKey(caseId) });
          if (recipientNames && selectedAssignee) {
            addLoopInLog(recipientNames, body, activeThread, selectedAssignee);
          }
          if (recipientNames) {
            toast.success(
              result?.deliveredVia === "email_fallback"
                ? `${recipientNames} notified via email`
                : `${recipientNames} added to ${activeThread.label}`,
            );
          }
          setLoopPeople([]);
          setLoopSearch("");
          setPendingThreadAssignmentRecipients([]);
        },
        onError: (error: unknown) => {
          const data = (error as { data?: { error?: string } } | undefined)?.data;
          toast.error(data?.error ?? "Failed to send message");
          setInput(body);
          if (data?.error?.toLowerCase().includes("reconnect")) {
            queryClient.invalidateQueries({ queryKey: getGetMicrosoftAuthStatusQueryKey() });
          }
        },
      },
    );
  }

  function sendMessage() {
    if (!input.trim() || !activeThread || isSending || !canCompose) return;
    const candidates = loopPeople.length > 0
      ? selectedAssignmentRecipients
      : pendingThreadAssignmentRecipients.length > 0
        ? pendingThreadAssignmentRecipients
        : threadAssignmentRecipients;
    if (loopPeople.length > 0 && candidates.length !== loopPeople.length) {
      toast.error("Select colleagues with directory email addresses");
      return;
    }
    if (candidates.length > 1) {
      setAssignmentRecipients(candidates);
      setAssignmentDialogOpen(true);
      return;
    }
    sendTeamsMessage(candidates[0]);
  }

  const currentThreadLabel = activeThread?.label ?? "No discussion selected";

  function renderRecipientSearch() {
    return (
      <>
        <p className="mb-2 text-[11px] text-muted-foreground">
          {isCreatingThread
            ? "Select one or more colleagues. Use ↑/↓ to highlight and Enter to select."
            : "Select colleagues to add to this thread when you send your next message."}
        </p>
        <div className="relative">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={searchRef}
              value={loopSearch}
              onChange={event => {
                setLoopSearch(event.target.value);
                setDropdownOpen(true);
                setHighlightedRecipientIndex(0);
              }}
              onFocus={() => {
                setDropdownOpen(true);
                setHighlightedRecipientIndex(0);
              }}
              role="combobox"
              aria-expanded={dropdownOpen && filteredOptions.length > 0}
              aria-controls="teams-recipient-options"
              aria-activedescendant={
                dropdownOpen && highlightedRecipientIndex >= 0
                  ? `teams-recipient-option-${highlightedRecipientIndex}`
                  : undefined
              }
              onKeyDown={event => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setDropdownOpen(false);
                  setHighlightedRecipientIndex(-1);
                  return;
                }
                if (event.key === "ArrowDown" && filteredOptions.length > 0) {
                  event.preventDefault();
                  setDropdownOpen(true);
                  setHighlightedRecipientIndex(index =>
                    index < 0 ? 0 : (index + 1) % filteredOptions.length,
                  );
                  return;
                }
                if (event.key === "ArrowUp" && filteredOptions.length > 0) {
                  event.preventDefault();
                  setDropdownOpen(true);
                  setHighlightedRecipientIndex(index =>
                    index < 0 ? filteredOptions.length - 1 : (index - 1 + filteredOptions.length) % filteredOptions.length,
                  );
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (dropdownOpen && filteredOptions.length > 0 && highlightedRecipientIndex >= 0) {
                    const option = filteredOptions[highlightedRecipientIndex] ?? filteredOptions[0];
                    if (option) selectRecipient(option);
                    return;
                  }
                  if (dropdownOpen && loopPeople.length > 0) {
                    if (isCreatingThread && canStartThread && !isSending) {
                      createThread();
                    } else {
                      setDropdownOpen(false);
                      setHighlightedRecipientIndex(-1);
                      searchRef.current?.blur();
                    }
                  }
                }
              }}
              placeholder="Search internal users…"
              data-testid="input-teams-recipient-search"
              className="w-full rounded-md border border-[#E5E5EA] bg-white py-1.5 pl-8 pr-8 text-sm outline-none focus:ring-2 focus:ring-primary/30"
            />
            {loopSearch && <button onClick={() => setLoopSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>}
          </div>
          {dropdownOpen && filteredOptions.length > 0 && (
            <div ref={dropdownRef} id="teams-recipient-options" role="listbox" aria-multiselectable="true" className="absolute z-[60] mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-[#E5E5EA] bg-white shadow-lg">
              {filteredOptions.map((teammate, index) => {
                const selected = loopPeople.some(person =>
                  (person.email ?? person.name).toLowerCase() === (teammate.email ?? teammate.name).toLowerCase(),
                );
                const highlighted = index === highlightedRecipientIndex;
                return (
                  <button
                    key={teammate.email ?? teammate.name}
                    id={`teams-recipient-option-${index}`}
                    role="option"
                    onClick={() => selectRecipient(teammate)}
                    onMouseEnter={() => setHighlightedRecipientIndex(index)}
                    aria-pressed={selected}
                    aria-selected={selected}
                    data-highlighted={highlighted}
                    className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors ${selected ? "bg-[#DCE7FF]" : highlighted ? "bg-[#F0F4FF]" : "hover:bg-[#F0F4FF]"}`}
                  >
                    <span className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold ${selected ? "bg-primary text-white" : "bg-primary/10 text-primary"}`}>{initials(teammate.name)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-foreground">{teammate.name}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">{teammate.role}{teammate.email ? ` · ${teammate.email}` : ""}</span>
                    </span>
                    {selected && <span className="flex items-center gap-1 text-[10px] font-bold text-primary"><Check className="h-3.5 w-3.5" />Selected</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      <RecipientAssignmentDialog
        open={assignmentDialogOpen}
        channel="teams"
        recipients={assignmentRecipients}
        assignedTo={assignedTo}
        onOpenChange={open => {
          setAssignmentDialogOpen(open);
          if (!open) setAssignmentRecipients([]);
        }}
        onConfirm={recipient => {
          setAssignmentDialogOpen(false);
          setAssignmentRecipients([]);
          sendTeamsMessage(recipient);
        }}
      />
      <div className="relative flex h-full flex-col">
      <div className="mx-2 mt-1 mb-2 shrink-0 overflow-hidden rounded-lg border border-[#D6E4FF] bg-[#F8F9FF] shadow-sm" data-testid="panel-teams-thread-list">
        <div className="flex items-center gap-2 px-3 py-2">
          <button
            onClick={() => setThreadsExpanded(expanded => !expanded)}
            aria-expanded={threadsExpanded}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-lg font-semibold uppercase tracking-wider text-primary"
          >
            {threadsExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            Discussion Threads
            <span className="rounded-full bg-primary/10 px-1.5 py-px text-[10px]">{threads.length}</span>
          </button>
          <button
            onClick={startThreadSetup}
            disabled={!canStartDiscussion}
            data-testid="button-create-teams-thread"
            title="Start a new discussion thread"
            className="flex h-8 items-center gap-1.5 rounded-md border border-[#A7CFFF] bg-[#D6E9FF] px-3 text-sm font-semibold text-[#1559A6] shadow-sm transition-colors hover:border-[#8FBEF4] hover:bg-[#C2DDFF] hover:text-[#0F4B8F] hover:shadow disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            New
          </button>
        </div>
        {threadsExpanded && (
          <div className="max-h-40 space-y-1 overflow-y-auto px-2 pb-2">
            {threads.length === 0 ? (
              <div className="px-2 py-2 text-[11px] text-muted-foreground">
                {threadsError ?? "No discussion threads yet. Start one with the colleagues you need."}
              </div>
            ) : threads.map(thread => (
              <button
                key={thread.id}
                onClick={() => {
                  setActiveThreadId(thread.id);
                  setPendingThreadAssignmentRecipients([]);
                  setIsCreatingThread(false);
                  setLoopPeople([]);
                  setLoopSearch("");
                  setDropdownOpen(false);
                  setMembersMenuOpen(false);
                  setMemberSearchOpen(false);
                }}
                data-testid={`teams-thread-${thread.id}`}
                className={`w-full rounded-md px-2 py-1.5 text-left transition-colors ${
                  activeThreadId === thread.id
                    ? "bg-white ring-1 ring-inset ring-primary/30"
                    : "hover:bg-white/70"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[15px] font-semibold text-foreground">
                    {thread.label}{thread.isLegacy ? " · Original" : ""}
                  </span>
                  <span className="shrink-0 text-[12.5px] text-muted-foreground">{compactTime(thread.updatedAt)}</span>
                </div>
                <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground">
                  {thread.participants.map(member => member.displayName).slice(0, 3).join(", ") || "No participants yet"}
                  {thread.lastMessagePreview ? ` · ${thread.lastMessagePreview}` : ""}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {isCreatingThread && (
        <div className="shrink-0 border-b border-[#D6E4FF] bg-[#EEF4FF] px-3 py-2.5" data-testid="panel-create-teams-thread">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Start a separate discussion
            </div>
            <button
              onClick={() => setIsCreatingThread(false)}
              className="text-[11px] font-semibold text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
          </div>
          <input
            value={newThreadLabel}
            onChange={event => setNewThreadLabel(event.target.value)}
            placeholder="Discussion label, e.g. Engineering review"
            data-testid="input-teams-thread-label"
            className="w-full rounded-md border border-[#C9D9F5] bg-white px-2.5 py-1.5 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/30"
          />
          <p className="mt-1.5 text-[10px] text-muted-foreground">
            Give it a label, choose who should be included, then start the discussion.
          </p>
        </div>
      )}

      <div className="relative z-20 mx-2 mb-1 shrink-0 overflow-visible rounded-lg border border-[#D6E4FF] bg-[#F8F9FF] p-3 shadow-sm" data-testid="panel-teams-recipient">
        {activeThread && !isCreatingThread ? (
          <div className="flex items-center justify-between gap-3" data-testid="heading-teams-members">
            <div className="flex min-w-0 items-center gap-1.5 text-lg font-semibold uppercase tracking-wider text-primary">
              <Users className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Members of Thread</span>
            </div>
            <div ref={membersMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={toggleMembersMenu}
                aria-expanded={membersMenuOpen}
                aria-controls="teams-members-menu"
                aria-label={`${members.length} members in this thread`}
                data-testid="button-teams-members-menu"
                className="flex h-8 items-center gap-1.5 rounded-md border border-[#A7CFFF] bg-white px-2.5 text-sm font-bold text-primary shadow-sm transition-colors hover:border-[#7EAEEC] hover:bg-[#EEF4FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
              >
                <Users className="h-4 w-4" />
                <span>{members.length}</span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${membersMenuOpen ? "rotate-180" : ""}`} />
              </button>
              {membersMenuOpen && (
                <div id="teams-members-menu" role="dialog" aria-label="Thread members" className="absolute right-0 top-full z-50 mt-2 w-72 overflow-visible rounded-lg border border-[#D6E4FF] bg-white py-1 shadow-xl">
                  <div className="px-3 pb-1.5 pt-2 text-xs font-bold text-muted-foreground">
                    People ({members.length})
                  </div>
                  <div className="max-h-52 overflow-y-auto px-1.5" data-testid="panel-teams-participants">
                    {members.length > 0 ? members.map(member => (
                      <div key={member.id} title={member.email ?? member.displayName} className="flex items-center gap-2 rounded-md px-2 py-2">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">{initials(member.displayName)}</span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-foreground">{member.displayName}</span>
                          <span className="block truncate text-[11px] text-muted-foreground">{member.email ?? "Thread member"}</span>
                        </span>
                      </div>
                    )) : (
                      <div className="px-2 py-3 text-xs text-muted-foreground">No members are listed for this thread yet.</div>
                    )}
                  </div>
                    {canCompose && (
                      <div className="mt-1 border-t border-[#E5E5EA] px-1.5 pt-1.5">
                        {memberSearchOpen ? (
                          <div className="p-1.5">
                            <div className="mb-2 flex items-center justify-between gap-2 text-xs font-bold text-foreground">
                              <span>Add members</span>
                              <button type="button" onClick={() => { setMemberSearchOpen(false); setDropdownOpen(false); }} className="text-[11px] font-semibold text-muted-foreground hover:text-foreground">Done</button>
                            </div>
                            {renderRecipientSearch()}
                            {loopPeople.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {loopPeople.map(person => (
                                  <span key={person.email ?? person.name} className="inline-flex items-center gap-1.5 rounded-md border border-primary/30 bg-[#EEF2FF] px-2 py-1 text-xs font-semibold text-primary">
                                    {person.name}
                                    <button onClick={() => setLoopPeople(previous => previous.filter(item => (item.email ?? item.name) !== (person.email ?? person.name)))} aria-label={`Remove ${person.name}`}><X className="h-3 w-3" /></button>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          <button type="button" onClick={openMemberSearch} data-testid="button-add-teams-members" className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-semibold text-primary transition-colors hover:bg-[#EEF4FF]">
                            <Plus className="h-4 w-4" />
                            Add members
                          </button>
                        )}
                      </div>
                    )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="mb-1.5 flex items-center gap-2">
              <Users className="h-2.5 w-2.5 text-primary" />
              <span className="text-[13px] font-bold uppercase tracking-wider text-black">
                {isCreatingThread ? "Who should be included?" : "Add members"}
              </span>
              {isCreatingThread && loopPeople.length > 0 && (
                <span className="rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-semibold text-primary">
                  {loopPeople.length} selected
                </span>
              )}
            </div>
            {renderRecipientSearch()}
            {loopPeople.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {loopPeople.map(person => (
                  <span key={person.email ?? person.name} className="inline-flex items-center gap-1.5 rounded-md border border-primary/30 bg-[#EEF2FF] px-2 py-1 text-xs font-semibold text-primary">
                    {person.name}
                    <button onClick={() => setLoopPeople(previous => previous.filter(item => (item.email ?? item.name) !== (person.email ?? person.name)))} aria-label={`Remove ${person.name}`}><X className="h-3 w-3" /></button>
                  </span>
                ))}
              </div>
            )}
            {isCreatingThread && (
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-[#D6E4FF] pt-2.5">
                <div className="min-w-0 text-[10px] text-muted-foreground">
                  {unresolvedSelectedRecipients.length > 0
                    ? "One selected person is missing a directory email."
                    : loopPeople.length > 0
                      ? "Ready to create the group chat."
                      : "No colleagues selected yet."}
                </div>
                <button
                  onClick={createThread}
                  disabled={!canStartThread || isSending}
                  data-testid="button-confirm-teams-thread"
                  className="shrink-0 rounded bg-primary px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {createThreadMutation.isPending ? "Starting…" : "Start discussion"}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <div className="relative z-0 mx-2 mb-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[#D6E4FF] bg-[#F8F9FF] shadow-sm" data-testid="panel-teams-message">
        <div className="flex shrink-0 items-center gap-1.5 border-b border-[#E5E5EA] px-3 py-2.5 text-lg font-semibold uppercase tracking-wider text-primary" data-testid="heading-teams-message">
          <MessageSquare className="h-3.5 w-3.5" />
          <span>Messages</span>
        </div>
        {activeThread && !canCompose && (
          <div
            className="shrink-0 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            data-testid="teams-read-only-notice"
          >
            You can view this discussion history, but only current members with a connected Microsoft account can send or add people.
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!activeThread ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
              <MessageSquarePlus className="h-5 w-5" />
              <p className="text-sm">Start a discussion to coordinate this case.</p>
            </div>
          ) : messagesError ? (
            <div className="flex h-full items-center justify-center px-4 text-center text-sm text-destructive">
              {messagesError}
            </div>
          ) : messages.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">No internal messages in {activeThread.label} yet</div>
          ) : (
            <div className="space-y-3">
              {messages.map(message => {
                const outgoing = message.direction === "outbound";
                return (
                  <div key={message.id} data-testid={`teams-msg-${message.id}`} className={`flex flex-col gap-1 ${outgoing ? "items-end" : "items-start"}`}>
                    <div className={`flex items-center gap-1.5 px-0.5 text-xs ${outgoing ? "flex-row-reverse" : ""}`}>
                      <span className="font-semibold text-foreground">{message.from}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${roleBadge(message.role)}`}>{message.role}</span>
                      <span className="text-muted-foreground">{message.timestamp}</span>
                    </div>
                    <div className={`max-w-[88%] whitespace-pre-wrap rounded-lg border p-2.5 text-sm leading-relaxed ${outgoing ? "border-[#D1E0FF] bg-[#E8EEFF]" : "border-[#E5E5EA] bg-white shadow-sm"}`}>{message.body}</div>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-[#E5E5EA] bg-white p-3">
          <div className="relative">
            <input
              type="text"
              value={input}
              onChange={event => setInput(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  sendMessage();
                }
              }}
               placeholder={activeThread
                 ? (!canCompose
                   ? "This discussion is read-only for you"
                   : isSending ? "Sending…" : `Message ${currentThreadLabel}…`)
                 : "Start or select a discussion to message"}
              data-testid="input-teams-message"
               disabled={!activeThread || isSending || !canCompose}
              className="h-9 w-full rounded-md border border-[#E5E5EA] py-1 pl-3 pr-10 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-60"
            />
            <button
              onClick={sendMessage}
               disabled={!activeThread || !input.trim() || isSending || !canCompose}
              data-testid="btn-teams-send"
              aria-label={`Send message to ${currentThreadLabel}`}
              className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
      </div>
    </>
  );
}