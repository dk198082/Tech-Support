import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Reply, ReplyAll, Forward, Paperclip } from "lucide-react";
import type { EmailMessage, EmailComposeAction } from "../lib/types";
import { caseEmailBodyQueryKey, fetchCaseEmailBody } from "../lib/mailbox-api";
import { formatEmailContent, isEmailHtml } from "../lib/email-content";
import { EmailHtmlContent } from "./EmailHtmlContent";
import { EmailAttachmentSection } from "./EmailAttachmentSection";
import { CaseEmailHistory } from "./CaseEmailHistory";

interface Props {
  caseId: string;
  message: EmailMessage;
  initiallyExpanded: boolean;
  earlierMessages: EmailMessage[];
  actions?: EmailComposeAction[];
  actionsEnabled?: boolean;
  idPrefix?: string;
  onComposeAction: (action: EmailComposeAction, message: EmailMessage) => void;
}

/** Independently expandable, case-authorized message using the same body cache as the center tab. */
export function CaseEmailMessage({ caseId, message, initiallyExpanded, earlierMessages, onComposeAction, actions = ["reply", "replyAll", "forward"], actionsEnabled = true, idPrefix = "right-email" }: Props) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const bodyQuery = useQuery({
    queryKey: caseEmailBodyQueryKey(caseId, message.id),
    queryFn: () => fetchCaseEmailBody(caseId, message.id),
    enabled: expanded,
    initialData: isEmailHtml(message.body ?? "") ? { body: message.body } : undefined,
    staleTime: 60 * 60_000,
  });
  const body = bodyQuery.data?.body ?? message.body ?? "";
  const failed = bodyQuery.isError && !bodyQuery.data;
  const loading = bodyQuery.isLoading;
  const instanceId = useId();
  const bodyId = `${idPrefix}-body-${instanceId}`;

  return (
    <article className="mb-5 overflow-hidden rounded-lg border border-[#BCCBDD] bg-white shadow-sm" data-testid={`${idPrefix}-message-${message.id}`}>
      <button
        type="button"
        className="flex w-full items-start gap-2 bg-[#EEF3FA] p-3 text-left hover:bg-[#E4ECF7]"
        aria-expanded={expanded}
        aria-controls={bodyId}
        data-testid={`${idPrefix}-toggle-${message.id}`}
        onClick={() => setExpanded(value => !value)}
      >
        {expanded ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />}
        <span className="min-w-0 flex-1">
          <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#526680]">
            {message.direction === "inbound" ? "Received email" : "Sent email"}
          </span>
          <span className="flex flex-wrap items-center justify-between gap-1 text-xs text-[#24364D]">
            <strong>{message.from || message.fromEmail}</strong>
            <time className="text-[11px] text-[#526680]">{message.timestamp}</time>
          </span>
          <span className="block truncate text-[11px] font-medium">{message.subject || "(No subject)"}</span>
          {!expanded && <span className="block truncate text-[11px] text-muted-foreground">{formatEmailContent(message.body)}</span>}
        </span>
        {(message.hasAttachment || message.attachments?.length) ? <Paperclip className="h-3.5 w-3.5 shrink-0" aria-label="Has attachment" /> : null}
      </button>
      {expanded && (
        <div id={bodyId} className="border-t border-[#E5E7EB] p-3">
          <div className="mb-2 break-words text-[10px] text-muted-foreground">
            <p>From: {message.fromEmail || message.from}</p>
            {message.toRecipients?.length ? <p>To: {message.toRecipients.map(recipient => recipient.address).join(", ")}</p> : null}
            {message.ccRecipients?.length ? <p>Cc: {message.ccRecipients.map(recipient => recipient.address).join(", ")}</p> : null}
          </div>
          <div className="mb-3 flex flex-wrap gap-2">
            {([
              ["reply", "Reply", Reply],
              ["replyAll", "Reply All", ReplyAll],
              ["forward", "Forward", Forward],
            ] as const).filter(([action]) => actions.includes(action)).map(([action, label, Icon]) => (
              <button
                key={action}
                type="button"
                disabled={loading || failed || !actionsEnabled}
                data-testid={`${idPrefix}-${action}-${message.id}`}
                onClick={() => onComposeAction(action, { ...message, body })}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold hover:bg-[#F5F7FA] disabled:opacity-50"
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
          <EmailAttachmentSection
            attachments={message.attachments}
            emptyMessage={message.hasAttachment ? "Attachment files are no longer available to open." : "No file attachments."}
            getViewUrl={attachment => `/api/email/${encodeURIComponent(caseId)}/messages/${encodeURIComponent(attachment.emailId ?? message.id)}/attachments/${encodeURIComponent(attachment.id)}/view`}
            testId={`${idPrefix}-attachments-${message.id}`}
          />
          {loading ? <p className="py-3 text-xs text-muted-foreground" role="status">Loading message content…</p>
            : failed ? <div role="alert" className="py-3 text-xs text-destructive">
              Could not load this email. <button type="button" className="underline" onClick={() => void bodyQuery.refetch()}>Retry</button>
            </div>
            : <div className="mt-3 break-words text-xs leading-relaxed">
              {body ? <EmailHtmlContent html={body} testId={`${idPrefix}-content-${message.id}`} /> : <p>No message content available.</p>}
              <CaseEmailHistory caseId={caseId} messages={earlierMessages} currentBody={body} testId={`${idPrefix}-history-${message.id}`} />
            </div>}
        </div>
      )}
    </article>
  );
}
