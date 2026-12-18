import { useState, useEffect, type ComponentType, type ReactNode } from "react";
import { useGetCaseLatestUpdateSource } from "@workspace/api-client-react";
import { LatestUpdateSource } from "@workspace/case-companion-ui";
import { Sparkles, FileText, Pencil, Check } from "lucide-react";
import { Case, CaseFieldEdits, EmailComposeAction, EmailMessage, ResolutionData, ResolutionDraft } from "../lib/types";
import { RecommendedNextStepCard } from "./RecommendedNextStepCard";
import { OverviewEmailChain } from "./OverviewEmailChain";
import { SummaryCard } from "./SummaryCard";
import { isOutlookWorkspace } from "../lib/outlook-workspace";

interface Props {
  caseData: Case;
  fieldEdits: CaseFieldEdits;
  onSummarySave: (field: "aiSummary" | "latestUpdate", value: string) => Promise<void>;
  resolutionDraft?: ResolutionDraft | null;
  confirmedResolution?: ResolutionData | null;
  onResolutionDraftSave?: (draft: { summary: string; steps: string[]; expectedRevision: number | null }) => Promise<void>;
  isClosed?: boolean;
  onFindInKb?: () => void;
  emailMessages?: EmailMessage[];
  emailMessagesLoading?: boolean;
  emailMessagesError?: boolean;
  onRetryEmailMessages?: () => void;
  onEmailComposeAction?: (action: EmailComposeAction, message: EmailMessage, thread: EmailMessage[]) => void;
}

