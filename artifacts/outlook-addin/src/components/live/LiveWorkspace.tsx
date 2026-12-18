import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, Building2, CheckCircle2, Cpu, ExternalLink, FilePlus2, Info, LogOut, RefreshCw, Search, ShieldAlert, UserRound } from 'lucide-react';
import type { Case } from '@workspace/api-client-react';
import { QuickCaseUpdate, type QuickCaseUpdatePayload } from '@workspace/case-companion-ui';
import { errorText, keys, quickUpdate, useCase, useCases, useCustomerContext, type ApiError } from '@/hooks/use-companion';
import { closeBrowserCompanion, openBrowserCompanion } from '@/lib/browser-companion';
import { openFullCase } from '@/lib/office-host';
import { useToast } from '@/hooks/use-toast';
import { CaseSummary } from '../CaseSummary';
import { ErrorState, PaneSkeleton, Skel, StatePanel, StatusPill, Wordmark, initials } from '../shared';
import { BrowserReplyReview } from './BrowserReplyReview';
import { EmailEvidence } from './EmailEvidence';

type User = { id: string; email: string; firstName?: string; lastName?: string };
export const LIST_POLL_MS = 30_000;

function CustomerCard({ caseId, c }: { caseId: string; c: Case }) {
  const crm = useCustomerContext(caseId);
  const row = (icon: React.ReactNode, label: string, ref?: { name: string | null; status: string; serialNumber?: string | null }) => (
    <div className="flex min-w-0 items-start gap-2">
      <span className="mt-0.5 text-[hsl(var(--muted-foreground))]">{icon}</span>
      <div className="min-w-0"><p className="td-label">{label}</p>
        <p className="truncate text-[12.5px] font-medium" data-testid={`text-crm-${label.toLowerCase()}`}>
          {!ref ? '—' : ref.status === 'found' ? `${ref.name ?? 'Unnamed'}${ref.serialNumber ? ` · S/N ${ref.serialNumber}` : ''}` : ref.status === 'missing' ? 'Record missing in CRM' : 'Not linked'}
        </p></div>
    </div>
  );
  if (crm.isLoading) return <Skel className="h-14 w-full" />;
  if (crm.isError || !crm.data || crm.data.caseId !== c.id) return <p role="alert" className="text-[11.5px] text-[hsl(var(--destructive))]" data-testid="status-crm-error">Customer context unavailable: {errorText(crm.error, 'not loaded')} <button className="underline" onClick={() => crm.refetch()}>Retry</button></p>;
  return (
    <section className="td-card grid gap-3 p-3 sm:grid-cols-3" aria-label="Customer context" data-testid="section-customer-context">
      {row(<Building2 className="h-3.5 w-3.5" />, 'Account', crm.data.account)}
      {row(<UserRound className="h-3.5 w-3.5" />, 'Contact', crm.data.contact)}
      {row(<Cpu className="h-3.5 w-3.5" />, 'Asset', crm.data.asset)}
    </section>
  );
}

