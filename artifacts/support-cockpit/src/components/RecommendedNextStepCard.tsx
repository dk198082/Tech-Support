import { useEffect, useRef, useState } from "react";
import { Zap, Sparkles, Pencil, Check } from "lucide-react";
import { SummaryCard } from "./SummaryCard";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetCaseNextStep,
  getGetCaseNextStepQueryKey,
  useSuggestCaseNextStep,
  useSaveCaseNextStep,
} from "@workspace/api-client-react";

const MAX_TEXT = 4000;

interface Props {
  collapsible?: boolean;
  caseId: string;
  isClosed?: boolean;
  fallbackText: string;
}

interface Draft {
  text: string;
  sourceIds: string[];
  titles: string[];
  baseRevision: number | null;
  kind: "ai" | "edit";
}

function errMessage(e: unknown, fallback: string): string {
  const detail = (e as { data?: { error?: unknown } })?.data?.error;
  if (typeof detail === "string") return detail;
  return e instanceof Error && e.message ? e.message : fallback;
}

export function RecommendedNextStepCard({ caseId, isClosed, fallbackText, collapsible }: Props) {
  const queryClient = useQueryClient();
  const query = useGetCaseNextStep(caseId, {
    query: { queryKey: getGetCaseNextStepQueryKey(caseId), refetchInterval: 30_000, retry: false },
  });
  const suggest = useSuggestCaseNextStep();
  const save = useSaveCaseNextStep();
  const saved = query.data?.recommendation ?? null;

  const [draft, setDraft] = useState<Draft | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Bumped on every edit, cancel or draft start; late AI responses compare against it.
  const fieldRev = useRef(0);
  const caseRef = useRef(caseId);
  caseRef.current = caseId;
  const initialAttempt = useRef(false);

  async function generate(refresh = false) {
    if (isClosed || generating || saving) return;
    if (refresh && draft && !window.confirm("Replace your current unsaved proposal with a regenerated next step?")) return;
    const startCase = caseId;
    const startRev = ++fieldRev.current;
    const baseRevision = saved?.revision ?? null;
    setGenerating(true); setError(null); setNotice(null); setConflict(false);
    try {
      const res = await suggest.mutateAsync({ caseId: startCase, data: { refresh } });
      if (caseRef.current !== startCase || fieldRev.current !== startRev) {
        setNotice("A newer edit was kept; the AI proposal was discarded.");
        return;
      }
      setDraft({ text: res.text.slice(0, MAX_TEXT), sourceIds: res.sources.map(s => s.id), titles: res.sources.map(s => s.title), baseRevision, kind: "ai" });
    } catch (e) {
      if (caseRef.current === startCase && fieldRev.current === startRev) setError(errMessage(e, "AI is unavailable right now. No next step was saved."));
    } finally {
      if (caseRef.current === startCase) setGenerating(false);
    }
  }

  useEffect(() => {
    if (initialAttempt.current || isClosed || query.isLoading || query.isError || !query.data) return;
    initialAttempt.current = true;
    if (!saved && !draft) void generate(false);
  }, [caseId, isClosed, query.isLoading, query.isError, query.data, saved, draft]);

  function editSaved() {
    if (!saved || isClosed) return;
    fieldRev.current++;
    setNotice(null); setError(null); setConflict(false);
    setDraft({
      text: saved.text,
      sourceIds: saved.sources.map(s => s.id),
      titles: saved.sources.map(s => s.title),
      baseRevision: saved.revision,
      kind: "edit",
    });
  }

  function cancel() {
    fieldRev.current++;
    setDraft(null); setError(null); setConflict(false);
  }

  async function approve() {
    if (!draft || isClosed || saving) return;
    const text = draft.text.trim();
    if (!text || text.length > MAX_TEXT) return;
    const startCase = caseId;
    setSaving(true); setError(null); setConflict(false);
    try {
      const res = await save.mutateAsync({
        caseId: startCase,
        data: { text, sourceIds: draft.sourceIds, expectedRevision: draft.baseRevision },
      });
      queryClient.setQueryData(getGetCaseNextStepQueryKey(startCase), { recommendation: res });
      if (caseRef.current === startCase) { fieldRev.current++; setDraft(null); }
    } catch (e) {
      if (caseRef.current !== startCase) return;
      if ((e as { status?: number })?.status === 409) {
        setConflict(true);
        setError(errMessage(e, "The case or saved next step changed."));
      }
      else setError(errMessage(e, "Could not save the next step. Please try again."));
    } finally {
      if (caseRef.current === startCase) setSaving(false);
    }
  }

  async function reloadLatest() {
    const res = await query.refetch();
    if (res.isError) {
      setError(errMessage(res.error, "Could not reload the latest next step. Your draft is unchanged."));
      return;
    }
    const latest = res.data?.recommendation ?? null;
    // Keep the agent's text; only rebase it onto the latest saved revision.
    setDraft(d => (d ? { ...d, baseRevision: latest?.revision ?? null } : d));
    setConflict(false);
    setNotice("Latest saved version loaded. Your draft is unchanged; review it before saving over it.");
  }

  const over = draft ? draft.text.length > MAX_TEXT : false;
  const canSave = !!draft && !!draft.text.trim() && !over && !saving && !isClosed && !conflict;
  const btn = "inline-flex items-center gap-1 rounded-md border border-[#C8D4E8] bg-white px-2 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-60";

  return (
    <SummaryCard collapsible={collapsible} className="rounded-lg border border-[#cbdafa] bg-white p-4 shadow-[0_1px_2px_rgba(19,45,92,.03)]" aria-label="Recommended next step" data-testid="card-recommended-next-step" heading={
      <h3 className="mb-1.5 flex items-center justify-between gap-2 text-sm font-semibold text-primary">
        <Zap className="h-4 w-4" />Recommended next step
        {saved && !isClosed && !draft && (
          <button type="button" onClick={editSaved} aria-label="Edit saved next step" data-testid="btn-edit-next-step" className="ml-auto rounded p-1 text-primary/75 transition-colors hover:bg-primary/10 hover:text-primary focus:outline-none focus:ring-2 focus:ring-primary/30">
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </h3>}>

      {query.isLoading ? (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="next-step-loading">Loading next step…</p>
      ) : query.isError && !saved ? (
        <div className="mt-3 text-sm text-destructive" role="alert" data-testid="next-step-load-error">
          Could not load the saved next step.{" "}
          <button type="button" className="font-bold underline" onClick={() => void query.refetch()} data-testid="btn-retry-next-step">Retry</button>
        </div>
      ) : saved ? (
        <div className="mt-3" data-testid="next-step-saved">
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/80" data-testid="text-next-step-saved">{saved.text}</p>
          {saved.sources.length > 0 && (
            <p className="mt-1.5 text-xs text-muted-foreground" data-testid="text-next-step-sources">
              Sources: {saved.sources.map(s => s.title).join(", ")}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-3 text-sm leading-relaxed text-foreground/80" data-testid="text-next-step-fallback">{fallbackText}</p>
      )}

      {isClosed && <p className="mt-3 text-[11px] font-medium text-muted-foreground" data-testid="next-step-readonly">Closed cases are read-only.</p>}

      {!isClosed && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} onClick={() => void generate(true)} disabled={saving || generating || query.isLoading || query.isError} data-testid="btn-generate-next-step">
              <Sparkles className="h-3.5 w-3.5" /> {generating ? "Generating…" : "Regenerate with AI"}
            </button>
          </div>
        </div>
      )}

      {draft && !isClosed && (
        <div className="mt-3 space-y-2 rounded-md border border-[#cbdafa] bg-white p-2.5" data-testid="next-step-draft">
          <div className="text-xs font-semibold uppercase tracking-wide text-primary">
            {draft.kind === "ai" ? "Suggested Resolution proposal (not saved)" : "Editing saved text (not saved)"}
          </div>
          <textarea
            value={draft.text}
            disabled={saving}
            rows={5}
            aria-label="Next step text"
            data-testid="input-next-step"
            onChange={e => { fieldRev.current++; const v = e.target.value; setDraft(d => (d ? { ...d, text: v } : d)); }}
            className="w-full resize-y rounded-md border border-primary bg-white px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          <div className={`text-xs ${over ? "font-bold text-destructive" : "text-muted-foreground"}`} data-testid="text-next-step-count">{draft.text.length}/{MAX_TEXT}</div>
          <p className="text-xs text-muted-foreground" data-testid="text-next-step-draft-sources">Sources: {draft.titles.length ? draft.titles.join(", ") : "Case information and Suggested Resolution"}</p>
          <div className="flex justify-end gap-1.5">
            <button type="button" className={btn} onClick={cancel} disabled={saving} data-testid="btn-cancel-next-step">
              {draft.kind === "ai" ? "Reject" : "Cancel"}
            </button>
            <button type="button" className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-xs font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60" onClick={() => void approve()} disabled={!canSave} data-testid="btn-approve-next-step">
              <Check className="h-3.5 w-3.5" /> {saving ? "Saving…" : "Approve & save"}
            </button>
          </div>
        </div>
      )}

      {conflict && (
        <div role="alert" className="mt-2 text-sm font-medium text-destructive" data-testid="next-step-conflict">
          The case or saved next step has changed. Your draft is still here.{" "}
          <button type="button" className="font-bold underline" onClick={() => void reloadLatest()} data-testid="btn-reload-next-step">Reload latest</button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm font-medium text-destructive" data-testid="next-step-error">{error}</p>}
      {notice && <p role="status" className="mt-2 text-sm text-muted-foreground" data-testid="next-step-notice">{notice}</p>}
    </SummaryCard>
  );
}
