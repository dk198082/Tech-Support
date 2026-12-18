import { useReducer, useState } from 'react';
import { BookOpen, Building2, CalendarClock, Check, CheckCircle2, Cpu, FilePlus2, FlaskConical, Inbox, Link2, Mail, RotateCcw, Sparkles, Unlink, UserRound } from 'lucide-react';
import { QuickCaseUpdate, assigneeLabel, parseCaseTimestamp, type QuickCaseUpdatePayload } from '@workspace/case-companion-ui';
import { PriorityTag, StatusPill, Wordmark } from '../shared';
import { KbDialog, LinkDialog, ResolveDialog } from './DemoDialogs';
import { SAMPLE_MESSAGE, SAMPLE_PEOPLE, demoReducer, initialDemoState, type DemoAction, type DemoState } from './demo-state';

function fmt(iso: string) {
  const d = parseCaseTimestamp(iso);
  return d ? d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Not set';
}

function DemoCaseCard({ s }: { s: DemoState }) {
  const c = s.caseData;
  return (
    <section className="td-card overflow-hidden" aria-label={`Sample case ${c.id}`} data-testid="card-demo-case">
      <div className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/.6)] px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[12px] font-semibold text-[hsl(var(--primary))]" data-testid="text-demo-case-id">{c.id}</span>
          <span data-testid="status-demo-case"><StatusPill status={c.status} /></span>
          <span className="ml-auto"><PriorityTag priority={c.priority} /></span>
        </div>
        <h3 className="mt-1 text-[13.5px] font-semibold leading-snug">{c.title}</h3>
      </div>
      <dl className="grid grid-cols-[16px_1fr] gap-x-2 gap-y-1.5 px-3 py-2.5 text-[12px]">
        <Building2 className="mt-0.5 h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" aria-hidden />
        <div className="min-w-0"><dt className="sr-only">Customer</dt><dd className="truncate font-medium">{c.account}<span className="font-normal text-[hsl(var(--muted-foreground))]"> · {c.contact}</span></dd></div>
        <Cpu className="mt-0.5 h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" aria-hidden />
        <div className="min-w-0"><dt className="sr-only">Machine</dt><dd className="truncate">{c.machine} <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">SN {c.serial}</span></dd></div>
        <UserRound className="mt-0.5 h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" aria-hidden />
        <div className="min-w-0"><dt className="sr-only">Responsible</dt><dd className="truncate" data-testid="text-demo-responsible"><span className="text-[hsl(var(--muted-foreground))]">Next</span> <span className="font-medium">{assigneeLabel(c.assignedTo, SAMPLE_PEOPLE)}</span></dd></div>
        <CalendarClock className="mt-0.5 h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" aria-hidden />
        <div><dt className="sr-only">Next action due</dt><dd data-testid="text-demo-due">{c.nextActionBy ? fmt(c.nextActionBy) : 'Not set'}</dd></div>
      </dl>
      <p className="mx-3 mb-2.5 border-l-2 border-[hsl(var(--primary)/.35)] pl-2 text-[12px] leading-relaxed text-[hsl(var(--secondary-foreground))]">{c.summary}</p>
      <div className="border-t border-[hsl(var(--border))] px-3 py-2">
        <div className="td-label flex items-center gap-1"><Sparkles className="h-3 w-3" aria-hidden /> Approved next step</div>
        <p className="mt-1 text-[12px] leading-snug">{c.nextStep}</p>
      </div>
    </section>
  );
}

function DraftReview({ s, dispatch }: { s: DemoState; dispatch: (a: DemoAction) => void }) {
  return (
    <section className="td-card p-3" aria-label="Reply draft review">
      <h3 className="flex items-center gap-1.5 text-[13px] font-semibold"><Sparkles className="h-3.5 w-3.5 text-[hsl(var(--primary))]" aria-hidden /> Reply proposal</h3>
      <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">Pre-written sample text, not live AI. Edit before inserting.</p>
      <label htmlFor="demo-proposal" className="sr-only">Editable reply proposal</label>
      <textarea id="demo-proposal" rows={8} className="td-input mt-2 resize-y text-[12px] leading-snug" value={s.proposal}
        onChange={(e) => dispatch({ type: 'editProposal', text: e.target.value })} data-testid="input-demo-proposal" />
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="td-btn td-btn-primary flex-1" disabled={!s.proposal.trim()} onClick={() => dispatch({ type: 'insertProposal' })} data-testid="button-demo-insert">Simulate insert into reply</button>
        <button type="button" className="td-btn td-btn-ghost" onClick={() => dispatch({ type: 'open', modal: 'kb' })} data-testid="button-demo-kb-from-draft"><BookOpen className="h-3.5 w-3.5" /> KB</button>
      </div>
      <p aria-live="polite" className="mt-1.5 min-h-[1em] text-[11px] text-[hsl(147_55%_30%)]" data-testid="status-demo-inserted">
        {s.inserted > 0 && `Inserted into the sample reply (${s.inserted}x). Nothing was sent.`}
      </p>
    </section>
  );
}

