import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Cpu, Building2, UserRound, Sparkles, Pencil, X, Check, ClipboardList, FileText, CircleCheck, ChevronDown } from 'lucide-react';
import type { Case, CaseCustomerReference } from '@workspace/api-client-react';
import { useGetCaseLatestUpdateSource } from '@workspace/api-client-react';
import { LatestUpdateSource } from '@workspace/case-companion-ui';
import { api } from '@/lib/companion-api';
import { errorText, keys, useCustomerContext } from '@/hooks/use-companion';
import { PriorityTag, StatusPill } from './shared';
import { NextStepEditor } from './NextStepEditor';
import { assigneeLabel, parseCaseTimestamp } from '@workspace/case-companion-ui';

function dueText(iso?: string) {
  if (!iso) return { text: 'Not set', overdue: false };
  const d = parseCaseTimestamp(iso);
  if (!d) return { text: iso, overdue: false };
  const overdue = d.getTime() < Date.now();
  return {
    text: d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    overdue,
  };
}

function customerLabel(record: CaseCustomerReference | undefined, id: string | null | undefined, kind: string, failed: boolean) {
  if (!id) return `No ${kind} linked`;
  if (failed) return `${kind} details unavailable · ${id}`;
  if (!record || record.id !== id) return `Loading ${kind}…`;
  if (record.status === 'missing') return `${kind} record missing · ${id}`;
  return record.name ?? id;
}

