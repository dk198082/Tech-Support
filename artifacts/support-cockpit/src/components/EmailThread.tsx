import { useState, useRef, useEffect, useMemo, forwardRef, useCallback } from "react";
import {
  Paperclip, Send, ChevronDown, ChevronUp,
  Bold, Italic, Underline, Link2, Mail, X, UserPlus, ArrowDownToLine, Maximize2,
  Reply, ReplyAll, Forward, ChevronLeft
} from "lucide-react";
import { toast } from "sonner";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import {
  useSendEmailMessage,
  getListEmailMessagesQueryKey,
  useListDirectoryUsers,
  getListDirectoryUsersQueryKey,
} from "@workspace/api-client-react";
import type { DirectoryUser } from "@workspace/api-client-react";
import { Case, EmailMessage, LogEntry, EmailComposeAction } from "../lib/types";
import { CrmData, getContact, getContactsForAccount } from "../lib/crm";
import { EmailAttachmentSection } from "./EmailAttachmentSection";
import { emailPreview, emailHistoryThrough, formatEmailContent, formatEmailHistory } from "../lib/email-content";
import { EmailHtmlContent } from "./EmailHtmlContent";
import { RecipientAssignmentDialog, type AssignmentRecipient } from "./RecipientAssignmentDialog";
import {
  OutlookRecipientPicker,
  type Recipient,
  type RecipientState,
  type RecipientDraftState,
  type RecipientField,
  type RecipientOption,
  emptyRecipientDrafts,
} from "./OutlookRecipientPicker";
import { OutlookReadingWorkspace } from "./OutlookReadingWorkspace";
import { caseEmailBodyQueryKey, fetchCaseEmailBody } from "../lib/mailbox-api";
import { CaseEmailHistory } from "./CaseEmailHistory";
import { resolveEmailRecipientKind, sentEmailLogDescription } from "../lib/email-recipient";

interface Props {
  caseData: Case;
  crm: CrmData;
  messages: EmailMessage[];
  onSendAndLog: (msg: EmailMessage, logEntry: LogEntry) => void;
  onMarkRead: () => void;
  openTrigger?: number;
  onOpenInboxBrowser?: () => void;
  resetViewTrigger?: number;
  highlightEmailId?: string;
  onComposeAction?: (action: EmailComposeAction, message: EmailMessage, thread: EmailMessage[]) => void;
  onAfterSend?: (recipient: AssignmentRecipient) => void;
}

function normalizeAddress(value: string) {
  return value.trim().toLowerCase();
}