function Pane({ s, dispatch }: { s: DemoState; dispatch: (a: DemoAction) => void }) {
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const c = s.caseData;
  const closed = c.status.toLowerCase().includes('closed');

  async function onSave(p: QuickCaseUpdatePayload) {
    const at = new Date().toISOString();
    dispatch({ type: 'quickSave', assignedTo: p.assignedTo, nextActionBy: p.nextActionBy, note: p.note, at });
    setSavedMsg(`Saved locally in this demo at ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Nothing left this page.`);
    return { ...c, assignedTo: p.assignedTo, nextActionBy: p.nextActionBy, modifiedAt: at };
  }

  if (!s.linked) return (
    <section className="td-card td-rise p-3" data-testid="section-demo-unlinked">
      <div className="flex items-center gap-2"><Inbox className="h-4 w-4 text-[hsl(var(--muted-foreground))]" aria-hidden /><h3 className="text-[13.5px] font-semibold">Not on a case yet</h3></div>
      <p className="mt-1 text-[12px] text-[hsl(var(--muted-foreground))]">Nothing is linked automatically. Choose what this email belongs to.</p>
      <div className="mt-3 grid gap-2">
        <button type="button" className="td-btn td-btn-primary justify-start py-2" disabled title="Create flow is not part of this preview" data-testid="button-demo-create">
          <FilePlus2 className="h-4 w-4" /> <span className="text-left">Create case from this email<span className="block text-[10.5px] font-normal opacity-85">Preview only, not interactive</span></span>
        </button>
        <button type="button" className="td-btn td-btn-ghost justify-start py-2" onClick={() => dispatch({ type: 'open', modal: 'link' })} data-testid="button-demo-open-link">
          <Link2 className="h-4 w-4" /> Link to existing case
        </button>
      </div>
    </section>
  );

  return (
    <div className="space-y-2.5">
      {s.resolved && (
        <div role="status" className="td-rise rounded-[5px] border border-[hsl(147_45%_70%)] bg-[hsl(147_50%_95%)] p-2.5 text-[12px] text-[hsl(147_55%_22%)]" data-testid="status-demo-resolved">
          <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 className="h-3.5 w-3.5" /> {s.resolved.summary}</p>
          <p className="mt-1 text-[11px]">KB save: {s.resolved.saveKb ? 'would be saved' : 'skipped'} · Resolution notice: {s.resolved.sendNotice ? 'would be sent after review' : 'skipped'}. Simulated: no mail sent, no KB written.</p>
        </div>
      )}
      <DemoCaseCard s={s} />
      <nav className="grid grid-cols-3 gap-1.5" aria-label="Case tools (demo)">
        <button type="button" className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11px]" onClick={() => dispatch({ type: 'open', modal: 'kb' })} data-testid="button-demo-open-kb"><BookOpen className="h-4 w-4 text-[hsl(var(--primary))]" />Knowledge</button>
        <button type="button" className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11px]" disabled={closed || !!s.resolved} onClick={() => dispatch({ type: 'open', modal: 'resolve' })} data-testid="button-demo-open-resolve"><CheckCircle2 className="h-4 w-4 text-[hsl(147_55%_34%)]" />Resolve</button>
        <button type="button" className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11px]" onClick={() => dispatch({ type: 'unlink' })} data-testid="button-demo-unlink"><Unlink className="h-4 w-4 text-[hsl(var(--sidebar))]" />Unlinked view</button>
      </nav>
      <section className="td-card p-3" aria-label="Quick update (demo)">
        <h3 className="mb-2 text-[13px] font-semibold">Quick update</h3>
        <p className="mb-2 text-[10.5px] text-[hsl(var(--muted-foreground))]">Changes stay on this page. No real case is updated.</p>
        <QuickCaseUpdate key={`${s.epoch}-${c.id}`} caseData={c} customerName={c.contact} people={SAMPLE_PEOPLE} onSave={onSave} readOnly={closed} saveSuccessLabel="Saved locally in demo" onDirtyChange={(d) => { if (d) setSavedMsg(null); }} />
        {savedMsg && <p role="status" className="mt-1.5 flex items-start gap-1 text-[11px] text-[hsl(147_55%_30%)]" data-testid="status-demo-saved"><Check className="mt-0.5 h-3 w-3 shrink-0" />{savedMsg}</p>}
        {s.notes.length > 0 && (
          <ul className="mt-2 space-y-1 border-t border-[hsl(var(--border))] pt-2" aria-label="Local notes">
            {s.notes.map((n, i) => <li key={i} className="text-[11.5px]" data-testid={`text-demo-note-${i}`}><span className="font-mono text-[10px] text-[hsl(var(--muted-foreground))]">{new Date(n.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> {n.text}</li>)}
          </ul>
        )}
      </section>
      <DraftReview s={s} dispatch={dispatch} />
    </div>
  );
}