/** Case context with case-scoped customer and recommendation reads. */
export function CaseSummary({ c, showNextStep = true, onSummaryDirtyChange, customerContext }: { c: Case; showNextStep?: boolean; onSummaryDirtyChange?: (dirty: boolean) => void; customerContext?: React.ReactNode }) {
  const queryClient = useQueryClient();
  const crm = useCustomerContext(c.id);
  const dirty = useRef({ summary: false, nextStep: false });
  const dirtyCallback = useRef(onSummaryDirtyChange);
  dirtyCallback.current = onSummaryDirtyChange;
  const summaryDirty = useCallback((value: boolean) => {
    dirty.current.summary = value;
    dirtyCallback.current?.(dirty.current.summary || dirty.current.nextStep);
  }, []);
  const nextStepDirty = useCallback((value: boolean) => {
    dirty.current.nextStep = value;
    dirtyCallback.current?.(dirty.current.summary || dirty.current.nextStep);
  }, []);
  const { account, asset, contact } = crm.data ?? {};
  const due = dueText(c.nextActionBy);
  const isClosed = c.status.toLowerCase().includes('closed');
  const saveAiSummary = async (value: string) => {
    const result = await api<Partial<Case>>(`/cases/${encodeURIComponent(c.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ aiSummary: value }),
    });
    queryClient.setQueryData<Case>(keys.case(c.id), current => current ? {
      ...current,
      aiSummary: result.aiSummary ?? value,
    } : current);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.case(c.id) }),
      queryClient.invalidateQueries({ queryKey: keys.cases }),
    ]);
  };

  return (
    <section className="td-card overflow-hidden" aria-label={`Case ${c.id}`} data-testid={`card-case-${c.id}`}>
      <div className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/.6)] px-3 py-2">
        <div className="flex items-center gap-2 text-[13.5px]">
          <span className="font-mono text-[13.5px] font-semibold text-[hsl(var(--primary))]" data-testid="text-case-id">{c.id}</span>
          <StatusPill status={c.status} size="caseTitle" />
          <span className="ml-auto"><PriorityTag priority={c.priority} size="caseTitle" /></span>
        </div>
        <h2 className="mt-1 text-[13.5px] font-semibold leading-snug" data-testid="text-case-title">{c.title}</h2>
      </div>

      {customerContext && <div className="px-2 pt-2">{customerContext}</div>}

      <dl className="grid grid-cols-[16px_1fr] gap-x-2 gap-y-1.5 px-3 py-2.5 text-[12px]">
        {!customerContext && <>
        <Building2 className="h-3.5 w-3.5 mt-0.5 text-[hsl(var(--muted-foreground))]" aria-hidden />
        <div className="min-w-0"><dt className="sr-only">Customer</dt>
          <dd className="truncate font-medium" data-testid="text-account">{customerLabel(account, c.accountId, 'Customer', crm.isError)}{c.contactId && <span className="font-normal text-[hsl(var(--muted-foreground))]"> · {customerLabel(contact, c.contactId, 'Contact', crm.isError)}</span>}</dd>
        </div>
        <Cpu className="h-3.5 w-3.5 mt-0.5 text-[hsl(var(--muted-foreground))]" aria-hidden />
        <div className="min-w-0"><dt className="sr-only">Machine</dt>
          <dd className="truncate" data-testid="text-asset">
            {customerLabel(asset, c.assetId, 'machine', crm.isError)}
            {!crm.isError && asset?.id === c.assetId && asset?.status === 'found' && asset.serialNumber && <span className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]"> SN {asset.serialNumber}</span>}
          </dd>
        </div>
        </>}
        <UserRound className="h-3.5 w-3.5 mt-0.5 text-[hsl(var(--muted-foreground))]" aria-hidden />
        <div className="min-w-0"><dt className="sr-only">Owner and responsible</dt>
          <dd className="truncate" data-testid="text-owner">
            <span className="text-[hsl(var(--muted-foreground))]">Owner</span> {assigneeLabel(c.owner || '—')}
            <span className="text-[hsl(var(--muted-foreground))]"> · Next</span> <span className="font-medium">{assigneeLabel(c.assignedTo)}</span>
          </dd>
        </div>
        <CalendarClock className={`h-3.5 w-3.5 mt-0.5 ${due.overdue ? 'text-[hsl(var(--destructive))]' : 'text-[hsl(var(--muted-foreground))]'}`} aria-hidden />
        <div><dt className="sr-only">Next action due</dt>
          <dd className={due.overdue ? 'font-semibold text-[hsl(var(--destructive))]' : ''} data-testid="text-next-action-due">
            {due.text}{due.overdue && ' · overdue'}
          </dd>
        </div>
      </dl>

      <div className="space-y-1.5 border-t border-[hsl(var(--border))] p-2">
        <SummarySection label="AI Summary" icon={<Sparkles className="h-3.5 w-3.5" aria-hidden />} defaultOpen>
          <EditableSummary key={c.id} caseId={c.id} value={c.aiSummary ?? ''} disabled={isClosed} onSave={saveAiSummary} onDirtyChange={summaryDirty} />
        </SummarySection>
        {showNextStep && (
          <SummarySection label="Recommended Next Step" icon={<ClipboardList className="h-3.5 w-3.5" aria-hidden />}>
            <NextStepEditor key={c.id} caseId={c.id} isClosed={isClosed} onDirtyChange={nextStepDirty} />
          </SummarySection>
        )}
        <SummarySection label="Latest Updates" icon={<FileText className="h-3.5 w-3.5" aria-hidden />}>
          <p className="mt-1 whitespace-pre-wrap text-[12px] leading-snug" data-testid="text-latest-updates">
            {c.latestUpdate?.trim() || <span className="italic text-[hsl(var(--muted-foreground))]">No latest update yet.</span>}
          </p>
          <UpdateSource caseId={c.id} text={c.latestUpdate ?? ''} />
        </SummarySection>
        <ResolutionSummary c={c} />
      </div>
    </section>
  );
}

function UpdateSource({ caseId, text }: { caseId: string; text: string }) {
  const source = useGetCaseLatestUpdateSource(caseId, { query: {
    queryKey: ['latest-update-source', caseId, text],
    enabled: Boolean(text.trim()), refetchInterval: 30_000, staleTime: 0,
  } });
  return <LatestUpdateSource text={text} source={source.data} loading={source.isFetching} error={source.isError} />;
}

function SummarySection({ label, icon, children, defaultOpen = false }: { label: string; icon: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = `case-summary-${label.toLowerCase().replaceAll(' ', '-')}`;
  return (
    <section className="min-w-0 overflow-hidden rounded border border-[hsl(var(--border))] bg-white" aria-label={label} data-testid={`section-${label.toLowerCase().replaceAll(' ', '-')}`}>
      <h3>
        <button
          type="button"
          className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left text-[11px] font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--muted)/.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--primary))]"
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          onClick={() => setOpen(value => !value)}
          data-testid={`button-toggle-${label.toLowerCase().replaceAll(' ', '-')}`}
        >
          {icon}{label}
          <ChevronDown className={`ml-auto h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
        </button>
      </h3>
      <div id={`${id}-panel`} data-testid={`panel-${label.toLowerCase().replaceAll(' ', '-')}`} hidden={!open} className="border-t border-[hsl(var(--border))] px-2.5 py-2">
        {children}
      </div>
    </section>
  );
}

function EditableSummary({ caseId, value, disabled, onSave, onDirtyChange }: { caseId: string; value: string; disabled: boolean; onSave: (value: string) => Promise<void>; onDirtyChange?: (dirty: boolean) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  useEffect(() => {
    dirtyCallback.current?.(saving || (editing && draft !== value));
  }, [saving, editing, draft, value]);
  useEffect(() => () => dirtyCallback.current?.(false), []);
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  function finishEditing() {
    setEditing(false);
    onDirtyChange?.(false);
  }

  async function save() {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await onSave(draft.trim());
      finishEditing();
      setSaved(true);
    } catch (e) {
      setError(errorText(e, 'Could not save the AI Summary.'));
    } finally {
      setSaving(false);
    }
  }

  return editing ? (
    <div className="mt-1.5 space-y-1.5">
      <textarea value={draft} onChange={event => setDraft(event.target.value)} rows={4} maxLength={20000}
        className="td-input w-full resize-y text-[12px]" aria-label="AI Summary" data-testid="input-ai-summary" />
      {error && <p role="alert" className="text-[11px] text-[hsl(var(--destructive))]">{error}</p>}
      <div className="flex justify-end gap-1">
        <button type="button" className="td-btn td-btn-ghost py-1 text-[11px]" onClick={() => { setDraft(value); setError(''); finishEditing(); }} disabled={saving} data-testid="button-cancel-ai-summary"><X className="h-3 w-3" />Cancel</button>
        <button type="button" className="td-btn td-btn-primary py-1 text-[11px]" onClick={() => void save()} disabled={saving || !draft.trim()} data-testid="button-save-ai-summary"><Check className="h-3 w-3" />{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  ) : (
    <div className="mt-1 flex items-start gap-1.5">
      <p className="min-w-0 flex-1 whitespace-pre-wrap text-[12px] leading-snug" data-testid="text-ai-summary">
        {value.trim() || <span className="italic text-[hsl(var(--muted-foreground))]">No AI summary yet.</span>}
      </p>
      {!disabled && <button type="button" onClick={() => { setDraft(value); setEditing(true); setError(''); setSaved(false); }}
        className="td-btn td-btn-ghost shrink-0 p-1" aria-label="Edit AI Summary" title="Edit AI Summary" data-testid="button-edit-ai-summary"><Pencil className="h-3 w-3" /></button>}
      {saved && <span role="status" className="sr-only" data-testid="status-ai-summary-saved">AI Summary saved.</span>}
    </div>
  );
}

function ResolutionSummary({ c }: { c: Case }) {
  const summary = c.resolutionData?.summary || c.resolutionDraft?.summary || '';
  const steps = c.resolutionData?.steps.map(step => step.text) ?? c.resolutionDraft?.steps ?? [];
  const resultType = c.resolutionData?.type;
  return (
    <SummarySection label="Resolution Summary" icon={<CircleCheck className="h-3.5 w-3.5" aria-hidden />}>
      {summary ? (
        <div className="mt-1 space-y-1 text-[12px] leading-snug">
          {resultType && <p className="text-[10.5px] font-medium text-[hsl(var(--muted-foreground))]">{resultType === 'confirmed' ? 'Resolved: Confirmed' : 'Resolved: No Response'}</p>}
          <p className="whitespace-pre-wrap">{summary}</p>
          {steps.length > 0 && (
            <details className="pt-0.5 text-[11px]">
              <summary className="cursor-pointer text-[hsl(var(--primary))]">Resolution steps ({steps.length})</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">{steps.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ul>
            </details>
          )}
        </div>
      ) : <p className="mt-1 text-[11.5px] italic text-[hsl(var(--muted-foreground))]" data-testid="text-no-resolution-summary">No resolution summary yet.</p>}
    </SummarySection>
  );
}