function EditableSummaryCard({
  label,
  icon: Icon,
  value,
  onSave,
  testId,
  draftBadge = false,
  sourceDetails,
  collapsible = false,
}: {
  label: string;
  icon: ComponentType<{ className?: string }>;
  value: string;
  onSave: (value: string) => Promise<void>;
  testId: string;
  draftBadge?: boolean;
  sourceDetails?: ReactNode;
  collapsible?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setDraft(value);
    setEditing(false);
    setSaveError(null);
  }, [value]);

  async function save() {
    setSaveError(null);
    setIsSaving(true);
    try {
      await onSave(draft);
      setEditing(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save this change. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  function cancel() {
    setDraft(value);
    setSaveError(null);
    setEditing(false);
  }

  return (
    <SummaryCard as="div" collapsible={collapsible} className="rounded-lg border border-[#cbdafa] bg-white p-4 shadow-[0_1px_2px_rgba(19,45,92,.03)]" data-testid={`card-${testId}`} heading={
      <div className="mb-1.5 flex items-center justify-between gap-2 text-sm font-semibold text-primary">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4" />
          {label}
          {draftBadge && <span className="rounded bg-[#edf3ff] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide">AI draft</span>}
        </div>
        {!editing && (
          <button
            type="button"
            onClick={() => {
              setDraft(value);
              setSaveError(null);
              setEditing(true);
            }}
            data-testid={`btn-edit-${testId}`}
            aria-label={`Edit ${label}`}
            className="rounded p-1 text-primary/75 transition-colors hover:bg-primary/10 hover:text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      }>
      {editing && draft !== value
        ? sourceDetails && <p className="mt-2 text-xs text-muted-foreground">Unsaved edit. Source details apply only to the saved update.</p>
        : sourceDetails}
      {editing ? (
        <div className="space-y-2">
          <textarea
            autoFocus
            value={draft}
            onChange={event => setDraft(event.target.value)}
            data-testid={`input-${testId}`}
            aria-label={label}
            rows={4}
            className="w-full resize-y rounded-md border border-primary bg-white px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {saveError && <p role="alert" className="text-xs font-medium text-destructive">{saveError}</p>}
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={cancel}
              disabled={isSaving}
              data-testid={`btn-cancel-${testId}`}
              className="rounded-md border border-[#C8D4E8] px-2 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={isSaving}
              data-testid={`btn-save-${testId}`}
              className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-xs font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Check className="h-3.5 w-3.5" />
              {isSaving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      ) : (
        <p className="text-sm leading-relaxed text-foreground/80" data-testid={`text-${testId}`}>
          {value || <span className="italic text-muted-foreground">{label.includes("Summary") ? "No summary available" : "No updates yet"}</span>}
        </p>
      )}
    </SummaryCard>
  );
}

function stripEmailMarkup(body: string): string {
  return body
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function firstTwoSentences(body: string): string {
  const clean = stripEmailMarkup(body);
  if (!clean) return "";
  const sentences = clean.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [clean];
  const summary = sentences.slice(0, 2).join(" ").trim();
  return summary.length > 360 ? `${summary.slice(0, 357).trimEnd()}…` : summary;
}

export function SummaryTab({ caseData, fieldEdits, onSummarySave, latestEmail, latestUpdate, resolutionDraft, confirmedResolution, onResolutionDraftSave, isClosed, onFindInKb, emailMessages, emailMessagesLoading, emailMessagesError, onRetryEmailMessages, onEmailComposeAction }: Props & { latestEmail?: EmailMessage; latestUpdate?: string }) {
  // Latest update: LLM summary of the most recent email, or a plain-text
  // fallback extracted from the email body when AI is not configured.
  const aiSummary = fieldEdits.aiSummary ?? caseData.aiSummary;
  const latestUpdateText = fieldEdits.latestUpdate ?? (
    latestUpdate?.trim() ||
    (latestEmail ? firstTwoSentences(latestEmail.body) : "")
  );
  const recommendedStep = "No approved next step has been saved yet.";
  const source = useGetCaseLatestUpdateSource(caseData.id, { query: {
    queryKey: ["latest-update-source", caseData.id, latestUpdateText],
    enabled: Boolean(latestUpdateText.trim()), refetchInterval: 30_000, staleTime: 0,
  } });

  return (
    <div className="td-overview space-y-3 bg-[#fbfcfe] p-4 sm:p-5">
      <div className="td-summary-grid grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 290px), 1fr))" }}>
        <EditableSummaryCard
          label="Case summary"
          icon={Sparkles}
          value={aiSummary}
          onSave={value => onSummarySave("aiSummary", value)}
          testId="ai-summary"
          draftBadge
        />
        <RecommendedNextStepCard
          key={caseData.id}
          collapsible={isOutlookWorkspace()}
          caseId={caseData.id}
          isClosed={isClosed}
          fallbackText={recommendedStep}
        />
      </div>
      <div className="td-summary-grid grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 290px), 1fr))" }}>
        <EditableSummaryCard
          label="Latest Updates"
          key={`latest-updates-${caseData.id}`}
          collapsible={isOutlookWorkspace()}
          icon={FileText}
          value={latestUpdateText}
          onSave={value => onSummarySave("latestUpdate", value)}
          testId="latest-updates"
          sourceDetails={<LatestUpdateSource text={latestUpdateText} source={source.data} loading={source.isFetching} error={source.isError} />}
        />
        <ResolutionDraftCard
          key={caseData.id}
          collapsible={isOutlookWorkspace()}
          draft={resolutionDraft}
          confirmedResolution={confirmedResolution}
          onSave={onResolutionDraftSave}
          isClosed={isClosed}
        />
      </div>
      <OverviewEmailChain
        key={caseData.id}
        collapsible={isOutlookWorkspace()}
        caseId={caseData.id}
        messages={emailMessages ?? (latestEmail ? [latestEmail] : [])}
        loading={emailMessagesLoading}
        error={emailMessagesError}
        onRetry={onRetryEmailMessages}
        onComposeAction={onEmailComposeAction}
      />
    </div>
  );
}

function ResolutionDraftCard({ draft, confirmedResolution, onSave, isClosed, collapsible }: {
  collapsible?: boolean;
  draft?: ResolutionDraft | null;
  confirmedResolution?: ResolutionData | null;
  onSave?: Props["onResolutionDraftSave"];
  isClosed?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setSummary(draft?.summary ?? confirmedResolution?.summary ?? "");
    setEditing(false);
    setError(null);
  }, [draft, confirmedResolution]);
  async function save() {
    if (!onSave) return;
    setSaving(true); setError(null);
    try {
      await onSave({
        summary,
        steps: draft?.steps ?? confirmedResolution?.steps.map(step => step.text) ?? [],
        expectedRevision: draft?.revision ?? null,
      });
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save this draft.");
    } finally { setSaving(false); }
  }
  return (
    <SummaryCard as="div" collapsible={collapsible} className="rounded-lg border border-[#B8C7E6] bg-[#F1F5FF] p-3" data-testid="card-resolution-draft" heading={
      <div className="mb-1.5 flex items-center justify-between gap-2 text-sm font-semibold text-primary">
        <span className="flex items-center gap-2"><Sparkles className="h-4 w-4" /> Resolution Summary (Drafted by AI)</span>
        {!editing && !isClosed && <button type="button" onClick={() => setEditing(true)} data-testid="btn-edit-resolution-draft" className="rounded p-1 hover:bg-primary/10"><Pencil className="h-3.5 w-3.5" /></button>}
      </div>}>
      {!draft && !confirmedResolution && !editing ? <p className="text-sm italic text-muted-foreground">No resolution summary yet.</p> : editing ? (
        <div className="space-y-2">
          <textarea value={summary} onChange={e => setSummary(e.target.value)} rows={3} className="w-full rounded-md border border-primary bg-white px-2 py-1.5 text-sm" data-testid="input-resolution-draft-summary" />
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditing(false)} disabled={saving} className="text-xs">Cancel</button><button type="button" onClick={() => void save()} disabled={saving} className="rounded bg-primary px-2 py-1 text-xs font-semibold text-white">{saving ? "Saving…" : "Save"}</button></div>
        </div>
      ) : (
        <div className="space-y-1 text-sm text-foreground/80"><p>{summary || <span className="italic text-muted-foreground">No summary</span>}</p>{isClosed && <p className="text-xs font-medium text-muted-foreground">Closed cases are read-only.</p>}</div>
      )}
    </SummaryCard>
  );
}
