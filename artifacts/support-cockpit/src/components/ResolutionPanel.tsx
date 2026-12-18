import { useState, useEffect, useCallback, useRef } from "react";
import { motion } from "framer-motion";
import { X, Plus, Trash2, AlertTriangle, Clock, Sparkles, Loader2 } from "lucide-react";
import { Switch } from "./ui/switch";
import { Label } from "./ui/label";
import { Case, ResolutionData, ResolutionDraft, ResolutionStep, ResolutionType, RootCause } from "../lib/types";
import { useGetCaseResolutionEmailPreview, getGetCaseResolutionEmailPreviewQueryKey } from "@workspace/api-client-react";

export type ConfirmedResolutionData = ResolutionData & {
  resolutionEmailAcknowledgment?: { previewToken: string; acknowledged: true };
};

const ROOT_CAUSES: RootCause[] = ["Hardware", "Software", "Configuration", "User Error", "Unknown"];

interface Props {
  caseData: Case;
  prefill?: Partial<ResolutionData>;
  onConfirm: (data: ConfirmedResolutionData) => void | Promise<void>;
  onClose: () => void;
  persistedDraft?: ResolutionDraft | null;
  onDraftChange?: (draft: ResolutionDraft) => void;
  readOnly?: boolean;
  /** Reuse the actual form in an Office dialog without an overlay/backdrop. */
  embedded?: boolean;
}

function ts() {
  return new Date().toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
}

