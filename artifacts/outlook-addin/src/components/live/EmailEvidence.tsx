import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, Loader2, Mail, Paperclip, RefreshCw } from 'lucide-react';
import type { EmailMessage } from '@workspace/api-client-react';
import { api } from '@/lib/companion-api';
import { errorText, useCaseEmails } from '@/hooks/use-companion';
import { sanitizeEmailHtml } from '@/lib/safe-email';
import { ErrorState, Skel } from '../shared';

const FRAME_CSS = 'body{margin:0;padding:10px 12px;font:13px/1.5 Calibri,"Segoe UI",sans-serif;color:#1f2a37;background:#fbfaf7;word-break:break-word}a{color:#1f5f8b}blockquote,.email-quoted-message{border-left:2px solid #cbd5e1;margin:6px 0;padding-left:10px;color:#556}table{max-width:100%}pre{white-space:pre-wrap}';

/** Sanitized with the shared email allowlist, then isolated in a script-less sandboxed frame. */
export function SafeEmailBody({ body, testId }: { body: string; testId?: string }) {
  const doc = useMemo(() => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${sanitizeEmailHtml(body)}</body></html>`, [body]);
  return (
    <iframe title="Email body (read-only)" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} data-testid={testId}
      className="h-[260px] w-full resize-y rounded-[5px] border border-[hsl(var(--border))] bg-[hsl(var(--card))]" />
  );
}

function EmailRow({ caseId, m }: { caseId: string; m: EmailMessage }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ phase: 'idle' | 'loading' | 'error' | 'ok'; body?: string; err?: string }>({ phase: 'idle' });
  async function load() {
    setState({ phase: 'loading' });
    try {
      const r = await api<{ body: string }>(`/email/${encodeURIComponent(caseId)}/messages/${encodeURIComponent(m.id)}/body`);
      setState({ phase: 'ok', body: r.body });
    } catch (e) { setState({ phase: 'error', err: errorText(e, 'The full message could not be read.') }); }
  }
  function toggle() { const n = !open; setOpen(n); if (n && state.phase === 'idle') void load(); }
  const inbound = m.direction === 'inbound';
  return (
    <li className="border-b border-[hsl(var(--border)/.6)] last:border-b-0">
      <button className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-[hsl(var(--muted))]" onClick={toggle} aria-expanded={open} data-testid={`button-email-${m.id}`}>
        {inbound ? <ArrowDownLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[hsl(var(--primary))]" aria-label="Inbound" /> : <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[hsl(var(--sidebar))]" aria-label="Outbound" />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[12.5px] font-semibold"><span className="truncate">{m.subject || '(no subject)'}</span>{m.hasAttachment && <Paperclip className="h-3 w-3 shrink-0" aria-label="Has attachments" />}</span>
          <span className="block truncate text-[11px] text-[hsl(var(--muted-foreground))]">{m.from} · {Number.isFinite(Date.parse(m.timestamp)) ? new Date(m.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : m.timestamp || 'Time unavailable'}</span>
        </span>
        <ChevronDown className={`mt-0.5 h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="px-3 pb-3 td-rise">
          {state.phase === 'loading' && <p className="flex items-center gap-1.5 py-3 text-[12px] text-[hsl(var(--muted-foreground))]"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading message…</p>}
          {state.phase === 'error' && <div role="alert" className="text-[12px] text-[hsl(var(--destructive))]" data-testid={`status-email-body-error-${m.id}`}>{state.err} <button className="td-btn td-btn-ghost ml-1 py-0.5 text-[11px]" onClick={load}>Retry</button>{m.body && <div className="mt-2"><SafeEmailBody body={m.body} /></div>}</div>}
          {state.phase === 'ok' && <SafeEmailBody body={state.body || m.body} testId={`frame-email-${m.id}`} />}
          {m.attachments && m.attachments.length > 0 && <p className="mt-1.5 truncate text-[11px] text-[hsl(var(--muted-foreground))]">Attachments: {m.attachments.map((a) => a.name).join(', ')}</p>}
        </div>
      )}
    </li>
  );
}

export function EmailEvidence({ caseId }: { caseId: string }) {
  const q = useCaseEmails(caseId);
  // The API already orders oldest-to-newest using its legacy-aware timestamp parser.
  const list = useMemo(() => [...(q.data ?? [])].reverse(), [q.data]);
  return (
    <section className="td-card overflow-hidden" aria-label="Case correspondence" data-testid="section-email-evidence">
      <div className="flex items-center gap-2 border-b border-[hsl(var(--border))] px-3 py-2">
        <Mail className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" aria-hidden />
        <h2 className="text-[13px] font-semibold">Email Correspondence</h2>
        <span className="td-chip">read-only</span>
        {q.isFetching && !q.isLoading && <RefreshCw className="ml-auto h-3 w-3 animate-spin text-[hsl(var(--muted-foreground))]" aria-label="Refreshing" />}
      </div>
      {q.isLoading ? <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skel key={i} className="h-9 w-full" />)}</div>
        : q.isError ? <ErrorState title="Couldn't load correspondence" message={errorText(q.error)} onRetry={() => q.refetch()} />
          : list.length === 0 ? <p className="px-3 py-5 text-center text-[12px] text-[hsl(var(--muted-foreground))]" data-testid="status-no-emails">No email has been admitted to this case yet. Linking a message happens in Outlook.</p>
            : <ul className="max-h-[520px] overflow-y-auto">{list.map((m) => <EmailRow key={m.id} caseId={caseId} m={m} />)}</ul>}
    </section>
  );
}
