import { useEffect, useState, useSyncExternalStore } from "react";
import { ChevronDown, Lock, Mail, Reply, Search, X } from "lucide-react";
import {
  getOutlookOpenMessageState,
  getOutlookReplyState,
  isOutlookWorkspace,
  requestOutlookOpenMessage,
  requestOutlookReply,
  subscribeOutlookOpenMessageState,
  subscribeOutlookReplyState,
} from "../lib/outlook-workspace";

export interface CaseReplySource {
  messageId: string;
  mailboxEmail: string;
  mailboxKind: "support" | "personal" | "other_personal";
  subject: string;
  from: string;
  timestamp: string;
  accessible: boolean;
  inaccessibleReason?: string;
}

/**
 * Compact native-reply action for the embedded Outlook workspace header.
 *
 * - Single/highlighted source: opens the genuine native Outlook reply directly
 *   for the clearly identified email.
 * - Multiple linked emails on the case: lets the responding agent explicitly
 *   choose which message to reply to rather than silently assuming the latest.
 * - Emails in another agent's personal mailbox are clearly explained and never
 *   substituted with a new message disguised as a reply.
 */
export function OutlookReplyButton({ viewedCaseId }: { viewedCaseId: string | null | undefined }) {
  const state = useSyncExternalStore(subscribeOutlookReplyState, getOutlookReplyState);
  const openState = useSyncExternalStore(subscribeOutlookOpenMessageState, getOutlookOpenMessageState);
  const embedded = isOutlookWorkspace();
  const [sources, setSources] = useState<CaseReplySource[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [accessibleOnly, setAccessibleOnly] = useState(false);

  useEffect(() => {
    setPickerOpen(false);
    setSources([]);
    setSearchQuery("");
    setAccessibleOnly(false);
    if (!embedded || !viewedCaseId) return;
    let active = true;
    const controller = new AbortController();
    fetch(`/api/outlook/cases/${encodeURIComponent(viewedCaseId)}/reply-sources`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then(res => (res.ok ? res.json() : null))
      .then((data: { sources?: CaseReplySource[] } | null) => {
        if (active && Array.isArray(data?.sources)) setSources(data.sources);
      })
      .catch(() => {
        /* Keep single-selected-message fast path if source list is unavailable. */
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [embedded, viewedCaseId]);

  const matchesSelected = state.available && !!state.caseId && !!viewedCaseId && state.caseId === viewedCaseId;
  const openMatchesViewed = !!viewedCaseId && openState.caseId === viewedCaseId;
  const isBusy = (matchesSelected && state.busy) || (openMatchesViewed && openState.busy);
  const activeStatus = openMatchesViewed && openState.status
    ? openState.status
    : matchesSelected
      ? state.status
      : "";
  const hasMultipleSources = sources.length > 1;
  const canShowForOtherCase = !matchesSelected && !!viewedCaseId && sources.length > 0;

  if (!embedded || !viewedCaseId || (!matchesSelected && !canShowForOtherCase)) return null;

  const sourceLabel = matchesSelected
    ? `${state.caseId}${state.subject ? ` · ${state.subject}` : ""}`
    : `${viewedCaseId} (${sources.length} linked email${sources.length === 1 ? "" : "s"})`;

  const handlePrimaryClick = () => {
    if (hasMultipleSources || !matchesSelected) {
      setPickerOpen(open => {
        if (open) setSearchQuery("");
        return !open;
      });
      return;
    }
    requestOutlookReply(state.caseId!);
  };

  const handleChooseSource = (item: CaseReplySource) => {
    if (!item.accessible) return;
    setPickerOpen(false);
    setSearchQuery("");
    if (matchesSelected && state.selectedMessageId && item.messageId === state.selectedMessageId) {
      requestOutlookReply(state.caseId!);
      return;
    }
    requestOutlookOpenMessage(viewedCaseId, item.messageId, item.subject);
  };

  const showSearch = sources.length > 5;
  const inaccessibleCount = sources.filter(item => !item.accessible).length;
  const hasInaccessibleSources = inaccessibleCount > 0;
  const normalizedQuery = showSearch ? searchQuery.trim().toLowerCase() : "";
  const filteredSources = sources.filter(item => {
    if (accessibleOnly && !item.accessible) return false;
    if (normalizedQuery) {
      const subject = (item.subject ?? "").toLowerCase();
      const from = (item.from ?? "").toLowerCase();
      if (!subject.includes(normalizedQuery) && !from.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });

  return (
    <span className="relative flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={handlePrimaryClick}
        disabled={isBusy}
        aria-busy={isBusy}
        aria-expanded={hasMultipleSources || !matchesSelected ? pickerOpen : undefined}
        aria-label={`Reply in Outlook to the selected email for ${sourceLabel}`}
        title={`Reply in Outlook to the selected email for ${sourceLabel}`}
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-white/15 px-2 py-1 text-xs font-semibold text-white hover:bg-white/25 disabled:opacity-60"
        data-testid="button-outlook-reply"
      >
        <Reply className="h-3.5 w-3.5" aria-hidden />
        {isBusy ? "Opening…" : "Reply in Outlook"}
        {(hasMultipleSources || !matchesSelected) && <ChevronDown className="h-3 w-3 opacity-80" aria-hidden />}
      </button>

      {pickerOpen && (
        <div
          role="dialog"
          aria-label={`Choose an email on ${viewedCaseId} to reply to`}
          data-testid="outlook-reply-source-picker"
          className="absolute right-0 top-full z-50 mt-1 w-80 max-w-[90vw] rounded-md border border-slate-200 bg-white p-2 text-slate-900 shadow-lg"
        >
          <p className="mb-1.5 text-[11px] font-semibold text-slate-700">
            Choose the email to reply to ({viewedCaseId})
          </p>
          {showSearch && (
            <div className="relative mb-1.5">
              <Search
                className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400"
                aria-hidden
              />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Filter by subject or sender…"
                aria-label="Filter linked emails by subject or sender"
                data-testid="input-outlook-reply-filter"
                className="w-full rounded border border-slate-200 bg-slate-50 py-1 pl-6 pr-6 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear email filter"
                  data-testid="button-clear-outlook-reply-filter"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              )}
            </div>
          )}
          {hasInaccessibleSources && (
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
              <button
                type="button"
                aria-pressed={accessibleOnly}
                aria-label="Filter to accessible emails (Shared and Your mailbox)"
                title="Show only Shared and Your mailbox emails"
                onClick={() => setAccessibleOnly(prev => !prev)}
                data-testid="toggle-outlook-reply-accessible-only"
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                  accessibleOnly
                    ? "bg-slate-900 text-white hover:bg-slate-800"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                Accessible only
              </button>
              {accessibleOnly && (
                <span
                  className="text-[10.5px] text-amber-800"
                  data-testid="text-hidden-inaccessible-count"
                >
                  {inaccessibleCount} inaccessible {inaccessibleCount === 1 ? "email" : "emails"} hidden
                </span>
              )}
            </div>
          )}
          {filteredSources.length === 0 ? (
            <p
              className="rounded border border-dashed border-slate-200 px-2 py-3 text-center text-[11px] text-slate-500"
              data-testid="text-outlook-reply-empty"
            >
              {normalizedQuery
                ? "No linked emails match your filter."
                : "No accessible emails on this case."}
            </p>
          ) : (
            <ul className="max-h-60 space-y-1.5 overflow-y-auto">
              {filteredSources.map(item => {
                const isHighlighted = matchesSelected && state.selectedMessageId === item.messageId;
                const mailboxBadge =
                  item.mailboxKind === "support"
                    ? "Shared"
                    : item.mailboxKind === "personal"
                      ? "Your mailbox"
                      : "Other agent";
                return (
                  <li key={item.messageId} className="rounded border border-slate-200 p-2 text-[11px]">
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="flex items-center gap-1 font-medium text-slate-900">
                        {item.accessible ? (
                          <Mail className="h-3 w-3 shrink-0 text-slate-500" aria-hidden />
                        ) : (
                          <Lock className="h-3 w-3 shrink-0 text-amber-600" aria-hidden />
                        )}
                        <span className="line-clamp-1">{item.subject}</span>
                      </span>
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        {mailboxBadge}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10.5px] text-slate-500">
                      {item.from}{item.timestamp ? ` · ${new Date(item.timestamp).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}` : ""}
                    </p>
                    {item.accessible ? (
                      <button
                        type="button"
                        onClick={() => handleChooseSource(item)}
                        data-testid={`button-reply-source-${item.messageId}`}
                        className="mt-1.5 inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-slate-800"
                      >
                        <Reply className="h-3 w-3" aria-hidden />
                        {isHighlighted ? "Reply in Outlook" : "Open email in Outlook to reply"}
                      </button>
                    ) : (
                      <p
                        className="mt-1 text-[10.5px] text-amber-800"
                        data-testid={`text-inaccessible-source-${item.messageId}`}
                      >
                        {item.inaccessibleReason ?? "This email is not accessible in your Outlook mailbox."}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <span role="status" className="sr-only" data-testid="status-outlook-reply">
        {activeStatus ? `${viewedCaseId}: ${activeStatus}` : ""}
      </span>
      {activeStatus && (
        <span className="basis-full break-words text-[11px] text-white/80" title={activeStatus} aria-hidden>
          {activeStatus}
        </span>
      )}
    </span>
  );
}
