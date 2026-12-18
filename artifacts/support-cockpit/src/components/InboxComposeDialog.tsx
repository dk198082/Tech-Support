/**
 * InboxComposeDialog - reply / reply all / forward dialog for the Tech Support
 * and personal inboxes. Recipients and subject remain owned by the inbox panel.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  OutlookRecipientPicker, type RecipientDraftState, type RecipientOption, type RecipientState, type Recipient,
} from "./OutlookRecipientPicker";
import { RichComposer } from "./RichComposer";
import { MicrosoftDraftAttachments } from "./MicrosoftDraftAttachments";
import { DraftPreparationStatus } from "./DraftPreparationStatus";
import { EmailSettingsDialog } from "./EmailSettingsDialog";
import { ComposeGuardDialogs, DraftStatusChip } from "./ComposeGuards";
import { useComposeCore } from "../hooks/use-compose-core";
import type { InboxMode, MailboxMessage } from "../lib/mailbox-api";

export interface InboxSendInput {
  subject: string; body: string; bodyHtml?: string; workspaceDraftId: string; workspaceDraftRevision: number;
}
export interface InboxSendResult { caseHistorySaved?: boolean; workspaceDraftCleanup?: boolean }

interface Props {
  item: MailboxMessage | null;
  action: "reply" | "replyAll" | "forward";
  mode: InboxMode;
  sessionKey: string | undefined;
  senderLabel: string;
  quoteHtml: string;
  subject: string;
  onSubjectChange: (value: string) => void;
  recipients: RecipientState;
  onRecipientsChange: (value: RecipientState) => void;
  recipientSearch: RecipientDraftState;
  onRecipientSearchChange: (value: RecipientDraftState) => void;
  recipientOptions: RecipientOption[];
  directoryLoading: boolean;
  directoryError: boolean;
  crmSearchStatus?: React.ReactNode;
  /** Resolves null when the send failed (the caller has already reported it). */
  onSend: (input: InboxSendInput) => Promise<InboxSendResult | null>;
  onClose: () => void;
  /** Called when a saved draft overwrites recipients/subject. */
  onDraftResumed?: () => void;
}

const normalize = (v: string) => v.trim().toLowerCase();