export function LiveWorkspace({ user, onSignedOut, onDisconnect, onShowSetup }: { user: User; onSignedOut: () => void; onDisconnect: () => void; onShowSetup?: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const cases = useCases();
  const [q, setQ] = useState('');
  const [openOnly, setOpenOnly] = useState(true);
  const [sel, setSel] = useState<string | null>(() => new URLSearchParams(location.search).get('caseId'));
  const [pending, setPending] = useState<{ kind: 'case'; id: string } | { kind: 'setup' } | null>(null);
  const [menu, setMenu] = useState(false);
  const [panelPreview, setPanelPreview] = useState(false);
  const [injected, setInjected] = useState<{ caseId: string; text: string } | null>(null);
  const dirty = useRef({ quick: false, reply: false, summary: false });
  const selRef = useRef(sel);
  selRef.current = sel;
  const isDirty = () => dirty.current.quick || dirty.current.reply || dirty.current.summary;

  const one = useCase(sel);
  const crm = useCustomerContext(sel);

  // Freshness: list polls too (case + customer context already poll).
  const refetchList = useRef(cases.refetch);
  refetchList.current = cases.refetch;
  useEffect(() => { const t = window.setInterval(() => { void refetchList.current(); }, LIST_POLL_MS); return () => window.clearInterval(t); }, []);

  const authStatus = (cases.error as ApiError | null)?.status ?? (one.error as ApiError | null)?.status;
  useEffect(() => { if (authStatus === 401) onSignedOut(); }, [authStatus, onSignedOut]);

  // Navigation away with unsaved input.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);
  // Identity switch/logout unmounts this workspace: close any case-bound popout.
  useEffect(() => () => { try { closeBrowserCompanion(); } catch { /* already closed */ } }, []);

  const select = useCallback((id: string) => {
    if (id === selRef.current) return;
    if (isDirty()) { setPending({ kind: 'case', id }); return; }
    setSel(id); setInjected(null);
  }, []);
  const switchNow = () => {
    if (!pending) return;
    dirty.current = { quick: false, reply: false, summary: false };
    setPending(null);
    if (pending.kind === 'setup') { onShowSetup?.(); return; }
    setSel(pending.id); setInjected(null);
  };
  const showSetup = () => {
    setMenu(false);
    if (isDirty()) { setPending({ kind: 'setup' }); return; }
    onShowSetup?.();
  };

  const launch = useCallback((kind: 'create' | 'kb' | 'resolve', boundId?: string) => {
    try {
      openBrowserCompanion(kind, boundId, (evt) => {
        if (evt.type === 'saved') {
          const id = kind === 'create' ? evt.caseId : boundId;
          if (id) qc.invalidateQueries({ queryKey: keys.case(id) });
          qc.invalidateQueries({ queryKey: keys.cases });
          if (kind === 'create' && evt.caseId) {
            toast({ title: `Case ${evt.caseId} created`, description: 'Saved to TechDesk.' });
            select(evt.caseId);
          } else if (id) toast({ title: `Case ${id} updated`, description: 'Refreshed from TechDesk.' });
        } else if (evt.type === 'insert-text' && evt.text && boundId && (!evt.caseId || evt.caseId === boundId)) {
          if (selRef.current === boundId) setInjected({ caseId: boundId, text: evt.text });
          else toast({ title: 'Knowledge text not applied', description: `It belongs to ${boundId}, which is no longer selected.`, variant: 'destructive' });
        }
      });
    } catch (e) {
      toast({ title: 'Window not opened', description: errorText(e, 'Allow pop-ups for TechDesk, or close the other TechDesk window, then try again.'), variant: 'destructive' });
    }
  }, [qc, toast, select]);

  async function save(payload: QuickCaseUpdatePayload) {
    const id = sel!;
    const updated = await quickUpdate(id, payload).catch((e) => {
      if ((e as ApiError).status === 409) qc.invalidateQueries({ queryKey: keys.case(id) });
      throw e;
    });
    qc.setQueryData(keys.case(id), updated);
    qc.invalidateQueries({ queryKey: keys.cases });
    return updated;
  }

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (cases.data ?? [])
      .filter((c) => !openOnly || !c.status.toLowerCase().includes('closed'))
      .filter((c) => !t || `${c.id} ${c.title} ${c.status} ${c.assignedTo}`.toLowerCase().includes(t))
      .sort((a, b) => +new Date(b.modifiedAt) - +new Date(a.modifiedAt))
      .slice(0, 200);
  }, [cases.data, q, openOnly]);

  let detail;
  if (!sel) detail = (
    <StatePanel icon={<Search className="h-5 w-5" />} title="Choose a case" testId="status-no-case">
      Pick a case on the left. Everything here reads and writes the same TechDesk records as the full app.
    </StatePanel>
  );
  else if (one.isLoading) detail = <PaneSkeleton />;
  else if (!one.data) detail = (one.error as ApiError | null)?.status === 403
    ? <StatePanel tone="warn" icon={<ShieldAlert className="h-5 w-5" />} title={`No access to ${sel}`} testId="status-case-denied">You aren’t authorized to view this case.</StatePanel>
    : <ErrorState title={`Couldn't load ${sel}`} message={errorText(one.error)} onRetry={() => one.refetch()} />;
  else {
    const c = one.data;
    const closed = c.status.toLowerCase().includes('closed');
    detail = (
      <div className={`td-rise grid gap-3 ${panelPreview ? '' : 'xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]'}`} data-testid={`detail-case-${c.id}`}>
        <div className="space-y-3">
          {one.isError && <p role="alert" className="text-sm text-destructive">Refresh failed: {errorText(one.error)} Your unsaved changes are retained. <button className="underline" onClick={() => one.refetch()}>Retry</button></p>}
          <CaseSummary key={c.id} c={c} onSummaryDirtyChange={(value) => { dirty.current.summary = value; }}
            customerContext={<CustomerCard caseId={c.id} c={c} />} />
          <nav className="grid grid-cols-3 gap-1.5" aria-label="Case tools">
            <button className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11.5px]" onClick={() => launch('kb', c.id)} data-testid="button-live-kb"><BookOpen className="h-4 w-4 text-[hsl(var(--primary))]" />Knowledge</button>
            <button className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11.5px]" onClick={() => launch('resolve', c.id)} disabled={closed} data-testid="button-live-resolve"><CheckCircle2 className="h-4 w-4 text-[hsl(147_55%_34%)]" />Resolve</button>
            <button className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11.5px]" onClick={() => openFullCase(c.id)} data-testid="button-live-full-case"><ExternalLink className="h-4 w-4 text-[hsl(var(--sidebar))]" />Open full case</button>
          </nav>
          <div hidden={panelPreview}>
            <EmailEvidence key={c.id} caseId={c.id} />
          </div>
        </div>
        <div className="space-y-3">
          <section className="td-card p-3" aria-label="Quick update">
            <h2 className="mb-2 flex items-center justify-between text-[13px] font-semibold">Quick update
              {one.isFetching && <RefreshCw className="h-3 w-3 animate-spin text-[hsl(var(--muted-foreground))]" aria-label="Refreshing" />}
            </h2>
            <QuickCaseUpdate key={c.id} caseData={c} customerName={!crm.isError && crm.data?.contact.id === c.contactId ? crm.data.contact.name ?? undefined : undefined}
              onSave={save} onDirtyChange={(d) => { dirty.current.quick = d; }} />
          </section>
          <BrowserReplyReview key={c.id} caseId={c.id} injected={injected} onInjectedConsumed={() => setInjected(null)} onDirtyChange={(d) => { dirty.current.reply = d; }} />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-background" data-testid="live-workspace">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-[hsl(var(--sidebar-border))] bg-[hsl(var(--sidebar))] px-3 py-2 text-[hsl(var(--sidebar-foreground))]">
        <Wordmark sub="Live pilot" />
        <span className="hidden rounded-full bg-white/10 px-2 py-[1px] text-[10px] font-semibold uppercase tracking-wider sm:inline" data-testid="text-live-badge">Real TechDesk data</span>
        <button className="td-btn ml-auto bg-white/10 py-1 text-[12px] text-inherit hover:bg-white/20" onClick={() => launch('create')} data-testid="button-live-new-case"><FilePlus2 className="h-3.5 w-3.5" /> New case</button>
        <div className="relative">
          <button onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} aria-label="Account" data-testid="button-account"
            className="grid h-7 w-7 place-items-center rounded-full bg-white/15 font-mono text-[11px] font-semibold hover:bg-white/25">{initials(user.firstName, user.lastName, user.email)}</button>
          {menu && (
            <div role="menu" className="td-card td-rise absolute right-0 top-9 w-60 p-1 text-[hsl(var(--foreground))]">
              <p className="truncate px-2 py-1.5 text-[11.5px] text-[hsl(var(--muted-foreground))]" data-testid="text-user-email">{user.email}</p>
              {onShowSetup && <button role="menuitem" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12.5px] hover:bg-[hsl(var(--muted))]" onClick={showSetup} data-testid="button-show-setup"><Info className="h-3.5 w-3.5" /> Outlook install info</button>}
              <button role="menuitem" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12.5px] hover:bg-[hsl(var(--muted))]" onClick={() => { setMenu(false); onDisconnect(); }} data-testid="button-disconnect"><LogOut className="h-3.5 w-3.5" /> Sign out of TechDesk</button>
            </div>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2">
        <div role="group" aria-label="Workspace view" className="flex gap-1">
          <button type="button" aria-pressed={!panelPreview} onClick={() => setPanelPreview(false)}
            className={`td-btn ${panelPreview ? 'td-btn-ghost' : 'td-btn-primary'}`} data-testid="button-view-workspace">Workspace</button>
          <button type="button" aria-pressed={panelPreview} onClick={() => setPanelPreview(true)}
            className={`td-btn ${panelPreview ? 'td-btn-primary' : 'td-btn-ghost'}`} data-testid="button-view-panel">Outlook panel preview</button>
        </div>
        <p className="text-[11px] text-[hsl(var(--muted-foreground))]">Same live case and edits in both views.</p>
      </div>

      {pending && (
        <div role="alert" className="sticky top-[44px] z-10 flex flex-wrap items-center gap-2 border-b border-[hsl(33_90%_70%)] bg-[hsl(40_100%_95%)] px-3 py-2 text-[12px] text-[hsl(28_80%_22%)]" data-testid="status-pending-switch">
          <span>You chose {pending.kind === 'setup' ? 'Outlook install info' : pending.id}, but {sel} has unsaved changes.</span>
          <button className="td-btn td-btn-ghost py-1 text-[11.5px]" onClick={() => setPending(null)} data-testid="button-keep-editing">Keep editing</button>
          <button className="td-btn bg-[hsl(28_80%_32%)] py-1 text-[11.5px] text-white" onClick={switchNow} data-testid="button-discard-switch">Discard and switch</button>
        </div>
      )}

      <div className="grid md:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] md:sticky md:top-[44px] md:h-[calc(100dvh-44px)] md:overflow-y-auto md:border-b-0 md:border-r" aria-label="Cases">
          {panelPreview && <p className="border-b border-[hsl(var(--border))] px-3 py-2 text-[11px] text-[hsl(var(--muted-foreground))]">Browser case selector—not part of the Outlook panel. Outlook supplies the selected email.</p>}
          <div className="space-y-2 border-b border-[hsl(var(--border))] p-2.5">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" aria-hidden />
              <input className="td-input pl-7" placeholder="Search ID, title, owner" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search cases" data-testid="input-live-search" />
            </div>
            <div className="flex items-center gap-2 text-[11.5px] text-[hsl(var(--muted-foreground))]">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} data-testid="checkbox-open-only" /> Open only</label>
              <span className="ml-auto font-mono" data-testid="text-case-count">{cases.data ? `${list.length} shown` : ''}</span>
              <button className="grid h-6 w-6 place-items-center rounded hover:bg-[hsl(var(--muted))]" onClick={() => cases.refetch()} aria-label="Refresh cases" data-testid="button-refresh-cases"><RefreshCw className={`h-3 w-3 ${cases.isFetching ? 'animate-spin' : ''}`} /></button>
            </div>
          </div>
          {cases.isLoading && <div className="space-y-2 p-2.5">{[0, 1, 2, 3, 4].map((i) => <Skel key={i} className="h-11 w-full" />)}</div>}
          {cases.isError && <ErrorState title="Couldn't load cases" message={errorText(cases.error)} onRetry={() => cases.refetch()} />}
          {cases.data && list.length === 0 && <p className="p-6 text-center text-[12.5px] text-[hsl(var(--muted-foreground))]" data-testid="status-no-cases">No cases match.</p>}
          {list.map((c) => (
            <button key={c.id} onClick={() => select(c.id)} aria-pressed={sel === c.id} data-testid={`button-live-case-${c.id}`}
              className={`block w-full border-b border-[hsl(var(--border)/.6)] px-3 py-2 text-left transition-colors ${sel === c.id ? 'bg-[hsl(var(--accent))]' : 'hover:bg-[hsl(var(--muted))]'}`}>
              <span className="flex items-center gap-2"><span className="font-mono text-[11.5px] font-semibold text-[hsl(var(--primary))]">{c.id}</span><StatusPill status={c.status} /></span>
              <span className="block truncate text-[12.5px]">{c.title}</span>
            </button>
          ))}
        </aside>
        <main className={`p-3 ${panelPreview ? 'bg-[hsl(var(--muted))]' : ''}`}>
          <p hidden={!panelPreview} className="mx-auto mb-3 max-w-[420px] text-[11.5px] leading-relaxed text-[hsl(var(--muted-foreground))]" data-testid="text-panel-preview-context">
            Single-column panel layout using real case controls. Width is illustrative; Outlook determines the actual available space. Native email selection and draft insertion still require Outlook.
          </p>
          {/* Keep one mounted form tree: changing presentation must not discard unsaved work. */}
          <div className={panelPreview ? 'mx-auto w-full max-w-[420px] overflow-hidden rounded-md border border-[hsl(var(--border))] bg-background shadow-sm' : undefined}
            data-testid="live-case-surface" data-view={panelPreview ? 'panel' : 'workspace'}>
            <div hidden={!panelPreview} className="border-b border-[hsl(var(--sidebar-border))] bg-[hsl(var(--sidebar))] px-3 py-2 text-[hsl(var(--sidebar-foreground))]">
              <Wordmark />
            </div>
            <div className={panelPreview ? 'max-h-[calc(100dvh-200px)] overflow-y-auto p-2.5' : undefined}>{detail}</div>
          </div>
        </main>
      </div>
    </div>
  );
}