/** Fully local interactive preview. Imports no API hooks, host modules or fetchers. */
export function DemoPanel() {
  const [s, dispatch] = useReducer(demoReducer, undefined, () => initialDemoState());
  return (
    <section aria-label="Interactive demo with sample data" className="td-card overflow-hidden" data-testid="section-demo">
      <div className="flex flex-wrap items-center gap-2 border-b border-[hsl(33_90%_70%)] bg-[hsl(40_100%_94%)] px-3 py-2 text-[12px] text-[hsl(28_80%_22%)]">
        <FlaskConical className="h-4 w-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1"><strong className="font-semibold">Demo · sample data only.</strong> Fictional case and people. Nothing here reads your mailbox, saves to TechDesk or sends email.</p>
        <button type="button" className="td-btn td-btn-ghost py-1 text-[11.5px]" onClick={() => dispatch({ type: 'reset' })} data-testid="button-demo-reset"><RotateCcw className="h-3.5 w-3.5" /> Reset demo</button>
      </div>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* Illustrative mail context */}
        <div className="order-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] lg:order-1 lg:border-b-0 lg:border-r" aria-label="Illustrative email (sample)">
          <div className="flex items-center gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/.6)] px-4 py-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[hsl(var(--muted-foreground))]"><Mail className="h-3.5 w-3.5" /> Illustrative mail view · not Outlook</div>
          <div className="px-4 py-3">
            <h3 className="text-[15px] font-semibold leading-snug" data-testid="text-demo-subject">{SAMPLE_MESSAGE.subject}</h3>
            <p className="mt-1 text-[11.5px] text-[hsl(var(--muted-foreground))]">{SAMPLE_MESSAGE.from} · to {SAMPLE_MESSAGE.to} · {SAMPLE_MESSAGE.sent}</p>
            <p className="mt-3 whitespace-pre-line text-[13px] leading-relaxed text-[hsl(var(--secondary-foreground))]">{SAMPLE_MESSAGE.body}</p>
          </div>
          <div className="mx-4 mb-4 rounded-[5px] border border-dashed border-[hsl(var(--input))]">
            <p className="border-b border-dashed border-[hsl(var(--input))] px-3 py-1.5 text-[11px] font-semibold text-[hsl(var(--muted-foreground))]">Sample reply body (local mock, cannot send)</p>
            <div className="min-h-[90px] whitespace-pre-wrap px-3 py-2 text-[12.5px] leading-relaxed" data-testid="text-demo-compose" aria-live="polite">
              {s.composeBody || <span className="text-[hsl(var(--muted-foreground))]">Empty. Use “Simulate insert into reply” in the panel.</span>}
            </div>
          </div>
        </div>
        {/* Panel */}
        <div className="relative order-1 min-h-[560px] bg-background lg:order-2">
          <header className="flex items-center gap-2 border-b border-[hsl(var(--sidebar-border))] bg-[hsl(var(--sidebar))] px-3 py-2 text-[hsl(var(--sidebar-foreground))]">
            <Wordmark />
            <span className="rounded-full bg-white/10 px-2 py-[1px] text-[10px] font-semibold uppercase tracking-wider">Shared</span>
            <span className="ml-auto rounded-full bg-[hsl(40_100%_70%)] px-2 py-[1px] text-[10px] font-bold uppercase tracking-wider text-[hsl(28_80%_18%)]" data-testid="badge-demo">Demo</span>
          </header>
          <main className="p-2.5"><Pane key={s.epoch} s={s} dispatch={dispatch} /></main>
          {s.modal === 'kb' && <KbDialog dispatch={dispatch} />}
          {s.modal === 'resolve' && <ResolveDialog dispatch={dispatch} />}
          {s.modal === 'link' && <LinkDialog dispatch={dispatch} />}
        </div>
      </div>
    </section>
  );
}
