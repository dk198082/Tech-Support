import { Mail, Send } from "lucide-react";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";
import type { EmailMessage, EmailComposeAction } from "../lib/types";
import { CaseEmailMessage } from "./CaseEmailMessage";
import { emailHistoryThrough } from "../lib/email-content";

interface Props {
  caseId: string;
  messages: EmailMessage[];
  onOpenThread: () => void;
  onCompose: () => void;
  onComposeAction?: (action: EmailComposeAction, message: EmailMessage, thread: EmailMessage[]) => void;
  composing?: boolean;
}

function senderInitials(name: string, email: string): string {
  const label = name.trim() || email.trim();
  const initials = label.split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("");
  return initials.toUpperCase() || "?";
}

/** Live case correspondence with the existing full-thread and compose actions. */
export function CaseEmailRail({ caseId, messages, onOpenThread, onCompose, onComposeAction, composing }: Props) {
  const thread = [...messages].reverse();
  const firstInbound = messages.find(message => message.direction === "inbound");

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#F8FAFC]">
      <div className="shrink-0 border-b border-[#DFE6F0] bg-white px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#D8E4FB] text-[10px] font-bold text-[#245BC1]" aria-hidden="true">
            {senderInitials(firstInbound?.from ?? "", firstInbound?.fromEmail ?? "")}
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-[#24375A]">{firstInbound?.from ?? "Case correspondence"}</p>
            {firstInbound?.fromEmail && (
              <p className="mt-0.5 truncate text-[10px] text-[#8490A3]">{firstInbound.fromEmail}</p>
            )}
          </div>
          <span className="shrink-0 rounded-full border border-[#CDE8D7] bg-[#EFFAF3] px-2 py-1 text-[10px] font-semibold text-[#197443]">
            {messages.length} {messages.length === 1 ? "message" : "messages"}
          </span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3" aria-label="Email conversation" data-testid="case-email-conversation">
        {thread.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
            <Mail className="h-7 w-7 opacity-40" />
            No emails on this case yet.
          </div>
        ) : (
          thread.map((message, index) => (
            <CaseEmailMessage
              key={`${caseId}-${message.id}`}
              caseId={caseId}
              actions={LEGACY_COMMUNICATION_UI ? ["reply", "replyAll", "forward"] : []}
              message={message}
              initiallyExpanded={index === 0}
              earlierMessages={emailHistoryThrough(messages, message.id).slice(0, -1)}
              onComposeAction={(action, selected) => {
                if (onComposeAction) {
                  onComposeAction(action, selected, emailHistoryThrough(messages, selected.id).map(item => item.id === selected.id ? selected : item));
                } else {
                  onCompose();
                }
              }}
            />
          ))
        )}
      </div>

      {LEGACY_COMMUNICATION_UI && !composing && <div className="shrink-0 border-t border-[#D6E2F2] bg-white p-3">
        <button
          type="button"
          onClick={onCompose}
          className="flex w-full items-center justify-between gap-3 rounded-lg border border-[#D8E1EF] bg-white px-3 py-2.5 text-left text-[11px] text-[#8B96A8] transition-colors hover:border-[#AFC6EB] hover:bg-[#F8FAFD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label="Reply to this conversation"
          data-testid="button-case-rail-compose"
        >
          <span>Write a reply…</span>
          <span className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#3478F6] px-2.5 py-1.5 font-bold text-white">
            <Send className="h-3 w-3" /> Reply
          </span>
        </button>
        <button type="button" onClick={onOpenThread} className="mt-2 w-full text-center text-[10px] font-semibold text-[#245BC1] hover:underline" data-testid="button-case-rail-full-thread">
          Open full thread
        </button>
      </div>}
    </div>
  );
}