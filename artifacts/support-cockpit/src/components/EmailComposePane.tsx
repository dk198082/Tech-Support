/**
 * EmailComposePane — full email compose form for the right-hand context pane.
 *
 * Opened when the agent clicks the "Email" button in the Actions bar. Shares
 * the same compose logic as the EmailThread bottom composer but lives in its
 * own full-height column rather than a collapsed sheet at the bottom of the
 * middle pane.
 */
import { useState, useEffect, useMemo, useRef } from "react";
import {
  Send, Paperclip, ExternalLink, X,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  useSendEmailMessage,
  getListEmailMessagesQueryKey,
  useListDirectoryUsers,
  getListDirectoryUsersQueryKey,
} from "@workspace/api-client-react";
import type { DirectoryUser } from "@workspace/api-client-react";
import { Case, EmailComposeDraft, EmailMessage, EmailRecipient, LogEntry, KnowledgeBaseEmailAttachment } from "../lib/types";
import { CrmData, getContact, getContactsForAccount } from "../lib/crm";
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
import { RichComposer } from "./RichComposer";
import { MicrosoftDraftAttachments } from "./MicrosoftDraftAttachments";
import { DraftPreparationStatus } from "./DraftPreparationStatus";
import { EmailSettingsDialog } from "./EmailSettingsDialog";
import { ComposeGuardDialogs, DraftStatusChip } from "./ComposeGuards";
import { useComposeCore } from "../hooks/use-compose-core";
import { useSessionKey } from "../hooks/use-session-key";
import { buildThreadQuoteHtml } from "../lib/rich-html";
import { ensureCaseSubjectPrefix } from "../lib/email-subject";
import { resolveEmailRecipientKind, sentEmailLogDescription } from "../lib/email-recipient";

// ─── Types ───────────────────────────────────────────────────────────────────

function normalizeAddress(value: string) {
  return value.trim().toLowerCase();
}

// ─── EmailComposePane ─────────────────────────────────────────────────────────

interface Props {
  caseData: Case;
  crm: CrmData;
  messages: EmailMessage[];
  /** A per-message Reply, Reply All, or Forward draft from the case Email tab. */
  draft?: EmailComposeDraft;
  onSendAndLog: (msg: EmailMessage, logEntry: LogEntry) => void;
  onClose: () => void;
  /** Called after a successful send with the selected To recipient. */
  onAfterSend?: (recipient: AssignmentRecipient) => void;
  knowledgeBaseAttachments?: KnowledgeBaseEmailAttachment[];
  onRemoveKnowledgeBaseAttachment?: (documentId: string) => void;
  onKnowledgeBaseAttachmentsSent?: () => void;
  /** Restores KB references stored on a resumed draft. */
  onRestoreKnowledgeBaseAttachments?: (attachments: KnowledgeBaseEmailAttachment[]) => void;
}

