import { useMemo, useState } from 'react';
import { ArrowLeft, Link2, Loader2, Search } from 'lucide-react';
import type { Case } from '@workspace/api-client-react';
import { errorText, useCases } from '@/hooks/use-companion';
import { ErrorState, Skel, StatusPill } from './shared';

/** Explicit "link this email to an existing case" chooser. Nothing is linked until confirm. */
export function LinkCasePicker({
  suggestedQuery,
  onCancel,
  onConfirm,
  linking,
  error,
}: {
  suggestedQuery: string;
  onCancel: () => void;
  onConfirm: (c: Case) => void;
  linking: boolean;
  error?: string | null;
}) {
  const cases = useCases();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Case | null>(null);

  const results = useMemo(() => {
    const all = (cases.data ?? []).filter((c) => !c.status.toLowerCase().includes('closed'));
    const t = q.trim().toLowerCase();
    if (!t) return all.slice(0, 40);
    return all.filter((c) => `${c.id} ${c.title} ${c.accountId} ${c.category}`.toLowerCase().includes(t)).slice(0, 40);
  }, [cases.data, q]);

  return (
    <section className="td-card td-rise" aria-label="Link to existing case">
      <div className="flex items-center gap-2 border-b border-[hsl(var(--border))] px-2 py-1.5">
        <button className="td-btn td-btn-ghost px-1.5 py-1" onClick={onCancel} aria-label="Back" data-testid="button-link-cancel"><ArrowLeft className="h-3.5 w-3.5" /></button>
        <h2 className="text-[13px] font-semibold">Link to existing case</h2>
      </div>
      <div className="p-2">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" aria-hidden />
          <input
            autoFocus className="td-input pl-7" placeholder={suggestedQuery ? `Case #, title… e.g. ${suggestedQuery.slice(0, 24)}` : 'Case #, title, account…'}
            value={q} onChange={(e) => { setQ(e.target.value); setPicked(null); }} aria-label="Search open cases" data-testid="input-link-search"
          />
        </div>
      </div>
      <div className="max-h-[300px] overflow-y-auto border-t border-[hsl(var(--border))]" role="listbox" aria-label="Open cases">
        {cases.isLoading && <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skel key={i} className="h-9 w-full" />)}</div>}
        {cases.isError && <ErrorState title="Couldn't load cases" message={errorText(cases.error)} onRetry={() => cases.refetch()} />}
        {cases.data && results.length === 0 && <p className="p-4 text-center text-[12px] text-[hsl(var(--muted-foreground))]">No open case matches “{q}”.</p>}
        {results.map((c) => (
          <button
            key={c.id} role="option" aria-selected={picked?.id === c.id} onClick={() => setPicked(c)} data-testid={`option-case-${c.id}`}
            className={`block w-full border-b border-[hsl(var(--border)/.6)] px-3 py-1.5 text-left transition-colors ${picked?.id === c.id ? 'bg-[hsl(var(--accent))]' : 'hover:bg-[hsl(var(--muted))]'}`}
          >
            <span className="flex items-center gap-2"><span className="font-mono text-[11px] font-semibold text-[hsl(var(--primary))]">{c.id}</span><StatusPill status={c.status} /></span>
            <span className="block truncate text-[12px]">{c.title}</span>
          </button>
        ))}
      </div>
      <div className="border-t border-[hsl(var(--border))] p-2 space-y-2">
        {error && <p role="alert" className="text-[12px] text-[hsl(var(--destructive))]" data-testid="status-link-error">{error}</p>}
        <button className="td-btn td-btn-primary w-full" disabled={!picked || linking} onClick={() => picked && onConfirm(picked)} data-testid="button-link-confirm">
          {linking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
          {picked ? `Link this email to ${picked.id}` : 'Choose a case'}
        </button>
        <p className="text-[10.5px] leading-snug text-[hsl(var(--muted-foreground))]">The email becomes admitted case evidence only after you confirm.</p>
      </div>
    </section>
  );
}
