import { useId } from "react";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";
import { Mail } from "lucide-react";
import type { EmailComposeAction, EmailMessage } from "../lib/types";
import { emailHistoryThrough } from "../lib/email-content";
import { CaseEmailMessage } from "./CaseEmailMessage";
import { SummaryCard } from "./SummaryCard";

interface Props {
  collapsible?: boolean;
  caseId: string;
  messages: EmailMessage[];
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  onComposeAction?: (action: EmailComposeAction, message: EmailMessage, thread: EmailMessage[]) => void;
}

/** Full-width Overview context; actions reuse the existing right-pane draft/send workflow. */
export function OverviewEmailChain({ caseId, messages, loading, error, onRetry, onComposeAction, collapsible }: Props) {
  const headingId = useId();
  // Case email lists are chronological, including both sent and received messages.
  const latest = messages[messages.length - 1];
  return (
    <SummaryCard
      collapsible={collapsible}
      aria-labelledby={headingId}
      className="w-full min-w-0 rounded-lg border border-[#cbdafa] bg-white p-4 shadow-[0_1px_2px_rgba(19,45,92,.03)]"
      data-testid="overview-email-chain"
      heading={
      <h3 id={headingId} className="mb-3 flex items-center gap-2 text-sm font-semibold text-primary">
        <Mail className="h-4 w-4" aria-hidden="true" /> Email chain
      </h3>}>
      {error && (
        <p role="alert" className="mb-3 text-xs text-destructive">
          {latest ? "Could not refresh the email chain. Showing previously loaded emails." : "Could not load the email chain."}
          {onRetry && <button type="button" className="ml-2 underline" onClick={onRetry}>Retry</button>}
        </p>
      )}
      {latest ? (
        <>
          <p className="mb-2 text-xs text-muted-foreground">Latest email and previous replies or forwards</p>
          <CaseEmailMessage
            key={`${caseId}-${latest.id}`}
            caseId={caseId}
            message={latest}
            initiallyExpanded
            earlierMessages={emailHistoryThrough(messages, latest.id).slice(0, -1)}
            actions={LEGACY_COMMUNICATION_UI ? ["reply", "forward"] : []}
            actionsEnabled={Boolean(onComposeAction)}
            idPrefix="overview-email"
            onComposeAction={(action, message) => onComposeAction?.(
              action,
              message,
              emailHistoryThrough(messages, message.id).map(item => item.id === message.id ? message : item),
            )}
          />
        </>
      ) : loading ? <p role="status" className="text-sm text-muted-foreground">Loading email chain…</p>
        : !error ? <p className="text-sm text-muted-foreground">No emails are associated with this case yet.</p> : null}
    </SummaryCard>
  );
}
