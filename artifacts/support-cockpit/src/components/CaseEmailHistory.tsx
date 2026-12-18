import { useQuery } from "@tanstack/react-query";
import type { EmailMessage } from "../lib/types";
import { caseEmailBodyQueryKey, fetchCaseEmailBody } from "../lib/mailbox-api";
import { emailBodyAlreadyQuoted, isEmailHtml } from "../lib/email-content";
import { EmailHtmlContent } from "./EmailHtmlContent";

function HistoryMessage({ caseId, message, currentBody }: { caseId: string; message: EmailMessage; currentBody: string }) {
  const query = useQuery({
    queryKey: caseEmailBodyQueryKey(caseId, message.id),
    queryFn: () => fetchCaseEmailBody(caseId, message.id),
    initialData: isEmailHtml(message.body ?? "") ? { body: message.body } : undefined,
    staleTime: 60 * 60_000,
  });
  const body = query.data?.body ?? message.body;
  if (!query.isLoading && !query.isError && emailBodyAlreadyQuoted(currentBody, body)) return null;
  return (
    <article className="overflow-hidden rounded-lg border border-[#BCCBDD] bg-white text-xs">
      <header className="border-b border-[#CBD5E1] bg-[#EEF3FA] px-3 py-2.5 break-words">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wide text-[#526680]">Earlier email</span>
          <time className="text-[11px] text-[#526680]">{message.timestamp}</time>
        </div>
        <p className="font-semibold text-[#24364D]">{message.from} {message.fromEmail ? `<${message.fromEmail}>` : ""}</p>
        <p className="mt-1 text-[11px] text-[#526680]">Subject: {message.subject || "(No subject)"}</p>
      </header>
      <div className="p-3">
      {query.isLoading ? <p role="status">Loading earlier email…</p>
        : query.isError && !query.data ? <p role="alert">Could not load this earlier email. <button type="button" className="underline" onClick={() => void query.refetch()}>Retry</button></p>
        : <EmailHtmlContent html={body} testId={`email-history-content-${message.id}`} />}
      </div>
    </article>
  );
}

/** Supplement native quoted history with earlier case emails, never future correspondence. */
export function CaseEmailHistory({ caseId, messages, currentBody, testId }: {
  caseId: string; messages: EmailMessage[]; currentBody: string; testId?: string;
}) {
  if (messages.length === 0) return null;
  return (
    <div className="case-email-history mt-6 space-y-4" data-testid={testId} aria-label="Previous replies and forwards">
      {[...messages].reverse().map(message => (
        <HistoryMessage key={`${caseId}-${message.id}`} caseId={caseId} message={message} currentBody={currentBody} />
      ))}
    </div>
  );
}
