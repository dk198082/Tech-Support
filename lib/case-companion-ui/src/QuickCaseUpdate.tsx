import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Loader2, RotateCcw } from 'lucide-react';
import {
  CASE_RESPONSIBILITY_PEOPLE,
  CUSTOMER_DEFAULT_HOURS,
  CUSTOMER_MARKER,
  resolveAssignedTo,
  assigneeLabel,
  classifyAssignee,
  hoursFromNowLocal,
  isoToLocalInput,
  localInputToIso,
  parseCaseTimestamp,
  tomorrowAtLocal,
  type ResponsibilityPerson,
} from './responsibility';

/**
 * Host-neutral compact case update (responsible person, next-action due date,
 * optional note). No host APIs, no fetching: the host passes `onSave`, which
 * must POST /outlook/cases/:id/quick-update (or the equivalent Teams route)
 * and resolve with the updated case or reject with `{ status, message }`.
 * A 409 rejection keeps all local input and shows a conflict banner.
 * Styling relies on the td-* utility classes in the host's index.css.
 */
export interface QuickCaseUpdateCase {
  id: string;
  assignedTo: string;
  nextActionBy?: string;
  modifiedAt: string;
}

export interface QuickCaseUpdatePayload {
  assignedTo: string;
  nextActionBy: string;
  note?: string;
  expectedAssignedTo: string;
  expectedNextActionBy: string;
  expectedModifiedAt: string;
}

export interface QuickCaseUpdateProps {
  caseData: QuickCaseUpdateCase;
  /** Read-only customer/contact label shown beside the Customer choice. Never persisted. */
  customerName?: string;
  people?: ResponsibilityPerson[];
  onSave: (payload: QuickCaseUpdatePayload) => Promise<unknown>;
  onDirtyChange?: (dirty: boolean) => void;
  readOnly?: boolean;
  /** Hosts such as the isolated browser demo must not claim a server write. */
  saveSuccessLabel?: string;
}

type Mode = 'person' | 'customer' | 'unassigned' | 'legacy';

interface FormState {
  mode: Mode;
  person: string;
  /** Raw stored assignee, retained verbatim while the mode is unchanged. */
  raw: string;
  due: string;
  note: string;
}

function fromCase(c: QuickCaseUpdateCase, people: ResponsibilityPerson[]): FormState {
  const kind = classifyAssignee(c.assignedTo, people);
  return {
    mode: kind,
    person: kind === 'person' ? c.assignedTo.trim().toLowerCase() : '',
    raw: c.assignedTo ?? '',
    due: isoToLocalInput(c.nextActionBy),
    note: '',
  };
}

function assigneeOf(f: FormState): string {
  return resolveAssignedTo(f.mode, f.person, f.raw);
}