function emailTimestampValue(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export const EmailThread = forwardRef<HTMLTextAreaElement, Props>(
  ({ caseData, crm, messages, onSendAndLog, onMarkRead, openTrigger, onOpenInboxBrowser, resetViewTrigger, highlightEmailId, onComposeAction, onAfterSend }, composerRef) => {
    const contactEmail = messages.find(m => m.direction === "inbound")?.fromEmail
      ?? `${caseData.contact.toLowerCase().replace(/\s/g, "")}@${caseData.customer.toLowerCase().replace(/\s/g, "")}.com`;

    const [replyBody, setReplyBody] = useState("");
    const [isSending, setIsSending] = useState(false);
    const [composerOpen, setComposerOpen] = useState(false);
    const [showCcBcc, setShowCcBcc] = useState(false);
    const [recipients, setRecipients] = useState<RecipientState>({ to: [], cc: [], bcc: [] });
    const [recipientInputs, setRecipientInputs] = useState<RecipientDraftState>(() => emptyRecipientDrafts());
    const [assignmentDialogOpen, setAssignmentDialogOpen] = useState(false);
    const [assignmentRecipients, setAssignmentRecipients] = useState<Recipient[]>([]);

    // Navigation State
    const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);

    const queryClient = useQueryClient();
    const sendEmailMutation = useSendEmailMessage();
    const directoryQuery = useListDirectoryUsers(undefined, {
      query: { queryKey: getListDirectoryUsersQueryKey(), staleTime: 5 * 60 * 1000 },
    });

    const subject = `RE: [${caseData.id}] ${caseData.title}`;
    const priorSentCount = messages.filter(m => m.direction === "outbound").length;

    // Always present the middle pane newest-first. Preserve the API's
    // oldest-first order as the fallback for any legacy timestamp we cannot parse.
    const displayMessages = useMemo(() => messages
      .map((message, index) => ({ message, index, timestamp: emailTimestampValue(message.timestamp) }))
      .sort((a, b) => {
        if (a.timestamp !== null && b.timestamp !== null) return b.timestamp - a.timestamp;
        if (a.timestamp !== null) return -1;
        if (b.timestamp !== null) return 1;
        return b.index - a.index;
      })
      .map(item => item.message), [messages]);
    const newestMessageId = displayMessages[0]?.id;
    const onMarkReadRef = useRef(onMarkRead);

    useEffect(() => {
      onMarkReadRef.current = onMarkRead;
    }, [onMarkRead]);

    const recipientOptions = useMemo<RecipientOption[]>(() => {
      const externalContacts = getContactsForAccount(crm, caseData.accountId)
        .filter(contact => Boolean(contact.email))
        .map(contact => ({ address: contact.email!, label: contact.name, kind: "external" as const }));
      const currentContact: Recipient = { address: contactEmail, label: caseData.contact, kind: "external" };
      const internalContacts = (directoryQuery.data ?? [])
        .filter((user: DirectoryUser) => Boolean(user.email))
        .map((user: DirectoryUser) => ({
          address: user.email!,
          label: user.displayName,
          detail: user.jobTitle || "Internal",
          kind: "internal" as const,
        }));

      const seen = new Set<string>();
      return [currentContact, ...externalContacts, ...internalContacts].filter(recipient => {
        const key = normalizeAddress(recipient.address);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }, [caseData.accountId, caseData.contact, contactEmail, crm, directoryQuery.data]);

    // Reset thread state when changing cases
    useEffect(() => {
      setRecipients({
        to: [{ address: contactEmail, label: caseData.contact, kind: "external" }],
        cc: [], bcc: [],
      });
      setRecipientInputs(emptyRecipientDrafts());
      setShowCcBcc(false);
    }, [caseData.id, caseData.contact, contactEmail]);

    useEffect(() => {
      if (!highlightEmailId && newestMessageId) {
        setSelectedMessageId(newestMessageId);
      }
    }, [caseData.id, highlightEmailId, newestMessageId]);

    // Mark the thread read once per mounted case. Keep the latest callback in a
    // ref so query invalidation and parent re-renders cannot restart this effect.
    useEffect(() => {
      onMarkReadRef.current();
    }, [caseData.id]);

    // Reset the view to the top of thread when Emails tab is selected
    useEffect(() => {
      if (!resetViewTrigger) return;
      if (newestMessageId) {
        setSelectedMessageId(newestMessageId);
      }
    }, [resetViewTrigger, newestMessageId]);

    // External trigger (e.g. QuickActionBar "Reply" button)
    useEffect(() => {
      if (openTrigger) setComposerOpen(true);
    }, [openTrigger]);

    // Highlight from log
    useEffect(() => {
      if (highlightEmailId) {
        setSelectedMessageId(highlightEmailId);
      }
    }, [highlightEmailId]);

    // Lazy load body
    const { data: fullBodyData, isLoading: isBodyLoading } = useQuery({
      queryKey: caseEmailBodyQueryKey(caseData.id, selectedMessageId ?? ""),
      queryFn: () => fetchCaseEmailBody(caseData.id, selectedMessageId!),
      enabled: !!selectedMessageId,
      staleTime: 60 * 60_000,
    });

    const selectedMessage = displayMessages.find(m => m.id === selectedMessageId);

    // In case the message was loaded with partial content initially, replace it with the lazy loaded content if available
    const displayBody = fullBodyData?.body ?? selectedMessage?.body ?? "";
    const messageHistory = selectedMessage ? emailHistoryThrough(messages, selectedMessage.id) : [];

    function sendEmail(assignmentRecipient?: Recipient) {
      if (!replyBody.trim() || recipients.to.length === 0 || isSending) return;

      const candidate = assignmentRecipient ?? recipients.to[0];
      const selectedRecipient = {
        ...candidate,
        kind: resolveEmailRecipientKind(candidate.address, candidate.kind),
      };
      const now = new Date();
      const logDescription = sentEmailLogDescription(selectedRecipient, subject, priorSentCount);

      const logEntry: LogEntry = {
        id: `email-sent-${Date.now()}`,
        type: "email",
        actor: "J. Martinez",
        timestamp: `Today ${now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}`,
        description: logDescription,
      };

      setIsSending(true);
      sendEmailMutation.mutate(
        {
          caseId: caseData.id,
          data: {
            subject,
            body: replyBody.trim(),
            toEmail: recipients.to.map(recipient => recipient.address).join(","),
            ...(recipients.cc.length > 0 ? { cc: recipients.cc.map(recipient => recipient.address).join(",") } : {}),
            ...(recipients.bcc.length > 0 ? { bcc: recipients.bcc.map(recipient => recipient.address).join(",") } : {}),
          },
        },
        {
          onSuccess: (sentMsg) => {
            if (sentMsg.caseHistorySaved === false) {
              toast.warning("Email sent; shared history is awaiting recovery. Do not resend.");
            }
            queryClient.invalidateQueries({ queryKey: getListEmailMessagesQueryKey(caseData.id) });
            onSendAndLog(sentMsg as EmailMessage, logEntry);
            onAfterSend?.({
              address: selectedRecipient.address,
              label: selectedRecipient.label || selectedRecipient.address,
              kind: selectedRecipient.kind,
            });
            setReplyBody("");
            setRecipients({ to: [], cc: [], bcc: [] });
            setRecipientInputs(emptyRecipientDrafts());
            setAssignmentRecipients([]);
            toast.success("Email sent and logged to case.");
            setComposerOpen(false);
          },
          onError: (err) => {
            const detail = err instanceof Error ? err.message : String(err);
            toast.error("Failed to send email", { description: detail });
          },
          onSettled: () => setIsSending(false),
        },
      );
    }

    function handleSend() {
      if (!replyBody.trim() || recipients.to.length === 0 || isSending) return;
      const seen = new Set<string>();
      const candidates = (["to", "cc", "bcc"] as RecipientField[]).flatMap(field =>
        recipients[field].map(recipient =>
          ({
            ...(recipientOptions.find(option => normalizeAddress(option.address) === normalizeAddress(recipient.address)) ?? recipient),
            kind: resolveEmailRecipientKind(recipient.address, recipient.kind),
          })
        )
      ).filter(recipient => {
        const address = normalizeAddress(recipient.address);
        if (seen.has(address)) return false;
        seen.add(address);
        return true;
      });
      if (candidates.length > 1) {
        setAssignmentRecipients(candidates);
        setAssignmentDialogOpen(true);
        return;
      }
      sendEmail(candidates[0]);
    }

    function formatText(tag: "b" | "i" | "u") {
      const ta = (composerRef as React.RefObject<HTMLTextAreaElement>)?.current;
      if (!ta) return;
      const { selectionStart: s, selectionEnd: e, value } = ta;
      if (s === e) return;
      const map = { b: "**", i: "_", u: "__" };
      const wrap = map[tag];
      const next = value.slice(0, s) + wrap + value.slice(s, e) + wrap + value.slice(e);
      setReplyBody(next);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(s + wrap.length, e + wrap.length);
      });
    }

    const messagePane = (
      <div className="flex flex-col h-full bg-[#FAFAFC] border-r border-[#E5E5EA]">
        <div className="shrink-0 px-4 py-3 border-b border-[#E5E5EA] bg-white flex items-center justify-between gap-3">
          <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
            Email thread
          </span>
          {onOpenInboxBrowser && (
            <button
              type="button"
              onClick={onOpenInboxBrowser}
              data-testid="btn-attach-new-email"
              className="flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-[11px] font-semibold text-primary hover:bg-primary/10 transition-colors whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              Attach New
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto divide-y-2 divide-[#CBD5E1]">
          {displayMessages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-muted-foreground text-sm gap-2">
              <Mail className="w-8 h-8 opacity-30" />
              <span>No emails on this case yet</span>
            </div>
          ) : (
            displayMessages.map((msg) => (
              <button
                key={msg.id}
                data-testid={`btn-toggle-email-${msg.id}`}
                onClick={() => setSelectedMessageId(msg.id)}
              className={`w-full text-left px-4 py-3 flex flex-col gap-1 border-2 border-transparent transition-colors ${
                  selectedMessageId === msg.id
                  ? "bg-[#E8EEFF] border-primary rounded-md"
                  : !msg.isRead && msg.direction === "inbound"
                    ? "bg-white border-b-[#CBD5E1]"
                    : "bg-[#FAFAFC] border-b-[#CBD5E1]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className={`text-sm truncate ${!msg.isRead && msg.direction === "inbound" ? "font-bold text-foreground" : "font-semibold text-muted-foreground"}`}>
                    {msg.from}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {(msg.hasAttachment || msg.attachments?.length) && (
                      <Paperclip className="w-3 h-3 text-muted-foreground" aria-label="Has attachment" />
                    )}
                    <span className="text-[11px] text-muted-foreground whitespace-nowrap pt-0.5">
                      {msg.timestamp}
                    </span>
                  </div>
                </div>
                <div
                  title={msg.subject || "(no subject)"}
                  className="text-[13px] font-bold leading-snug text-foreground"
                >
                  {msg.subject || "(no subject)"}
                </div>
                <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  {emailPreview(msg.body) || "No message content available."}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    );

    const readingPane = (
      <div className="flex flex-col h-full overflow-hidden relative">
        <RecipientAssignmentDialog
          open={assignmentDialogOpen}
          channel="email"
          recipients={assignmentRecipients}
          assignedTo={caseData.assignedTo}
          onOpenChange={open => {
            setAssignmentDialogOpen(open);
            if (!open) setAssignmentRecipients([]);
          }}
          onConfirm={recipient => {
            setAssignmentDialogOpen(false);
            setAssignmentRecipients([]);
            sendEmail(recipient);
          }}
        />

        {!selectedMessage ? (
          <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground">
            <Mail className="w-12 h-12 opacity-20 mb-3" />
            <p className="text-sm font-medium">Select a message to read</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto flex flex-col">
            <div className="shrink-0 px-6 pt-5 pb-4 border-b border-[#E5E5EA]">
              <div className="flex items-start justify-between gap-4">
                <button className="@[600px]:hidden p-1 -ml-2 mb-2 text-muted-foreground hover:bg-black/5 rounded" onClick={() => setSelectedMessageId(null)}>
                  <ChevronLeft className="w-5 h-5" />
                </button>
              </div>
              <h1 className="text-lg font-bold text-foreground leading-tight mb-4 pr-6">
                {selectedMessage.subject || "(no subject)"}
              </h1>
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                    selectedMessage.direction === "outbound" ? "bg-[#E8EEFF] text-primary" : "bg-[#F0F2F5] text-foreground"
                  }`}>
                    {selectedMessage.from.charAt(0)}
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-foreground">
                      {selectedMessage.from}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {selectedMessage.fromEmail}
                    </div>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <div className="text-xs text-muted-foreground whitespace-nowrap">
                    {selectedMessage.timestamp}
                  </div>
                  <div className="flex items-center gap-1">
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                      selectedMessage.direction === "outbound"
                        ? "bg-[#E8EEFF] text-primary"
                        : "bg-[#EAF8F3] text-[#087F5B]"
                    }`}>
                      {selectedMessage.direction === "outbound" ? "Outbound" : "Inbound"}
                    </span>
                    {selectedMessage.source === "attached" && (
                      <span className="flex items-center gap-1 text-[10px] font-semibold text-[#5856D6] bg-[#F0EEFF] border border-[#5856D6]/20 px-1.5 py-0.5 rounded-full">
                        <ArrowDownToLine className="w-2.5 h-2.5" /> Attached
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 mt-5">
                <button
                  type="button"
                  data-testid={`email-action-reply-${selectedMessage.id}`}
                  onClick={() => {
                    if (onComposeAction) {
                      onComposeAction("reply", { ...selectedMessage, body: displayBody }, messageHistory);
                    } else {
                      setComposerOpen(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#D7DBE0] px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-[#F5F7FA]"
                >
                  <Reply className="h-3.5 w-3.5" /> Reply
                </button>
                <button
                  type="button"
                  data-testid={`email-action-reply-all-${selectedMessage.id}`}
                  onClick={() => {
                    if (onComposeAction) {
                      onComposeAction("replyAll", { ...selectedMessage, body: displayBody }, messageHistory);
                    } else {
                      setComposerOpen(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#D7DBE0] px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-[#F5F7FA]"
                >
                  <ReplyAll className="h-3.5 w-3.5" /> Reply all
                </button>
                <button
                  type="button"
                  data-testid={`email-action-forward-${selectedMessage.id}`}
                  onClick={() => {
                    if (onComposeAction) {
                      onComposeAction("forward", { ...selectedMessage, body: displayBody }, messageHistory);
                    } else {
                      setComposerOpen(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#D7DBE0] px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-[#F5F7FA]"
                >
                  <Forward className="h-3.5 w-3.5" /> Forward
                </button>
              </div>
            </div>

            <EmailAttachmentSection
              attachments={selectedMessage.attachments}
              emptyMessage={(selectedMessage.hasAttachment || selectedMessage.source === "attached")
                ? "This email may have attachments, but their files are no longer available to open."
                : "No file attachments."}
              getViewUrl={attachment => `/api/email/${encodeURIComponent(caseData.id)}/messages/${encodeURIComponent(
                attachment.emailId ?? selectedMessage.id
              )}/attachments/${encodeURIComponent(attachment.id)}/view`}
              testId={`case-email-attachments-${selectedMessage.id}`}
              attachmentTestId={attachment => `case-email-attachment-view-${selectedMessage.id}-${attachment.id}`}
            />

            <div className="flex-1 px-6 py-5 min-h-[200px]">
              <div className="mb-3 flex items-center gap-3 border-t-2 border-[#CBD5E1] pt-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Current email
                </span>
                <div className="h-px flex-1 bg-[#E5E7EB]" />
              </div>
              {isBodyLoading ? (
                <div className="text-sm text-muted-foreground animate-pulse">Loading message content...</div>
              ) : (
              <div
                className="prose max-w-none whitespace-pre-wrap break-words text-foreground prose-p:leading-relaxed prose-a:text-primary hover:prose-a:underline"
                style={{
                  fontFamily: 'Calibri, "Segoe UI", Arial, sans-serif',
                  fontSize: "14px",
                  lineHeight: 1.45,
                }}
                data-testid="case-email-preview"
              >
                {displayBody
                  ? <EmailHtmlContent html={displayBody} testId="case-email-html-preview" />
                  : <div>No message content available.</div>}
                <CaseEmailHistory caseId={caseData.id} messages={messageHistory.slice(0, -1)} currentBody={displayBody} testId="case-email-history" />
              </div>
              )}
            </div>
          </div>
        )}

        {/* Composer - Pinned to bottom of reading pane */}
        {composerOpen && (
          <div className="shrink-0 border-t border-[#E5E5EA] bg-white shadow-[0_-4px_12px_rgba(0,0,0,0.04)] mt-auto z-10">
            <div className="border-b border-[#F0F2F5] px-4 pb-2 pt-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <OutlookRecipientPicker
                    recipients={recipients}
                    drafts={recipientInputs}
                    options={recipientOptions}
                    onRecipientsChange={setRecipients}
                    onDraftsChange={setRecipientInputs}
                    fields={showCcBcc ? ["to", "cc", "bcc"] : ["to"]}
                    testIdPrefix="recipient"
                    isDirectoryLoading={directoryQuery.isLoading}
                    isDirectoryError={directoryQuery.isError}
                  />
                </div>
                <div className="flex items-center gap-1 shrink-0 ml-2">
                  <button
                    onClick={() => setShowCcBcc(v => !v)}
                    className={`p-1 rounded text-xs font-medium transition-colors ${showCcBcc ? "bg-[#E8EEFF] text-primary" : "text-muted-foreground hover:bg-[#F0F2F5] hover:text-foreground"}`}
                    title="Add CC / BCC"
                  >
                    <UserPlus className="w-4 h-4" strokeWidth={2.25} />
                  </button>
                  <button
                    onClick={() => { setComposerOpen(false); setShowCcBcc(false); setRecipientInputs(emptyRecipientDrafts()); }}
                    className="p-1 rounded hover:bg-[#F0F2F5] text-muted-foreground hover:text-foreground transition-colors"
                    aria-label="Collapse reply"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs py-1">
                <span className="text-muted-foreground w-10 shrink-0">Subject:</span>
                <span className="text-foreground font-medium truncate">
                  {subject}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-0.5 px-3 pt-1.5 pb-1 border-b border-[#F0F2F5]">
              {([["b", Bold], ["i", Italic], ["u", Underline], ["link", Link2]] as const).map(([tag, Icon]) => (
                <button
                  key={tag}
                  onMouseDown={e => { e.preventDefault(); if (tag !== "link") formatText(tag as "b" | "i" | "u"); }}
                  className="p-1.5 rounded hover:bg-[#F0F2F5] text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>

            <textarea
              ref={composerRef}
              value={replyBody}
              onChange={e => setReplyBody(e.target.value)}
              placeholder="Type your reply…"
              rows={5}
              className="w-full px-4 py-3 text-sm resize-none focus:outline-none placeholder:text-muted-foreground"
            />

            <div className="flex items-center justify-between px-4 pb-3 pt-1">
              <button
                type="button"
                className="p-1.5 rounded hover:bg-[#F0F2F5] text-muted-foreground hover:text-primary transition-colors"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <button
                onClick={handleSend}
                disabled={!replyBody.trim() || recipients.to.length === 0 || isSending}
                className="flex items-center gap-1.5 bg-primary hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-full px-3.5 py-1.5 transition-colors"
              >
                {isSending ? "Sending…" : "Send & Log"}
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    );

    return (
      <OutlookReadingWorkspace
        messagePane={messagePane}
        readingPane={readingPane}
        mobileView={selectedMessageId ? "reading" : "messages"}
      />
    );
  }
);

EmailThread.displayName = "EmailThread";