export function EmailComposePane({
  caseData,
  crm,
  messages,
  draft,
  onSendAndLog,
  onClose,
  onAfterSend,
  knowledgeBaseAttachments = [],
  onRemoveKnowledgeBaseAttachment,
  onKnowledgeBaseAttachmentsSent,
  onRestoreKnowledgeBaseAttachments,
}: Props) {
  const queryClient = useQueryClient();
  const sendMutation = useSendEmailMessage();
  const sessionKey = useSessionKey();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const directoryQuery = useListDirectoryUsers(undefined, {
    query: {
      queryKey: getListDirectoryUsersQueryKey(),
      staleTime: 5 * 60 * 1000,
    },
  });

  // Only use an address stored on the real CRM contact. Never manufacture a
  // recipient from a display name or account name.
  const contactEmail = getContact(crm, caseData.contactId)?.email?.trim() || null;

  const priorSentCount = messages.filter(m => m.direction === "outbound").length;
  const preparedDraft = useMemo(() => {
    const fallback: Recipient | null = contactEmail
      ? { address: contactEmail, label: caseData.contact, kind: "external" }
      : null;
    if (!draft) {
      return {
        subject: ensureCaseSubjectPrefix(`RE: [${caseData.id}] ${caseData.title}`, caseData.id),
        recipients: { to: fallback ? [fallback] : [], cc: [], bcc: [] } as Record<RecipientField, Recipient[]>,
        originalAttachments: [],
        includeOriginalAttachments: false,
      };
    }

    const source = draft.message;
    const ownAddresses = new Set(
      draft.thread
        .filter(message => message.direction === "outbound")
        .map(message => normalizeAddress(message.fromEmail))
        .filter(Boolean),
    );
    const recentExternalAddress = [...draft.thread]
      .reverse()
      .find(message => message.direction === "inbound" && message.fromEmail)?.fromEmail
      ?? contactEmail
      ?? undefined;
    const toRecipient = (item: EmailRecipient | string | undefined): Recipient | null => {
      const address = typeof item === "string" ? item : item?.address;
      if (!address || ownAddresses.has(normalizeAddress(address))) return null;
      return {
        address,
        label: typeof item === "string" ? item : item?.name || address,
        kind: "external",
      };
    };
    const uniqueRecipients = (items: Array<EmailRecipient | string | undefined>) => {
      const seen = new Set<string>();
      return items
        .map(toRecipient)
        .filter((recipient): recipient is Recipient => Boolean(recipient))
        .filter(recipient => {
          const key = normalizeAddress(recipient.address);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
    };
    const bareSubject = source.subject.replace(/^(\s*(?:re|fw|fwd)\s*:\s*)+/i, "").trim() || source.subject;
    const replyTarget = source.direction === "inbound"
      ? source.fromEmail
      : source.toRecipients?.[0]?.address ?? recentExternalAddress;

    if (draft.action === "forward") {
      return {
        subject: ensureCaseSubjectPrefix(`FW: ${bareSubject}`, caseData.id),
        recipients: { to: [], cc: [], bcc: [] } as Record<RecipientField, Recipient[]>,
        originalAttachments: source.attachments ?? [],
        includeOriginalAttachments: true,
      };
    }

    if (draft.action === "replyAll") {
      const replyAllTo = source.direction === "inbound"
        ? [source.fromEmail]
        : source.toRecipients?.length
          ? source.toRecipients
          : [recentExternalAddress];
      const replyAllCc = source.direction === "inbound"
        ? [...(source.toRecipients ?? []), ...(source.ccRecipients ?? [])]
        : source.ccRecipients ?? [];
      const to = uniqueRecipients(replyAllTo);
      return {
        subject: ensureCaseSubjectPrefix(`RE: ${bareSubject}`, caseData.id),
        recipients: {
          to,
          cc: uniqueRecipients(replyAllCc).filter(recipient =>
            !to.some(toRecipient => normalizeAddress(toRecipient.address) === normalizeAddress(recipient.address)),
          ),
          bcc: [],
        } as Record<RecipientField, Recipient[]>,
        originalAttachments: source.attachments ?? [],
        includeOriginalAttachments: false,
      };
    }

    return {
      subject: ensureCaseSubjectPrefix(`RE: ${bareSubject}`, caseData.id),
      recipients: {
      to: uniqueRecipients([replyTarget]).length
        ? uniqueRecipients([replyTarget])
        : fallback
          ? [fallback]
          : [],
        cc: [],
        bcc: [],
      } as Record<RecipientField, Recipient[]>,
      originalAttachments: source.attachments ?? [],
      includeOriginalAttachments: false,
    };
  }, [caseData.contact, caseData.id, caseData.title, contactEmail, draft]);

  const quoteHtml = useMemo(() => (draft ? buildThreadQuoteHtml(draft.thread) : ""), [draft]);
  const contextKey = `case:${caseData.id}:${draft?.action ?? "new"}:${draft?.message.id ?? "none"}`;

  // ── Compose state ──
  const [subject,         setSubject]         = useState(preparedDraft.subject);
  const [isSending,       setIsSending]       = useState(false);
  const [recipients,      setRecipients]      = useState<RecipientState>(preparedDraft.recipients);
  const [includeOriginalAttachments, setIncludeOriginalAttachments] = useState(preparedDraft.includeOriginalAttachments);
  const [recipientInputs, setRecipientInputs] = useState<RecipientDraftState>(() => emptyRecipientDrafts());
  const [assignmentDialogOpen, setAssignmentDialogOpen] = useState(false);
  const [assignmentRecipients, setAssignmentRecipients] = useState<Recipient[]>([]);

  // Reset when the case changes or a new thread action opens this pane.
  useEffect(() => {
    setRecipients(preparedDraft.recipients);
    setRecipientInputs(emptyRecipientDrafts());
    setSubject(preparedDraft.subject);
    setIncludeOriginalAttachments(preparedDraft.includeOriginalAttachments);
  }, [preparedDraft]);

  // ── Recipient options ──
  const recipientOptions = useMemo<RecipientOption[]>(() => {
    const external = getContactsForAccount(crm, caseData.accountId)
      .filter(c => Boolean(c.email))
      .map(c => ({ address: c.email!, label: c.name, kind: "external" as const }));
    const internal = (directoryQuery.data ?? [])
      .filter((user: DirectoryUser) => Boolean(user.email) && user.email!.trim().toLowerCase().endsWith("@tiniusolsen.com"))
      .map((user: DirectoryUser) => ({
        address: user.email!,
        label: user.displayName,
        detail: user.jobTitle || "Internal",
        kind: "internal" as const,
      }));
    const seen = new Set<string>();
    return [...external, ...internal].filter(r => {
      const key = normalizeAddress(r.address);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [caseData.accountId, crm, directoryQuery.data]);

  // ── Shared compose core: case mail is sent from the verified personal mailbox ──
  const originalRefs = useMemo(() => preparedDraft.originalAttachments.map(attachment => ({
    type: "original",
    sourceMessageId: attachment.emailId ?? draft?.message.id ?? "",
    attachmentId: attachment.id,
    name: attachment.name,
    ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
  })), [draft?.message.id, preparedDraft.originalAttachments]);
  const addresses = (list: Recipient[]) => list.map(r => r.address);
  const core = useComposeCore({
    mode: "personal",
    sessionKey,
    contextKey,
    action: draft?.action ?? "new",
    caseId: caseData.id,
    ...(draft ? { sourceMessageId: draft.message.id } : {}),
    active: true,
    quoteHtml,
    fields: () => ({
      subject,
      to: addresses(recipients.to), cc: addresses(recipients.cc), bcc: addresses(recipients.bcc),
      attachmentRefs: [
        ...(includeOriginalAttachments ? originalRefs : []),
        ...knowledgeBaseAttachments.map(a => ({ type: "knowledgeBase", documentId: a.documentId, name: a.name })),
      ],
    }),
  });
  const { draft: draftState } = core;
  const resumedDraft = draftState.resumed;
  const restoreKbRef = useRef(onRestoreKnowledgeBaseAttachments);
  restoreKbRef.current = onRestoreKnowledgeBaseAttachments;

  // Apply a resumed Microsoft-backed draft to the surrounding form fields.
  useEffect(() => {
    if (!resumedDraft) return;
    const toRecipient = (address: string): Recipient => {
      const known = recipientOptions.find(o => normalizeAddress(o.address) === normalizeAddress(address));
      return { address, label: known?.label ?? address, kind: resolveEmailRecipientKind(address, known?.kind ?? "external") };
    };
    setSubject(resumedDraft.subject);
    setRecipients({ to: resumedDraft.to.map(toRecipient), cc: resumedDraft.cc.map(toRecipient), bcc: resumedDraft.bcc.map(toRecipient) });
    const refs = resumedDraft.attachmentRefs as Array<{ type?: string; documentId?: string; name?: string }>;
    setIncludeOriginalAttachments(refs.some(ref => ref.type === "original"));
    const kb = refs.filter(ref => ref.type === "knowledgeBase" && ref.documentId)
      .map(ref => ({ documentId: ref.documentId!, name: ref.name ?? ref.documentId! })) as unknown as KnowledgeBaseEmailAttachment[];
    if (kb.length > 0) restoreKbRef.current?.(kb);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumedDraft]);

  // Focus the top of the body once the editor is ready for a quoted reply.
  useEffect(() => {
    if (quoteHtml) requestAnimationFrame(() => core.editorRef.current?.focus(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.resetKey]);

  // The picker captures Escape while a lookup is active. Once it has dismissed
  // that lookup (or when none is open), preserve the pane's keyboard close path.
  const requestCloseRef = useRef(core.requestClose);
  requestCloseRef.current = core.requestClose;
  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      requestCloseRef.current(onClose);
    }
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [onClose]);

  const hasAttachments = (includeOriginalAttachments && preparedDraft.originalAttachments.length > 0) || knowledgeBaseAttachments.length > 0;

  function changeRecipients(next: RecipientState) { setRecipients(next); draftState.markDirty(); }
  function changeSubject(value: string) { setSubject(value); draftState.markDirty(); }
  function changeIncludeOriginal(value: boolean) { setIncludeOriginalAttachments(value); draftState.markDirty(); }

  // ── Send ──
  async function sendEmail(assignmentRecipient?: Recipient) {
    if (!core.authored.trim() || recipients.to.length === 0 || isSending) return;
    const candidate = assignmentRecipient ?? recipients.to[0];
    const selectedRecipient = {
      ...candidate,
      kind: resolveEmailRecipientKind(candidate.address, candidate.kind),
    };
    const now = new Date();
    const logEntry: LogEntry = {
      id: `email-sent-${Date.now()}`,
      type: "email",
      actor: "J. Martinez",
      timestamp: `Today ${now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}`,
      description: sentEmailLogDescription(selectedRecipient, subject, priorSentCount),
    };
    setIsSending(true);
    // Never send without draft protection: the draft is saved first and claimed by the server.
    const saved = await core.saveForSend();
    if (!saved) {
      setIsSending(false);
      toast.error("Email not sent", { description: "The draft could not be saved, so nothing was sent. Your message is still in the editor." });
      return;
    }
    core.delivery.start(saved);
    sendMutation.mutate(
      {
        caseId: caseData.id,
        data: {
          subject,
          ...core.buildBodies(),
          ...(draft ? { sourceMessageId: draft.message.id } : {}),
          workspaceDraftId: saved.id,
          workspaceDraftRevision: saved.revision,
          ...(draft && draft.action !== "forward" ? { replyToMessageId: draft.message.id } : {}),
          toEmail: recipients.to.map(r => r.address).join(","),
          ...(recipients.cc.length  > 0 ? { cc:  recipients.cc.map(r => r.address).join(",") } : {}),
          ...(recipients.bcc.length > 0 ? { bcc: recipients.bcc.map(r => r.address).join(",") } : {}),
            ...(includeOriginalAttachments && preparedDraft.originalAttachments.length > 0
              ? {
                  originalAttachments: preparedDraft.originalAttachments.map(attachment => ({
                    sourceMessageId: attachment.emailId ?? draft?.message.id ?? "",
                    attachmentId: attachment.id,
                    name: attachment.name,
                    ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
                  })).filter(attachment => attachment.sourceMessageId),
                }
              : {}),
            ...(knowledgeBaseAttachments.length > 0 ? { knowledgeBaseAttachments } : {}),
        },
      },
      {
        onSuccess: (sent) => {
          // The server already cleaned the working draft; clear dirty state before closing.
          draftState.markClean();
          if ((sent as { workspaceDraftCleanup?: boolean }).workspaceDraftCleanup === false) {
            toast.warning("Email sent, but the saved draft could not be cleaned up. Do not resend.");
          }
          if (sent.caseHistorySaved === false) {
            toast.warning("Email sent; shared history is awaiting recovery. Do not resend.");
          }
          queryClient.invalidateQueries({ queryKey: getListEmailMessagesQueryKey(caseData.id) });
          onSendAndLog(sent as EmailMessage, logEntry);
          // Notify the parent only after delivery succeeds.
          onAfterSend?.({
            address: selectedRecipient.address,
            label: selectedRecipient.label || selectedRecipient.address,
            kind: selectedRecipient.kind,
          });
          onKnowledgeBaseAttachmentsSent?.();
          setSubject(preparedDraft.subject);
          setRecipients({ to: [], cc: [], bcc: [] });
          setRecipientInputs(emptyRecipientDrafts());
          setAssignmentRecipients([]);
          toast.success("Email sent and logged to case.");
          onClose(); // collapse the pane after a successful send
        },
        onError: (err) => {
          toast.error("Failed to send email", { description: err instanceof Error ? err.message : String(err) });
        },
        onSettled: () => { core.delivery.stop(); setIsSending(false); },
      },
    );
  }

  function handleSend() {
    if (!core.authored.trim() || recipients.to.length === 0 || isSending) return;
    core.guardAttachment(hasAttachments || !!resumedDraft?.microsoftAttachments?.length, proceedSend);
  }

  function proceedSend() {
    const seen = new Set<string>();
    const candidates = (["to", "cc", "bcc"] as RecipientField[]).flatMap(field =>
      recipients[field].map(recipient =>
        ({
          ...(recipientOptions.find(option => normalizeAddress(option.address) === normalizeAddress(recipient.address))
            ?? recipient),
          kind: resolveEmailRecipientKind(recipient.address, recipient.kind),
        }),
      ),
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

  function handleOpenOutlook() {
    const toAddrs  = recipients.to .map(r => r.address).join(",");
    const ccAddrs  = recipients.cc .map(r => r.address).join(",");
    const bccAddrs = recipients.bcc.map(r => r.address).join(",");

    const params = new URLSearchParams();
    if (ccAddrs)  params.set("cc",  ccAddrs);
    if (bccAddrs) params.set("bcc", bccAddrs);
    params.set("subject", subject);
    const text = core.buildBodies().body;
    if (text.trim()) params.set("body", text);

    // URLSearchParams encodes spaces as "+"; mailto needs "%20"
    const qs = params.toString().replace(/\+/g, "%20");
    const mailto = `mailto:${encodeURIComponent(toAddrs)}${qs ? `?${qs}` : ""}`;

    window.open(mailto, "_blank");
  }

  const canSend = core.authored.trim().length > 0 && recipients.to.length > 0 && !isSending && !draftState.resuming;

  // ── Render ──
  return (
    <>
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
      <ComposeGuardDialogs {...core.guards} />
      <EmailSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        mode="personal"
        sessionKey={sessionKey}
        currentContextKey={contextKey}
        onResumeCurrent={() => core.requestReload()}
        resumeGuard={core.requestClose}
      />
      {core.loading && <p role="status" className="px-3 py-2 text-xs text-muted-foreground">Loading email settings and saved draft…</p>}
      <DraftPreparationStatus delivery={core.delivery} />
      <div inert={core.loading || isSending} aria-busy={core.loading || isSending} className="h-full flex flex-col bg-white" data-testid="email-compose-pane">
      {/* To / CC / BCC */}
      <div className="shrink-0 border-b border-[#F0F2F5] px-3 pb-2 pt-3">
        <OutlookRecipientPicker
          recipients={recipients}
          drafts={recipientInputs}
          options={recipientOptions}
          onRecipientsChange={changeRecipients}
          onDraftsChange={setRecipientInputs}
          testIdPrefix="compose"
          isDirectoryLoading={directoryQuery.isLoading}
          isDirectoryError={directoryQuery.isError}
        />
          <div className="flex items-center gap-1.5 text-xs">
          <span className="text-muted-foreground w-10 shrink-0">Subject:</span>
            <input
              value={subject}
              onChange={event => changeSubject(event.target.value)}
              data-testid="compose-subject"
              aria-label="Email subject"
              className="min-w-0 flex-1 bg-transparent font-medium text-foreground outline-none"
            />
        </div>
      </div>

      <RichComposer
        draftImages={resumedDraft ? { draftId: resumedDraft.id, mode: "personal", files: resumedDraft.microsoftAttachments } : undefined}
        ref={core.editorRef}
        initialHtml={core.initialHtml}
        resetKey={core.resetKey}
        onChange={core.onEditorChange}
        format={core.prefs.format}
        fontFamily={core.fontFamily}
        fontSizePt={core.fontSizePt}
        testIdPrefix="compose"
        className="flex-1"
        signatures={core.ws.signatures}
        signatureId={core.signatureId}
        onSignatureChange={core.changeSignature}
        onOpenSettings={() => setSettingsOpen(true)}
        toolbarRight={
          <>
            <button
              data-testid="compose-btn-attach-file"
              className="p-1.5 rounded hover:bg-[#F0F2F5] text-muted-foreground hover:text-primary transition-colors"
              title="Attach file"
            >
              <Paperclip className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleOpenOutlook}
              data-testid="compose-btn-open-outlook"
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors px-1.5 py-1 rounded hover:bg-[#F0F2F5]"
              title="Open in Outlook"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </>
        }
      />

      {draft && preparedDraft.originalAttachments.length > 0 && (
        <div className="shrink-0 border-t border-[#F0F2F5] px-3 py-2.5 space-y-2 bg-[#FAFBFC]">
          {draft.action === "forward" ? (
            <div className="text-xs text-foreground" data-testid="forward-attachments-included">
              <span className="font-semibold">Attachments included:</span>{" "}
              {preparedDraft.originalAttachments.map(attachment => attachment.name).join(", ")}
            </div>
          ) : (
            <label className="flex items-start gap-2 text-xs text-foreground cursor-pointer" data-testid="include-original-attachments">
              <input
                type="checkbox"
                checked={includeOriginalAttachments}
                onChange={event => changeIncludeOriginal(event.target.checked)}
                className="mt-0.5 accent-primary"
              />
              <span>
                Include original attachment{preparedDraft.originalAttachments.length === 1 ? "" : "s"}{" "}
                <span className="text-muted-foreground">
                  ({preparedDraft.originalAttachments.map(attachment => attachment.name).join(", ")})
                </span>
              </span>
            </label>
          )}
        </div>
      )}

      <MicrosoftDraftAttachments files={resumedDraft?.microsoftAttachments} onReload={core.requestReload} />
      {knowledgeBaseAttachments.length > 0 && (
        <div className="shrink-0 border-t border-[#F0F2F5] bg-[#FAFBFC] px-3 py-2.5 space-y-1.5" data-testid="compose-kb-attachments">
          <div className="text-xs font-semibold text-foreground">Knowledge Base attachments</div>
          {knowledgeBaseAttachments.map(attachment => (
            <div key={attachment.documentId} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-muted-foreground">{attachment.name}</span>
              {onRemoveKnowledgeBaseAttachment && (
                <button
                  type="button"
                  onClick={() => onRemoveKnowledgeBaseAttachment(attachment.documentId)}
                  aria-label={`Remove ${attachment.name}`}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-[#F0F2F5] hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Footer — Send & Log as the sole primary action */}
      <div className="shrink-0 border-t border-[#E5E5EA] px-3 py-3 bg-[#FAFBFC] space-y-2">
        <DraftStatusChip
          status={draftState.status} error={draftState.error} savedAt={draftState.savedAt}
          onReload={() => core.requestReload()} onRetry={() => void draftState.saveNow()}
        />
        <button
          onClick={handleSend}
          disabled={!canSend}
          data-testid="compose-btn-send"
          className="w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg px-4 py-2.5 transition-colors shadow-sm"
        >
          {isSending
            ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending…</>
            : <><Send className="w-4 h-4" /> Send &amp; Log</>}
        </button>
      </div>
      </div>
    </>
  );
}