export function QuickCaseUpdate({
  caseData,
  customerName,
  people = CASE_RESPONSIBILITY_PEOPLE,
  onSave,
  onDirtyChange,
  readOnly,
  saveSuccessLabel = 'Saved to TechDesk',
}: QuickCaseUpdateProps) {
  const [form, setForm] = useState<FormState>(() => fromCase(caseData, people));
  const [baseline, setBaseline] = useState<FormState>(form);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ conflict: boolean; message: string } | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const caseIdRef = useRef(caseData.id);

  const dirty =
    assigneeOf(form) !== assigneeOf(baseline) || form.due !== baseline.due || form.note.trim() !== '';

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;
  useEffect(() => { onDirtyRef.current?.(dirty); }, [dirty]);
  useEffect(() => () => onDirtyRef.current?.(false), []);

  // New case: reset everything. Same case refreshed by server: adopt only when clean.
  useEffect(() => {
    const next = fromCase(caseData, people);
    if (caseIdRef.current !== caseData.id) {
      caseIdRef.current = caseData.id;
      setForm(next); setBaseline(next); setError(null); setSavedAt(null);
      return;
    }
    setBaseline(next);
    if (!dirtyRef.current) setForm(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseData.id, caseData.assignedTo, caseData.nextActionBy, caseData.modifiedAt]);

  const serverLabel = useMemo(() => assigneeLabel(caseData.assignedTo, people), [caseData.assignedTo, people]);
  const set = (patch: Partial<FormState>) => { setForm((f) => ({ ...f, ...patch })); setSavedAt(null); };

  const pickMode = (mode: Mode) => {
    if (mode === 'customer') {
      set({ mode, due: form.mode === 'customer' && form.due ? form.due : hoursFromNowLocal(CUSTOMER_DEFAULT_HOURS) });
    } else set({ mode });
  };

  const invalid =
    (form.mode === 'person' && !form.person) ||
    form.note.length > 4000;

  async function save() {
    if (!dirty || invalid || saving) return;
    setSaving(true); setError(null);
    try {
      await onSave({
        assignedTo: assigneeOf(form),
        // Unchanged due date: send the raw stored value back untouched.
        nextActionBy: form.due === baseline.due ? caseData.nextActionBy ?? '' : localInputToIso(form.due),
        note: form.note.trim() || undefined,
        expectedAssignedTo: caseData.assignedTo ?? '',
        expectedNextActionBy: caseData.nextActionBy ?? '',
        expectedModifiedAt: caseData.modifiedAt,
      });
      setForm((f) => ({ ...f, note: '' }));
      setSavedAt(new Date());
    } catch (e) {
      const err = e as { status?: number; message?: string };
      setError(err.status === 409
        ? { conflict: true, message: 'Someone changed this case since you loaded it. Your input is kept — check the current values, then save again.' }
        : { conflict: false, message: err.message || 'Save failed. Your input is kept; try again.' });
    } finally { setSaving(false); }
  }

  const discard = () => { setForm(baseline); setError(null); };

  const modeBtn = (m: Mode, label: string) => (
    <button
      type="button" role="radio" aria-checked={form.mode === m} disabled={readOnly}
      onClick={() => pickMode(m)} data-testid={`radio-responsible-${m}`}
      className={`flex-1 px-2 py-1 text-[12px] font-semibold rounded-[4px] transition-colors ${form.mode === m ? 'bg-[hsl(var(--sidebar))] text-[hsl(var(--sidebar-foreground))]' : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'}`}
    >{label}</button>
  );

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); void save(); }}
      className="space-y-3" aria-label="Quick case update" data-testid="form-quick-update"
    >
      <div>
        <div className="flex items-baseline justify-between">
          <span className="td-label" id={`resp-${caseData.id}`}>Responsible</span>
          <span className="text-[11px] text-[hsl(var(--muted-foreground))] truncate ml-2" data-testid="text-current-assignee">now: {serverLabel}</span>
        </div>
        <div role="radiogroup" aria-labelledby={`resp-${caseData.id}`} className="mt-1 flex gap-0.5 rounded-[5px] bg-[hsl(var(--muted))] p-0.5 border border-[hsl(var(--border))]">
          {modeBtn('person', 'Agent')}
          {modeBtn('customer', 'Customer')}
          {modeBtn('unassigned', 'Unassigned')}
        </div>
        {form.mode === 'person' && (
          <select
            aria-label="Responsible agent" className="td-input mt-1.5" disabled={readOnly}
            value={form.person} onChange={(e) => set({ person: e.target.value })} data-testid="select-responsible-person"
          >
            <option value="">Choose agent…</option>
            {people.map((p) => <option key={p.value} value={p.value}>{p.name}</option>)}
          </select>
        )}
        {form.mode === 'customer' && (
          <p className="mt-1.5 text-[11.5px] leading-snug text-[hsl(var(--muted-foreground))]" data-testid="text-customer-responsible">
            Saved as “{CUSTOMER_MARKER}”{customerName ? <> · contact <span className="font-medium text-[hsl(var(--foreground))]">{customerName}</span></> : null}. A matching customer reply hands the case back to its owner.
          </p>
        )}
        {form.mode === 'legacy' && (
          <p className="mt-1.5 text-[11.5px] leading-snug text-[hsl(var(--muted-foreground))]" data-testid="text-legacy-assignee">
            Currently “{form.raw}” (not in the approved list). Kept as-is unless you choose Agent, Customer or Unassigned.
          </p>
        )}
      </div>

      <div>
        <label className="td-label" htmlFor={`due-${caseData.id}`}>Next action by</label>
        <input
          id={`due-${caseData.id}`} type="datetime-local" className="td-input mt-1 font-mono text-[12px]" disabled={readOnly}
          value={form.due} onChange={(e) => set({ due: e.target.value })} data-testid="input-next-action-by"
        />
        {caseData.nextActionBy && !baseline.due && (
          <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">Stored as “{caseData.nextActionBy}” — kept unless you pick a new date.</p>
        )}
        {!readOnly && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {[
              ['+4 h', () => hoursFromNowLocal(4)],
              ['Tomorrow 09:00', () => tomorrowAtLocal(9)],
              ['+48 h', () => hoursFromNowLocal(48)],
              ['+1 week', () => hoursFromNowLocal(168)],
            ].map(([label, fn]) => (
              <button key={label as string} type="button" className="td-chip hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--accent-foreground))]"
                onClick={() => set({ due: (fn as () => string)() })} data-testid={`button-due-${(label as string).replace(/\W+/g, '')}`}>
                {label as string}
              </button>
            ))}
            {form.due && (
              <button type="button" className="td-chip" onClick={() => set({ due: '' })} data-testid="button-due-clear">Clear</button>
            )}
          </div>
        )}
      </div>

      <div>
        <label className="td-label" htmlFor={`note-${caseData.id}`}>Case note <span className="normal-case tracking-normal font-normal">(optional)</span></label>
        <textarea
          id={`note-${caseData.id}`} rows={2} className="td-input mt-1 resize-y min-h-[52px] leading-snug" disabled={readOnly}
          placeholder="What changed, what you're waiting on…" maxLength={4000}
          value={form.note} onChange={(e) => set({ note: e.target.value })} data-testid="input-case-note"
        />
      </div>

      {error && (
        <div role="alert" className={`flex gap-2 rounded-[5px] border p-2 text-[12px] leading-snug ${error.conflict ? 'border-[hsl(33_90%_70%)] bg-[hsl(40_100%_95%)] text-[hsl(28_80%_25%)]' : 'border-[hsl(var(--destructive)/.4)] bg-[hsl(var(--destructive)/.07)] text-[hsl(var(--destructive))]'}`} data-testid="status-quick-update-error">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden />
          <div>
            {error.message}
            {error.conflict && (
              <div className="mt-1 text-[11px] opacity-80">Current: {serverLabel}{caseData.nextActionBy ? ` · due ${parseCaseTimestamp(caseData.nextActionBy)?.toLocaleString() ?? caseData.nextActionBy}` : ''}</div>
            )}
          </div>
        </div>
      )}

      {!readOnly && (
        <div className="flex items-center gap-2">
          <button type="submit" className="td-btn td-btn-primary flex-1" disabled={!dirty || invalid || saving} data-testid="button-save-quick-update">
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            {saving ? 'Saving…' : 'Save update'}
          </button>
          {dirty && !saving && (
            <button type="button" className="td-btn td-btn-ghost" onClick={discard} aria-label="Discard changes" data-testid="button-discard-quick-update">
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      )}
      <div aria-live="polite" className="min-h-[1px]">
        {savedAt && !dirty && (
          <p className="td-rise flex items-center gap-1 text-[11.5px] font-medium text-[hsl(147_55%_32%)]" data-testid="status-quick-update-saved">
            <Check className="h-3.5 w-3.5" aria-hidden /> {saveSuccessLabel} at {savedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </p>
        )}
      </div>
    </form>
  );
}