export function ResolutionPanel({ caseData, prefill, onConfirm, onClose, persistedDraft, onDraftChange, readOnly = false, embedded = false }: Props) {
  const [resType, setResType]   = useState<ResolutionType>(prefill?.type ?? "confirmed");
  const [rootCause, setRootCause] = useState<RootCause>(prefill?.rootCause ?? "Hardware");
  const [summary, setSummary]   = useState(prefill?.summary ?? "");
  const [steps, setSteps]       = useState<ResolutionStep[]>(prefill?.steps ?? []);
  const [saveKB, setSaveKB]     = useState(prefill?.saveToKB ?? true);
  const [sendEmail, setSendEmail] = useState(prefill?.sendEmail ?? true);
  const [acknowledgedPreview, setAcknowledgedPreview] = useState<string | null>(null);
  const previewQuery = useGetCaseResolutionEmailPreview(caseData.id, {
    query: {
      queryKey: getGetCaseResolutionEmailPreviewQueryKey(caseData.id),
      enabled: sendEmail && !readOnly,
      staleTime: 0,
      refetchOnMount: "always",
      retry: false,
    },
  });
  const preview = sendEmail && !previewQuery.isFetching && !previewQuery.isError ? previewQuery.data : undefined;
  const previewIdentity = preview?.previewToken && preview.toEmail
    ? JSON.stringify([preview.previewToken, preview.toEmail, preview.toName, preview.fromEmail, preview.subject, preview.body])
    : null;
  const emailReady = !sendEmail || Boolean(previewIdentity && acknowledgedPreview === previewIdentity);
  const [submitted, setSubmitted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [draftState, setDraftState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [draftError, setDraftError] = useState("");
  const [unavailableSources, setUnavailableSources] = useState<string[]>([]);
  const editedSummary = useRef(Boolean(prefill?.summary));
  const editedSteps = useRef(Boolean(prefill?.steps?.length));
  const draftController = useRef<AbortController | null>(null);
  const revisionRef = useRef<number | null>(persistedDraft?.revision ?? null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const editVersionRef = useRef(0);
  const saveQueue = useRef(Promise.resolve());
  const hasPrefill = Boolean(prefill?.summary || prefill?.steps?.length);

  const requestDraft = useCallback(async (replace = false) => {
    draftController.current?.abort();
    const controller = new AbortController();
    const versionAtRequest = editVersionRef.current;
    draftController.current = controller;
    setDraftState("loading");
    setDraftError("");
    setUnavailableSources([]);
    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(caseData.id)}/resolution-draft`, {
        method: "POST",
        ...(replace ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh: true, expectedRevision: revisionRef.current }) } : {}),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(response.status === 409 ? "Draft changed elsewhere or this case is Closed. Reopen this panel to review the latest draft." : "AI draft is unavailable right now.");
      const draft: unknown = await response.json();
      if (
        !draft || typeof draft !== "object" ||
        !("summary" in draft) || typeof draft.summary !== "string" ||
        !("steps" in draft) || !Array.isArray(draft.steps) ||
        !draft.steps.every((step: unknown) => typeof step === "string")
      ) throw new Error("AI returned an invalid draft.");
      if (controller.signal.aborted) return;
      revisionRef.current = typeof (draft as { revision?: unknown }).revision === "number" ? Number((draft as unknown as { revision: number }).revision) : revisionRef.current;
      onDraftChange?.(draft as ResolutionDraft);
      setUnavailableSources(
        "unavailableSources" in draft && Array.isArray(draft.unavailableSources)
          ? draft.unavailableSources.filter((source: unknown): source is string => typeof source === "string")
          : [],
      );
      const canReplace = replace && versionAtRequest === editVersionRef.current;
      if (canReplace || !editedSummary.current) setSummary(draft.summary);
      if (canReplace || !editedSteps.current) {
        setSteps(draft.steps.map((text: string, index: number) => ({
          id: `ai-step-${index}`,
          text,
        })));
      }
      setDraftState("ready");
    } catch (error) {
      if (controller.signal.aborted) return;
      setDraftError(error instanceof Error ? error.message : "AI draft is unavailable right now.");
      setDraftState("error");
    }
  }, [caseData.id, onDraftChange]);

  useEffect(() => {
    if (!hasPrefill) void requestDraft();
    return () => draftController.current?.abort();
  }, [caseData.id, hasPrefill, requestDraft]);

  // Apply prefill when it changes (KB "Use This Solution")
  useEffect(() => {
    if (!prefill) return;
    if (prefill.type)     setResType(prefill.type);
    if (prefill.rootCause) setRootCause(prefill.rootCause);
    if (prefill.summary)  { editedSummary.current = true; dirtyRef.current = true; editVersionRef.current += 1; setSummary(prefill.summary); }
    if (prefill.steps)    { editedSteps.current = true; dirtyRef.current = true; editVersionRef.current += 1; setSteps(prefill.steps); }
  }, [prefill]);

  const persistDraft = useCallback((snapshot: { summary: string; steps: string[]; version?: number }) => {
    const operation = saveQueue.current.catch(() => undefined).then(async () => {
      const response = await fetch(`/api/cases/${encodeURIComponent(caseData.id)}/resolution-draft`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...snapshot, expectedRevision: revisionRef.current }),
      });
      if (!response.ok) throw new Error(response.status === 409 ? "Draft changed elsewhere. Your edits were kept here." : "Draft could not be saved.");
      const next = await response.json() as ResolutionDraft;
      revisionRef.current = next.revision;
      const savedVersion = snapshot.version ?? editVersionRef.current;
      if (editVersionRef.current === savedVersion) dirtyRef.current = false;
      onDraftChange?.(next);
    });
    saveQueue.current = operation.catch(() => undefined);
    return operation;
  }, [caseData.id, onDraftChange]);

  // Persist manual edits without waiting for the final resolution confirmation.
  useEffect(() => {
    if (readOnly || draftState !== "ready" || !onDraftChange || !dirtyRef.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      persistDraft({ summary, steps: steps.map(step => step.text), version: editVersionRef.current }).catch(error => {
        setDraftError(error instanceof Error ? error.message : "Draft could not be saved.");
        setDraftState("error");
      });
    }, 600);
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [summary, steps, readOnly, draftState, persistDraft]);

  const summaryValid = summary.trim().length >= 50;
  const showSummaryWarn = submitted && !summaryValid;

  function addStep() {
    dirtyRef.current = true;
    editVersionRef.current += 1;
    editedSteps.current = true;
    setSteps(prev => [...prev, { id: `step-${Date.now()}`, text: "" }]);
  }
  function updateStep(id: string, text: string) {
    dirtyRef.current = true;
    editVersionRef.current += 1;
    setSteps(prev => prev.map(s => s.id === id ? { ...s, text } : s));
  }
  async function refreshDraft() {
    if (!window.confirm("Replace your current draft with a newly generated AI draft?")) return;
    if (dirtyRef.current) {
      try {
        await persistDraft({ summary, steps: steps.map(step => step.text), version: editVersionRef.current });
      } catch (error) {
        setDraftError(error instanceof Error ? error.message : "Draft could not be saved.");
        setDraftState("error");
        return;
      }
    }
    void requestDraft(true);
  }
  function removeStep(id: string) {
    dirtyRef.current = true;
    editVersionRef.current += 1;
    editedSteps.current = true;
    setSteps(prev => prev.filter(s => s.id !== id));
  }

  async function handleConfirm() {
    setSubmitted(true);
    if (!summaryValid || confirming || !emailReady || (sendEmail && (previewQuery.isFetching || !previewIdentity))) return;
    setConfirming(true);
    setConfirmError("");
    try {
      if (dirtyRef.current && !readOnly) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        await persistDraft({ summary, steps: steps.map(step => step.text), version: editVersionRef.current });
      }
      await onConfirm({
        type: resType,
        rootCause,
        summary: summary.trim(),
        steps: steps.filter(s => s.text.trim()),
        saveToKB: saveKB,
        sendEmail,
        confirmedAt: ts(),
        ...(sendEmail && preview?.previewToken ? { resolutionEmailAcknowledgment: { previewToken: preview.previewToken, acknowledged: true as const } } : {}),
      });
    } catch {
      setConfirmError("Resolution could not be saved. Your edits are still here; please try again.");
    } finally {
      setConfirming(false);
    }
  }

  async function closePanel() {
    if (readOnly || !onDraftChange || !dirtyRef.current) {
      onClose();
      return;
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    try {
      await persistDraft({ summary, steps: steps.map(step => step.text), version: editVersionRef.current });
      onClose();
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : "Draft could not be saved.");
      setDraftState("error");
    }
  }

  return (
    <>
      {/* Backdrop */}
      {!embedded && <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
        className="absolute inset-0 bg-black/25 z-30"
         onClick={() => { if (!confirming) void closePanel(); }}
        data-testid="resolution-backdrop"
      />}

      {/* Panel */}
      <motion.div
        initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }}
        transition={{ type: "spring", damping: 28, stiffness: 240 }}
         className={embedded ? "relative w-full min-h-[700px] bg-white flex flex-col" : "absolute right-0 top-0 bottom-0 w-full max-w-[640px] bg-white z-40 flex flex-col shadow-2xl"}
        data-testid="panel-resolution"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5E5EA] flex items-center justify-between shrink-0 bg-[#F8F9FA]">
          <div>
            <h2 className="font-bold text-base text-foreground">Resolve Case</h2>
            <span className="text-xs text-muted-foreground">{caseData.id} · {caseData.title}</span>
          </div>
            <button onClick={() => void closePanel()} disabled={confirming} className="text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40" data-testid="btn-close-resolution">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body */}
         <div className="flex-1 overflow-y-auto p-4 sm:p-5">
           <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))]">
           <div className="min-w-0 space-y-5">
          {/* Resolution Type */}
          <div>
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">Resolution Type</Label>
            <div className="flex gap-2">
              <button
                onClick={() => setResType("confirmed")}
                data-testid="btn-res-type-confirmed"
                className={`flex-1 h-9 rounded-full text-xs font-semibold border transition-colors ${
                  resType === "confirmed" ? "bg-[#34C759] text-white border-[#34C759]" : "border-[#E5E5EA] text-muted-foreground hover:border-[#34C759] hover:text-[#34C759]"
                }`}
              >
                 Resolved: Confirmed
              </button>
              <button
                onClick={() => setResType("no_response")}
                data-testid="btn-res-type-no-response"
                className={`flex-1 h-9 rounded-full text-xs font-semibold border transition-colors ${
                  resType === "no_response" ? "bg-[#FF9500] text-white border-[#FF9500]" : "border-[#E5E5EA] text-muted-foreground hover:border-[#FF9500] hover:text-[#FF9500]"
                }`}
              >
                 Resolved: No Response
              </button>
            </div>
          </div>

          {/* Root Cause */}
          <div>
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">Root Cause Category</Label>
            <select
              value={rootCause}
              onChange={e => setRootCause(e.target.value as RootCause)}
              data-testid="select-root-cause"
              className="w-full h-9 px-3 rounded-md border border-[#E5E5EA] text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {ROOT_CAUSES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>

          <div aria-live="polite" className="text-xs">
            {draftState === "loading" && (
               <p className="flex items-center gap-2 text-primary" data-testid="resolution-draft-loading">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Drafting resolution from case information…
              </p>
            )}
            {draftState === "ready" && (
              <div data-testid="resolution-draft-ready">
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5" /> AI draft ready. Review and edit both fields before confirming.
                </p>
                <p className="mt-1 text-muted-foreground">
                  Based on available case history and readable text files. Review original attachments and documents before confirming.
                </p>
                {!readOnly && <button type="button" className="mt-2 font-semibold text-primary underline" onClick={() => void refreshDraft()} data-testid="btn-refresh-resolution-draft">Refresh AI draft</button>}
                {unavailableSources.length > 0 && (
                  <p className="mt-1 text-[#9A5C00]" role="status">
                    Some sources were unavailable: {unavailableSources.join(", ")}. Check them before relying on this draft.
                  </p>
                )}
              </div>
            )}
            {draftState === "error" && (
              <div className="flex items-center gap-2 text-muted-foreground" data-testid="resolution-draft-error">
                <span>{draftError} You can enter the resolution yourself.</span>
                <button type="button" className="shrink-0 font-semibold text-primary underline" onClick={() => void requestDraft()}>
                  Try again
                </button>
              </div>
            )}
          </div>

          {/* Resolution Summary */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Resolution Summary <span className="text-destructive">*</span>
              </Label>
              <span className={`text-xs tabular-nums ${summaryValid ? "text-[#34C759]" : "text-muted-foreground"}`}>
                {summary.trim().length}/50 min
              </span>
            </div>
              <textarea
               disabled={readOnly}
              value={summary}
               onChange={e => { editedSummary.current = true; dirtyRef.current = true; editVersionRef.current += 1; setSummary(e.target.value); }}
              placeholder="Describe what caused the issue and how it was resolved…"
              data-testid="input-resolution-summary"
              rows={4}
              className={`w-full p-3 rounded-md border text-sm focus:outline-none focus:ring-2 resize-none transition-colors ${
                showSummaryWarn
                  ? "border-[#FF9500] bg-[#FFFBF0] focus:ring-[#FF9500]/30"
                  : "border-[#E5E5EA] focus:ring-primary/30"
              }`}
            />
            {showSummaryWarn && (
              <div className="flex items-start gap-1.5 mt-1.5" data-testid="warn-summary">
                <AlertTriangle className="w-3.5 h-3.5 text-[#FF9500] shrink-0 mt-0.5" />
                <p className="text-xs text-[#FF9500]">
                  A resolution summary helps the team learn from this case. Please add at least 50 characters.
                </p>
              </div>
            )}
          </div>

          {/* Solution Steps */}
          <div>
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block">Solution Steps</Label>
            <div className="space-y-2 mb-2">
              {steps.map((step, i) => (
                <div key={step.id} className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-[#E8EEFF] text-primary text-[10px] font-bold flex items-center justify-center shrink-0">
                    {i + 1}
                  </span>
                   <input
                    disabled={readOnly}
                    value={step.text}
                     onChange={e => { editedSteps.current = true; updateStep(step.id, e.target.value); }}
                    placeholder={`Step ${i + 1}…`}
                    data-testid={`input-step-${i + 1}`}
                    className="flex-1 h-8 px-2.5 text-sm border border-[#E5E5EA] rounded-md focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <button
                     onClick={() => removeStep(step.id)}
                     disabled={readOnly}
                    className="text-muted-foreground hover:text-destructive transition-colors"
                    data-testid={`btn-remove-step-${i + 1}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
             {!readOnly && <button
              onClick={addStep}
              data-testid="btn-add-step"
              className="flex items-center gap-1.5 text-xs font-semibold text-primary hover:bg-primary/10 px-2 py-1 rounded transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Add Step
             </button>}
          </div>

           {/* Toggles */}
           <div className="space-y-3 pt-4 border-t border-[#E5E5EA]">
            <div className="flex items-center justify-between">
              <Label className="text-sm font-medium cursor-pointer" htmlFor="toggle-kb">Save to Knowledge Base</Label>
               <Switch disabled={readOnly} id="toggle-kb" checked={saveKB} onCheckedChange={setSaveKB} data-testid="toggle-save-kb" />
            </div>
            <div className="flex items-center justify-between">
              <Label className="text-sm font-medium cursor-pointer" htmlFor="toggle-email">Send Resolution Email to Customer</Label>
                <Switch disabled={readOnly} id="toggle-email" checked={sendEmail} onCheckedChange={checked => { setAcknowledgedPreview(null); setSendEmail(checked); }} data-testid="toggle-send-email" />
            </div>
          </div>
           </div>
           <section className="min-w-0" aria-label="Customer email review" data-testid="resolution-email-section">
             <div className="rounded-xl border border-[#DCE4F0] bg-[#F8FAFE] overflow-hidden">
               <div className="px-4 py-3 border-b border-[#DCE4F0] flex items-center justify-between gap-3">
                 <div>
                   <h3 className="text-sm font-bold text-foreground">Customer email</h3>
                   <p className="text-xs text-muted-foreground">Review what the customer will receive.</p>
                 </div>
                 <span className="shrink-0 text-[10px] uppercase tracking-wider font-bold text-primary bg-[#E8EEFF] px-2 py-1 rounded-full">{sendEmail ? "Review required" : "Not requested"}</span>
               </div>
               {!sendEmail ? (
                 <p className="p-4 text-sm text-muted-foreground" data-testid="resolution-email-off">No email will be sent. Turn on the email option to review the message before confirming.</p>
               ) : previewQuery.isFetching || previewQuery.isPending ? (
                 <div className="p-4 space-y-3" data-testid="resolution-email-loading" role="status" aria-label="Loading customer email preview">
                   <div className="h-3 w-2/3 rounded bg-[#E1E8F3] animate-pulse" />
                   <div className="h-3 w-4/5 rounded bg-[#E1E8F3] animate-pulse" />
                   <div className="h-24 rounded bg-[#E1E8F3] animate-pulse" />
                 </div>
               ) : previewQuery.isError || !preview?.toEmail || !preview?.previewToken ? (
                 <div className="p-4 text-sm text-[#895300]" data-testid="resolution-email-unavailable" role="status">
                   <p className="font-semibold">Email preview unavailable</p>
                   <p className="mt-1">{preview?.unavailableReason || (previewQuery.isError ? "The preview could not be loaded. Try again before confirming with email." : "No customer recipient is available for this case. Confirm without email or update the case contact.")}</p>
                   {previewQuery.isError && <button type="button" data-testid="btn-retry-resolution-email-preview" onClick={() => { setAcknowledgedPreview(null); void previewQuery.refetch(); }} className="mt-3 font-semibold text-primary underline">Try again</button>}
                 </div>
               ) : (
                 <div className="p-4 space-y-3" data-testid="resolution-email-preview">
                   <dl className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-2 gap-y-2 text-sm">
                     <dt className="text-muted-foreground">From</dt><dd className="break-all" data-testid="resolution-email-from">{preview.fromEmail}</dd>
                     <dt className="text-muted-foreground">To</dt><dd className="break-all" data-testid="resolution-email-to">{preview.toName ? `${preview.toName} <${preview.toEmail}>` : preview.toEmail}</dd>
                     <dt className="text-muted-foreground">Subject</dt><dd className="font-semibold break-words" data-testid="resolution-email-subject">{preview.subject}</dd>
                   </dl>
                   <div className="border-t border-[#DCE4F0] pt-3 text-sm whitespace-pre-wrap break-words leading-relaxed text-foreground" data-testid="resolution-email-body">{preview.body}</div>
                   <p className="text-xs text-muted-foreground border-t border-[#DCE4F0] pt-3">Only this customer-facing message will be sent. Your internal resolution summary and steps stay in the case.</p>
                   <label className="flex items-start gap-2.5 rounded-lg border border-[#CDD9EB] bg-white p-3 cursor-pointer text-sm font-medium leading-snug">
                     <input type="checkbox" data-testid="checkbox-resolution-email-acknowledgment" checked={acknowledgedPreview === previewIdentity} onChange={event => setAcknowledgedPreview(event.target.checked ? previewIdentity : null)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#3478F6]" />
                     <span>I reviewed the recipient and message, and I approve sending this email when I confirm the resolution.</span>
                   </label>
                 </div>
               )}
             </div>
           </section>
           </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[#E5E5EA] bg-[#F8F9FA] shrink-0 space-y-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Clock className="w-3.5 h-3.5 text-[#FF9500]" />
            <span>Case will auto-close in <span className="font-semibold text-[#FF9500]">7 days</span> if no further activity</span>
          </div>
          {confirmError && <p role="alert" className="text-xs text-destructive">{confirmError}</p>}
          <div className="flex gap-2">
            <button
               onClick={() => void closePanel()}
               disabled={confirming}
              data-testid="btn-cancel-resolve"
              className="flex-1 h-9 rounded-lg text-sm font-semibold border border-[#E5E5EA] text-muted-foreground hover:bg-[#F0F2F5] transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => void handleConfirm()}
              disabled={confirming || (sendEmail && !emailReady)}
              data-testid="btn-confirm-resolve"
              className="flex-1 h-9 rounded-lg text-sm font-semibold bg-[#34C759] text-white hover:bg-[#28a745] transition-colors disabled:opacity-50"
            >
              {confirming ? "Saving…" : "Confirm Resolution"}
            </button>
          </div>
        </div>
      </motion.div>
    </>
  );
}
