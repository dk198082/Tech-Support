import { useState, useEffect, useRef, useCallback } from "react";
import {
  X, Search, Paperclip, Mail, Inbox, CheckCircle2,
  Link2, AlertCircle, Loader2,
} from "lucide-react";
import { toast } from "sonner";
import {
  useBrowseInboxMessages,
  getBrowseInboxMessagesQueryKey,
  useAttachEmailToCase,
  getListEmailMessagesQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import type { EmailMessage } from "../lib/types";

interface Props {
  open: boolean;
  caseId: string;
  sharedMailboxConfigured: boolean;
  onClose: () => void;
  onAttached: () => void;
  /** When true, renders inline inside a parent container instead of as a fixed modal */
  inline?: boolean;
}

type MailboxTab = "personal" | "shared";

function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debouncedValue;
}

function EmailRow({
  msg,
  selected,
  alreadyAttached,
  onClick,
}: {
  msg: EmailMessage;
  selected: boolean;
  alreadyAttached: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={`inbox-row-${msg.id}`}
      className={`w-full text-left px-4 py-3 flex items-start gap-3 border-b-2 border-[#CBD5E1] last:border-b-0 transition-colors ${
        selected
          ? "bg-[#EEF4FF] border-l-2 border-l-primary"
          : "hover:bg-[#F8FAFF] border-l-2 border-l-transparent"
      }`}
    >
      <div
        className={`mt-0.5 w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
          selected ? "bg-primary text-white" : "bg-[#F0F2F5] text-foreground"
        }`}
      >
        {msg.from.charAt(0)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className={`text-sm truncate ${!msg.isRead ? "font-bold text-foreground" : "font-semibold text-foreground"}`}>
            {msg.from}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {msg.hasAttachment && <Paperclip className="w-3 h-3 text-muted-foreground" />}
            {alreadyAttached && (
              <span title="Already attached to this case">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#34C759]" />
              </span>
            )}
            <span className="text-[11px] text-muted-foreground whitespace-nowrap">{msg.timestamp}</span>
          </div>
        </div>
        <div className={`text-xs truncate mt-0.5 ${!msg.isRead ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
          {msg.subject}
        </div>
        <div className="text-[11px] text-muted-foreground truncate mt-0.5 leading-tight">
          {msg.body.split("\n")[0]}
        </div>
      </div>
    </button>
  );
}

export function InboxBrowserModal({ open, caseId, sharedMailboxConfigured, onClose, onAttached, inline = false }: Props) {
  const queryClient = useQueryClient();
  const [mailboxTab, setMailboxTab] = useState<MailboxTab>("personal");
  const [searchInput, setSearchInput] = useState("");
  const [selectedMsg, setSelectedMsg] = useState<EmailMessage | null>(null);
  const [attachedIds, setAttachedIds] = useState<Set<string>>(new Set());
  const searchRef = useRef<HTMLInputElement>(null);

  const debouncedQuery = useDebounce(searchInput, 350);

  const browseQuery = useBrowseInboxMessages(
    { mailbox: mailboxTab, ...(debouncedQuery ? { q: debouncedQuery } : {}) },
    {
      query: {
        queryKey: getBrowseInboxMessagesQueryKey({ mailbox: mailboxTab, q: debouncedQuery || undefined }),
        enabled: open,
        staleTime: 60_000,
      },
    },
  );

  const attachMutation = useAttachEmailToCase();

  // Focus search when opened
  useEffect(() => {
    if (open) {
      setTimeout(() => searchRef.current?.focus(), 80);
      setSelectedMsg(null);
      setSearchInput("");
    }
  }, [open]);

  // Clear selection when switching tabs or searching
  useEffect(() => { setSelectedMsg(null); }, [mailboxTab, debouncedQuery]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    function handle(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [open, onClose]);

  const handleAttach = useCallback(() => {
    if (!selectedMsg || attachedIds.has(selectedMsg.id)) return;
    attachMutation.mutate(
      {
        caseId,
        data: { graphMessageId: selectedMsg.id, mailbox: mailboxTab },
      },
      {
        onSuccess: () => {
          setAttachedIds(prev => new Set([...prev, selectedMsg.id]));
          queryClient.invalidateQueries({ queryKey: getListEmailMessagesQueryKey(caseId) });
          toast.success("Email attached to case", {
            description: `"${selectedMsg.subject}" added to the email thread.`,
          });
          onAttached();
          onClose();
        },
        onError: (err) => {
          const detail = err instanceof Error ? err.message : String(err);
          toast.error("Failed to attach email", { description: detail });
        },
      },
    );
  }, [selectedMsg, attachedIds, attachMutation, caseId, queryClient, onAttached, onClose]);

  if (!open) return null;

  const messages = (browseQuery.data ?? []) as EmailMessage[];
  const isLoading = browseQuery.isLoading;
  const isError = browseQuery.isError;
  const isAlreadyAttached = selectedMsg ? attachedIds.has(selectedMsg.id) : false;
  const canAttach = !!selectedMsg && !isAlreadyAttached && !attachMutation.isPending;

  const content = (
    <div
      className={inline ? "h-full flex flex-col bg-white overflow-hidden" : "fixed inset-y-0 right-0 z-50 flex flex-col bg-white shadow-2xl border-l border-[#E5E5EA]"}
      style={inline ? undefined : { width: "min(680px, 96vw)" }}
      data-testid="inbox-browser-modal"
      role="dialog"
      aria-modal
       aria-label="Attach new email from inbox"
    >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E5E5EA] bg-[#EEF4FF] shrink-0">
          <div className="flex items-center gap-2.5">
            <Link2 className="w-5 h-5 text-[#1E2761]" />
            <div>
             <h2 className="text-base font-bold text-[#1E2761]">Attach New Email to Case</h2>
              <p className="text-xs text-muted-foreground">Select an email from your inbox to link to <strong>{caseId}</strong></p>
            </div>
          </div>
          <button
            onClick={onClose}
            data-testid="btn-close-inbox-browser"
            className="p-1.5 rounded-lg hover:bg-[#D6E4FF] transition-colors text-muted-foreground hover:text-foreground"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mailbox tabs */}
        <div className="flex border-b border-[#E5E5EA] shrink-0">
          {(["personal", "shared"] as MailboxTab[]).map(tab => (
            <button
              key={tab}
              type="button"
              onClick={() => setMailboxTab(tab)}
              disabled={tab === "shared" && !sharedMailboxConfigured}
              data-testid={`tab-mailbox-${tab}`}
              className={`flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold transition-colors border-b-2 disabled:opacity-40 disabled:cursor-not-allowed ${
                mailboxTab === tab
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab === "personal" ? (
                <><Inbox className="w-4 h-4" /> My Inbox</>
              ) : (
                <>
                  <Mail className="w-4 h-4" /> Customer Service Inbox
                  {!sharedMailboxConfigured && (
                    <span className="ml-1 text-[10px] font-normal text-muted-foreground">(not configured)</span>
                  )}
                </>
              )}
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="px-4 py-3 border-b border-[#E5E5EA] shrink-0">
          <div className="flex items-center gap-2 rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 focus-within:border-primary transition-colors">
            <Search className="w-4 h-4 text-muted-foreground shrink-0" />
            <input
              ref={searchRef}
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search by subject or sender…"
              data-testid="input-inbox-search"
              className="flex-1 bg-transparent text-sm focus:outline-none placeholder:text-muted-foreground/60"
            />
            {searchInput && (
              <button
                onClick={() => setSearchInput("")}
                className="text-muted-foreground hover:text-foreground transition-colors"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Content area: list + preview side by side */}
        <div className="flex-1 flex min-h-0">
          {/* Email list */}
          <div className="w-[55%] border-r border-[#E5E5EA] overflow-y-auto shrink-0">
            {isLoading && (
              <div className="flex items-center justify-center h-32 gap-2 text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="text-sm">Loading inbox…</span>
              </div>
            )}
            {isError && (
              <div className="flex flex-col items-center justify-center h-32 gap-2 text-muted-foreground px-4 text-center">
                <AlertCircle className="w-6 h-6 text-destructive/60" />
                <span className="text-sm">Could not load inbox. Check your Graph credentials.</span>
              </div>
            )}
            {!isLoading && !isError && messages.length === 0 && (
              <div className="flex flex-col items-center justify-center h-32 gap-2 text-muted-foreground px-4 text-center">
                <Mail className="w-6 h-6 opacity-30" />
                <span className="text-sm">No messages{searchInput ? " matching your search" : ""}</span>
              </div>
            )}
            {!isLoading && messages.map(msg => (
              <EmailRow
                key={msg.id}
                msg={msg}
                selected={selectedMsg?.id === msg.id}
                alreadyAttached={attachedIds.has(msg.id)}
                onClick={() => setSelectedMsg(msg)}
              />
            ))}
          </div>

          {/* Preview pane */}
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {!selectedMsg ? (
              <div className="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground px-6 text-center">
                <Mail className="w-8 h-8 opacity-20" />
                <p className="text-sm">Select an email to preview it</p>
              </div>
            ) : (
              <div className="flex flex-col h-full">
                {/* Preview header */}
                <div className="px-5 pt-4 pb-3 border-b border-[#F0F2F5] shrink-0">
                  <div className="text-sm font-bold text-foreground leading-snug">{selectedMsg.subject}</div>
                  <div className="text-xs text-muted-foreground mt-1">
                    <span className="font-medium text-foreground">{selectedMsg.from}</span>
                    {" · "}
                    {selectedMsg.fromEmail}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">{selectedMsg.timestamp}</div>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto px-5 py-4">
                  <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap">
                    {selectedMsg.body}
                  </p>
                  {selectedMsg.hasAttachment && (
                    <div className="mt-3 flex items-center gap-1.5 text-xs text-primary bg-[#E8EEFF] rounded px-2 py-1.5 w-fit">
                      <Paperclip className="w-3 h-3" />
                      Attachments included
                    </div>
                  )}
                </div>

                {/* Action footer */}
                <div className="shrink-0 px-5 py-4 border-t border-[#E5E5EA] bg-[#FAFBFC]">
                  {isAlreadyAttached ? (
                    <div className="flex items-center gap-2 text-sm text-[#34C759] font-semibold">
                      <CheckCircle2 className="w-4 h-4" />
                      Attached to this case
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleAttach}
                      disabled={!canAttach}
                      data-testid="btn-attach-to-case"
                      className="w-full flex items-center justify-center gap-2 bg-[#1E2761] hover:bg-[#1E2761]/90 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg px-4 py-2.5 transition-colors"
                    >
                      {attachMutation.isPending ? (
                        <><Loader2 className="w-4 h-4 animate-spin" /> Attaching…</>
                      ) : (
                        <><Link2 className="w-4 h-4" /> Attach to Case</>
                      )}
                    </button>
                  )}
                  <p className="text-[11px] text-muted-foreground text-center mt-2">
                    The original email stays in your inbox — only a link is saved.
  </p>
                </div>
              </div>
            )}
          </div>
        </div>
    </div>
  );

  if (inline) return content;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden
      />
      {content}
    </>
  );
}
