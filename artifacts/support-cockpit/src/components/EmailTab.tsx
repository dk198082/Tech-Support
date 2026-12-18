import { forwardRef } from "react";
import { Case, EmailComposeAction, EmailMessage, LogEntry } from "../lib/types";
import { CrmData } from "../lib/crm";
import { EmailThread } from "./EmailThread";
import type { AssignmentRecipient } from "./RecipientAssignmentDialog";

interface Props {
  caseData: Case;
  crm: CrmData;
  messages: EmailMessage[];
  onSendAndLog: (msg: EmailMessage, logEntry: LogEntry) => void;
  onMarkRead: () => void;
  openTrigger?: number;
  /** Called when the agent clicks "Attach new email to case". */
  onOpenInboxBrowser?: () => void;
  /** Increment when the Emails tab is selected to reset the thread view. */
  resetViewTrigger?: number;
  /** When set, the thread scrolls to and briefly highlights this message ID. */
  highlightEmailId?: string;
  /** Opens the shared right-side Email pane with a message-specific draft. */
  onComposeAction?: (action: EmailComposeAction, message: EmailMessage, thread: EmailMessage[]) => void;
  onAfterSend?: (recipient: AssignmentRecipient) => void;
}

export const EmailTab = forwardRef<HTMLTextAreaElement, Props>(
  ({ highlightEmailId, ...rest }, ref) => (
    <div className="h-[calc(100vh-56px-52px-41px-41px)] flex flex-col">
      <EmailThread ref={ref} highlightEmailId={highlightEmailId} {...rest} />
    </div>
  )
);

EmailTab.displayName = "EmailTab";
