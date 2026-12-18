import { useState } from 'react';
import { BookOpen, CheckCircle2, Link2 } from 'lucide-react';
import { DemoDialog } from './DemoDialog';
import { LINK_CANDIDATES, searchKb, type DemoAction, type Outcome } from './demo-state';

type D = (a: DemoAction) => void;

export function KbDialog({ dispatch }: { dispatch: D }) {
  const [q, setQ] = useState('extensometer');
  const hits = searchKb(q);
  return (
    <DemoDialog title="Knowledge Base" onClose={() => dispatch({ type: 'close' })} testId="dialog-demo-kb">
      <label className="td-label" htmlFor="demo-kb-q">Search sample articles</label>
      <input id="demo-kb-q" className="td-input mt-1" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-demo-kb-search" />
      <ul className="mt-3 space-y-2" aria-label="Results">
        {hits.length === 0 && <li className="py-4 text-center text-[12px] text-[hsl(var(--muted-foreground))]">No sample articles match.</li>}
        {hits.map((a) => (
          <li key={a.id} className="rounded-[5px] border border-[hsl(var(--border))] p-2.5">
            <p className="font-mono text-[10.5px] text-[hsl(var(--primary))]">{a.id}</p>
            <p className="text-[12.5px] font-semibold">{a.title}</p>
            <p className="mt-1 text-[11.5px] leading-snug text-[hsl(var(--secondary-foreground))]">{a.solution}</p>
            <button type="button" className="td-btn td-btn-ghost mt-2 py-1 text-[11.5px]" onClick={() => dispatch({ type: 'useKb', article: a })} data-testid={`button-demo-use-kb-${a.id}`}>
              <BookOpen className="h-3.5 w-3.5" /> Use solution in draft
            </button>
          </li>
        ))}
      </ul>
    </DemoDialog>
  );
}

export function ResolveDialog({ dispatch }: { dispatch: D }) {
  const [outcome, setOutcome] = useState<Outcome>('confirmed');
  const [saveKb, setSaveKb] = useState(true);
  const [sendNotice, setSendNotice] = useState(true);
  const opt = (v: Outcome, label: string, hint: string) => (
    <label className={`flex cursor-pointer gap-2 rounded-[5px] border p-2 ${outcome === v ? 'border-[hsl(var(--primary))] bg-[hsl(var(--accent))]' : 'border-[hsl(var(--border))]'}`}>
      <input type="radio" name="demo-outcome" checked={outcome === v} onChange={() => setOutcome(v)} data-testid={`radio-demo-outcome-${v}`} />
      <span><span className="block text-[12.5px] font-semibold">{label}</span><span className="block text-[11px] text-[hsl(var(--muted-foreground))]">{hint}</span></span>
    </label>
  );
  return (
    <DemoDialog title="Resolve case" onClose={() => dispatch({ type: 'close' })} testId="dialog-demo-resolve">
      <fieldset className="space-y-1.5"><legend className="td-label mb-1">Outcome</legend>
        {opt('confirmed', 'Customer confirmed', 'The fix worked for the customer.')}
        {opt('no-response', 'No response', 'Pending Resolution; closes after seven inactive days in the live workflow.')}
      </fieldset>
      <div className="mt-3 space-y-1.5 text-[12.5px]">
        <label className="flex items-center gap-2"><input type="checkbox" checked={saveKb} onChange={(e) => setSaveKb(e.target.checked)} data-testid="checkbox-demo-save-kb" /> Save solution to Knowledge Base (simulated)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={sendNotice} onChange={(e) => setSendNotice(e.target.checked)} data-testid="checkbox-demo-send-notice" /> Send resolution notice (simulated)</label>
      </div>
      <p className="mt-3 rounded-[5px] bg-[hsl(var(--muted))] p-2 text-[11px] leading-snug text-[hsl(var(--muted-foreground))]">Demo only: no email is sent and no Knowledge Base article is written. Only this page's sample case changes.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" className="td-btn td-btn-primary flex-1" onClick={() => dispatch({ type: 'resolve', outcome, saveKb, sendNotice })} data-testid="button-demo-confirm-resolve"><CheckCircle2 className="h-3.5 w-3.5" /> Resolve sample case</button>
        <button type="button" className="td-btn td-btn-ghost" onClick={() => dispatch({ type: 'close' })} data-testid="button-demo-cancel-resolve">Cancel</button>
      </div>
    </DemoDialog>
  );
}

export function LinkDialog({ dispatch }: { dispatch: D }) {
  return (
    <DemoDialog title="Link to existing case" onClose={() => dispatch({ type: 'close' })} testId="dialog-demo-link">
      <p className="text-[12px] text-[hsl(var(--muted-foreground))]">Sample open cases. Linking here only changes this preview.</p>
      <ul className="mt-2 space-y-1.5">
        {LINK_CANDIDATES.map((c) => (
          <li key={c.id}>
            <button type="button" className="td-btn td-btn-ghost w-full justify-start py-2 text-left" onClick={() => dispatch({ type: 'link', id: c.id, title: c.title })} data-testid={`button-demo-link-${c.id}`}>
              <Link2 className="h-3.5 w-3.5 shrink-0" /><span className="font-mono text-[11px] text-[hsl(var(--primary))]">{c.id}</span><span className="truncate font-normal">{c.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </DemoDialog>
  );
}