export function InboxComposeDialog(props: Props) {
  const { item, action, mode, sessionKey, recipients, recipientOptions } = props;
  const [sending, setSending] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const contextKey = item ? `${mode}:${action}:${item.graphMessageId}` : "inbox:none";
  const addresses = (list: Recipient[]) => list.map(r => r.address);
  const core = useComposeCore({
    mode, sessionKey, contextKey, action, ...(item ? { sourceMessageId: item.graphMessageId } : {}),
    active: item !== null, quoteHtml: props.quoteHtml,
    fields: () => ({
      subject: props.subject, to: addresses(recipients.to), cc: addresses(recipients.cc), bcc: addresses(recipients.bcc),
      attachmentRefs: [],
    }),
  });
  const draft = core.draft;
  const resumed = draft.resumed;
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    if (!resumed) return;
    const p = propsRef.current;
    const toRecipient = (address: string): Recipient => {
      const known = p.recipientOptions.find(o => normalize(o.address) === normalize(address));
      return { address, label: known?.label ?? address, kind: known?.kind ?? "external" };
    };
    p.onDraftResumed?.();
    p.onSubjectChange(resumed.subject);
    p.onRecipientsChange({ to: resumed.to.map(toRecipient), cc: resumed.cc.map(toRecipient), bcc: resumed.bcc.map(toRecipient) });
  }, [resumed]);

  useEffect(() => {
    if (item) requestAnimationFrame(() => core.editorRef.current?.focus(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.resetKey]);

  const canSend = useMemo(
    () => core.authored.trim().length > 0 && props.subject.trim().length > 0 && recipients.to.length > 0 && !sending && !draft.resuming,
    [core.authored, props.subject, recipients.to.length, sending, draft.resuming],
  );

  async function doSend() {
    setSending(true);
    try {
      const saved = await core.saveForSend();
      if (!saved) {
        toast.error("Email not sent", { description: "The draft could not be saved, so nothing was sent. Your message is still in the editor." });
        return;
      }
      core.delivery.start(saved);
      const result = await props.onSend({
        subject: props.subject.trim(), ...core.buildBodies(),
        workspaceDraftId: saved.id, workspaceDraftRevision: saved.revision,
      });
      if (!result) return;
      if (result.workspaceDraftCleanup === false) {
        toast.warning("Email sent, but the saved draft could not be cleaned up. Do not resend.");
      }
      draft.markClean();
      props.onClose();
    } finally {
      core.delivery.stop();
      setSending(false);
    }
  }

  const label = action === "reply" ? "Reply" : action === "replyAll" ? "Reply all" : "Forward";
  const close = () => { if (!sending) core.requestClose(props.onClose); };

  return (
    <>
      <ComposeGuardDialogs {...core.guards} />
      <EmailSettingsDialog
        open={settingsOpen} onOpenChange={setSettingsOpen} mode={mode} sessionKey={sessionKey}
        currentContextKey={contextKey} onResumeCurrent={() => core.requestReload()} resumeGuard={core.requestClose}
      />
      <Dialog open={item !== null} onOpenChange={open => { if (!open) close(); }}>
        <DialogContent
          className="flex h-[90vh] max-h-[90vh] w-[calc(100%-2rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0"
          data-testid="triage-compose-dialog"
          onEscapeKeyDown={event => {
            if (document.querySelector('[data-testid^="triage-compose-picker-"]')) event.preventDefault();
          }}
        >
          <DialogHeader className="shrink-0 border-b border-[#E5E5EA] px-6 pb-4 pt-5">
            <DialogTitle className="text-base font-semibold">{label} · {item?.subject}</DialogTitle>
            <p className="pt-1 text-xs text-muted-foreground">Sending from {props.senderLabel}.</p>
          </DialogHeader>
          {core.loading && <p role="status" className="px-6 pt-3 text-xs text-muted-foreground">Loading email settings and saved draft…</p>}
          <div inert={core.loading || sending} aria-busy={core.loading || sending} className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto px-6 py-4">
            <OutlookRecipientPicker
              recipients={recipients} drafts={props.recipientSearch} options={recipientOptions}
              onRecipientsChange={value => { props.onRecipientsChange(value); draft.markDirty(); }}
              onDraftsChange={props.onRecipientSearchChange}
              testIdPrefix="triage-compose"
              isDirectoryLoading={props.directoryLoading} isDirectoryError={props.directoryError}
            />
            {props.crmSearchStatus}
            <p className="text-xs text-muted-foreground">Type any email address or choose a contact.</p>
            <label className="grid grid-cols-[2.5rem_1fr] items-center gap-2 text-sm">
              <span className="text-muted-foreground">Subject:</span>
              <input
                value={props.subject}
                onChange={event => { props.onSubjectChange(event.target.value); draft.markDirty(); }}
                data-testid="triage-compose-subject"
                className="rounded-md border border-[#D7DBE0] px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </label>
            <MicrosoftDraftAttachments files={draft.resumed?.microsoftAttachments} onReload={core.requestReload} />
            <div className="flex h-72 flex-col overflow-hidden rounded-md border border-[#D7DBE0] focus-within:border-primary">
              <RichComposer
                draftImages={draft.resumed ? { draftId: draft.resumed.id, mode: props.mode, files: draft.resumed.microsoftAttachments } : undefined}
                ref={core.editorRef} initialHtml={core.initialHtml} resetKey={core.resetKey} onChange={core.onEditorChange}
                format={core.prefs.format} fontFamily={core.fontFamily} fontSizePt={core.fontSizePt}
                testIdPrefix="triage-compose" className="h-full"
                signatures={core.ws.signatures} signatureId={core.signatureId} onSignatureChange={core.changeSignature}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            </div>
          </div>
          <DraftPreparationStatus delivery={core.delivery} />
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#E5E5EA] bg-[#FAFBFC] px-6 py-4">
            <div inert={sending}><DraftStatusChip
              status={draft.status} error={draft.error} savedAt={draft.savedAt} testId="triage-compose-draft-status"
              onReload={() => core.requestReload()} onRetry={() => void draft.saveNow()}
            /></div>
            <div className="ml-auto flex gap-2">
              <button
                type="button" onClick={close} disabled={sending} data-testid="triage-compose-cancel"
                className="rounded-md border border-[#D7DBE0] px-3 py-2 text-sm font-medium hover:bg-white disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button" onClick={() => core.guardAttachment(!!draft.resumed?.microsoftAttachments?.length, () => void doSend())} disabled={!canSend}
                data-testid="triage-compose-send"
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Send
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
