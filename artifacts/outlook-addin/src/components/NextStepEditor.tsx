import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CaseNextStepState, NextStepSource } from '@workspace/api-client-react';
import { approveNextStep, errorText, keys, proposeNextStep, useNextStep, type ApiError } from '@/hooks/use-companion';
import { Skel } from './shared';

const MAX_TEXT = 4000;
type Draft = { text: string; baseline: string; sources: NextStepSource[]; baseRevision: number | null };

/** Mounted per case: proposals stay local until explicit approval. */
export function NextStepEditor({ caseId, isClosed, onDirtyChange }: {
  caseId: string; isClosed: boolean; onDirtyChange?: (dirty: boolean) => void;
}) {
  const query = useNextStep(caseId);
  const qc = useQueryClient();
  const saved = query.data?.recommendation;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const fieldRev = useRef(0);
  const mounted = useRef(false);
  const initialAttempt = useRef(false);
  const closed = useRef(isClosed);
  closed.current = isClosed;
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; fieldRev.current++; dirtyCallback.current?.(false); };
  }, []);
  useEffect(() => {
    dirtyCallback.current?.(saving || (!!draft && draft.text !== draft.baseline));
  }, [draft, generating, saving]);

  async function generate(refresh: boolean) {
    if (isClosed || generating || saving || reloading) return;
    if (draft && !window.confirm('Replace your current unsaved proposal with a regenerated next step?')) return;
    const rev = ++fieldRev.current;
    const baseRevision = saved?.revision ?? null;
    setGenerating(true); setError(''); setNotice('');
    try {
      const result = await proposeNextStep(caseId, refresh);
      if (!mounted.current || closed.current) return;
      if (fieldRev.current !== rev) {
        setNotice('Your newer edit was kept; the AI proposal was discarded.');
        return;
      }
      setDraft({ text: result.text, baseline: result.text, sources: result.sources, baseRevision });
      setConflict(false);
    } catch (e) {
      if (mounted.current && fieldRev.current === rev) setError(errorText(e, 'AI is unavailable. No next step was saved.'));
    } finally {
      if (mounted.current) setGenerating(false);
    }
  }

  useEffect(() => {
    if (initialAttempt.current || isClosed || query.isLoading || query.isError || !query.data) return;
    initialAttempt.current = true;
    if (!saved && !draft) void generate(false);
  }, [isClosed, query.isLoading, query.isError, query.data, saved, draft]);

  function edit() {
    fieldRev.current++;
    setDraft({ text: saved?.text ?? '', baseline: saved?.text ?? '', sources: saved?.sources ?? [], baseRevision: saved?.revision ?? null });
    setError(''); setNotice(''); setConflict(false);
  }

  async function approve() {
    if (!draft || isClosed || saving || conflict || generating || reloading) return;
    const text = draft.text.trim();
    if (!text || draft.text.length > MAX_TEXT) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const result = await approveNextStep(caseId, {
        text, sourceIds: draft.sources.map(s => s.id), expectedRevision: draft.baseRevision,
      });
      if (!mounted.current) return;
      // Stop a pre-approval poll from replacing the newly approved result.
      await qc.cancelQueries({ queryKey: keys.nextStep(caseId), exact: true });
      if (!mounted.current) return;
      qc.setQueryData<CaseNextStepState>(keys.nextStep(caseId), { recommendation: result });
      void qc.invalidateQueries({ queryKey: keys.case(caseId), exact: true });
      void qc.invalidateQueries({ queryKey: keys.cases });
      fieldRev.current++;
      setDraft(null);
      setNotice('Next step approved and saved.');
    } catch (e) {
      if (!mounted.current) return;
      setConflict((e as ApiError)?.status === 409);
      setError(errorText(e, 'Could not save the next step. Your draft is unchanged.'));
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  async function reload() {
    setReloading(true); setError('');
    try {
      const result = await query.refetch();
      if (!mounted.current) return;
      if (result.isError) {
        setError(errorText(result.error, 'Could not reload the saved version. Your draft is unchanged.'));
        return;
      }
      setDraft(d => d ? { ...d, baseRevision: result.data?.recommendation?.revision ?? null } : d);
      setConflict(false);
      void qc.invalidateQueries({ queryKey: keys.case(caseId), exact: true });
      setNotice('Latest saved version loaded below. Your draft is unchanged; review it before approving a replacement.');
    } finally {
      if (mounted.current) setReloading(false);
    }
  }

  const button = 'td-btn td-btn-ghost py-1 text-[11px]';
  return (
    <div className="mt-1 space-y-2 text-[12px]">
      {query.isLoading ? <Skel className="h-3 w-4/5" /> : saved ? (
        <div>
          <p className="whitespace-pre-wrap leading-snug" data-testid="text-next-step">{saved.text}</p>
          <p className="mt-1 text-[10.5px] text-[hsl(var(--muted-foreground))]">
            Approved by {saved.approvedBy} · {new Date(saved.approvedAt).toLocaleString()}
          </p>
          {!!saved.sources.length && <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">Sources: {saved.sources.map(s => s.title).join(', ')}</p>}
        </div>
      ) : <p className="text-[hsl(var(--muted-foreground))]">No approved next step yet.</p>}
      {query.isError && <p role="alert" className="text-[hsl(var(--destructive))]">Could not refresh the saved next step. <button type="button" className="underline" onClick={() => void query.refetch()}>Retry</button></p>}
      {isClosed ? <p className="text-[11px] text-[hsl(var(--muted-foreground))]">Closed cases are read-only.{draft ? ' Your unsaved proposal has been retained.' : ''}</p> : (
        <>
          <div className="flex flex-wrap gap-1">
            <button type="button" className={button} onClick={() => void generate(!!saved || !!draft)} disabled={generating || saving || reloading || query.isLoading || query.isError} data-testid="button-generate-next-step">
              {generating ? 'Generating…' : saved || draft ? 'Regenerate with AI' : 'Create proposal'}
            </button>
            {!draft && <button type="button" className={button} onClick={edit} disabled={saving || reloading || query.isLoading || query.isError} data-testid="button-edit-next-step">{saved ? 'Edit saved next step' : 'Write proposal'}</button>}
          </div>
        </>
      )}
      {draft && (
        <div className="space-y-1.5 rounded border border-[hsl(var(--border))] p-2" data-testid="next-step-draft">
          <p className="text-[11px] font-semibold">Proposal · not saved</p>
          <textarea className="td-input w-full resize-y text-[12px]" rows={5} aria-label="Next step text" value={draft.text}
            disabled={saving || isClosed} data-testid="input-next-step"
            onChange={e => { fieldRev.current++; const text = e.target.value; setDraft(d => d ? { ...d, text } : d); }} />
          <p className={draft.text.length > MAX_TEXT ? 'text-[hsl(var(--destructive))]' : 'text-[hsl(var(--muted-foreground))]'}>{draft.text.length}/{MAX_TEXT}</p>
          <p className="text-[11px] text-[hsl(var(--muted-foreground))]">Sources: {draft.sources.map(s => s.title).join(', ') || 'Case information and Suggested Resolution'}</p>
          <div className="flex flex-wrap justify-end gap-1">
            <button type="button" className={button} disabled={saving || reloading} onClick={() => { fieldRev.current++; setDraft(null); setError(''); setConflict(false); setNotice(''); }} data-testid="button-cancel-next-step">Discard proposal</button>
            {!isClosed && <button type="button" className="td-btn td-btn-primary py-1 text-[11px]" onClick={() => void approve()}
              disabled={saving || generating || reloading || conflict || !draft.text.trim() || draft.text.length > MAX_TEXT} data-testid="button-approve-next-step">{saving ? 'Saving…' : 'Approve & save'}</button>}
          </div>
        </div>
      )}
      {conflict && <p role="alert" className="text-[hsl(var(--destructive))]" data-testid="next-step-conflict">
        The case or saved next step changed. Your draft is still here.{' '}
        <button type="button" className="underline" disabled={reloading || saving || generating} onClick={() => void reload()}>{reloading ? 'Reloading…' : 'Reload latest'}</button>
      </p>}
      {error && <p role="alert" className="text-[hsl(var(--destructive))]">{error}</p>}
      {notice && <p role="status" className="text-[11px] text-[hsl(var(--muted-foreground))]">{notice}</p>}
    </div>
  );
}
