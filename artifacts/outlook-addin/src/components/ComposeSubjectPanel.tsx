import { useCallback, useEffect, useRef, useState } from "react";
import { api, CompanionApiError, getCurrentUser } from "@/lib/companion-api";
import { getComposeSession, openHomePage, type ComposeSession } from "@/lib/office-host";
import { Wordmark } from "./shared";

type Lookup = { caseId: string | null; subject: string };
type CaseOption = { id: string; title?: string };
type Phase = "loading" | "no-session" | "ready" | "applying" | "applied" | "error";

/** Items already given their one automatic attempt; reopening never re-applies. */
const attemptedItems = new WeakSet<object>();
const TAG = /\bcase\s*-?\s*\d+(?![\w-])/i;
const LOOKUP_TIMEOUT_MS = 10_000;
const POLL_MS = 1_500;

const post = (body: unknown, signal: AbortSignal): RequestInit => ({
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
});
const message = (e: unknown, fallback: string) =>
  e instanceof Error && e.message && e.message.length < 300 ? e.message : fallback;

function boundedSignal(parent: AbortSignal) {
  const c = new AbortController();
  const stop = () => c.abort();
  parent.addEventListener("abort", stop, { once: true });
  const t = setTimeout(stop, LOOKUP_TIMEOUT_MS);
  return { signal: c.signal, done: () => { clearTimeout(t); parent.removeEventListener("abort", stop); } };
}

export function ComposeSubjectPanel({ onSignedOut }: { onSignedOut?: () => void }) {
  const [generation, setGeneration] = useState(0);
  const [phase, setPhase] = useState<Phase>("loading");
  const [status, setStatus] = useState("Checking this Outlook draft…");
  const [subject, setSubject] = useState("");
  const [cases, setCases] = useState<CaseOption[]>([]);
  const [caseListError, setCaseListError] = useState("");
  const [restrictTo, setRestrictTo] = useState<string[] | null>(null);
  const [selected, setSelected] = useState("");
  const [preview, setPreview] = useState<Lookup | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const sessionRef = useRef<ComposeSession | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const restart = useCallback(() => setGeneration(g => g + 1), []);

  // Capture the draft, look up its case, and auto-apply only for verified replies.
  useEffect(() => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const alive = () => !ctrl.signal.aborted;
    sessionRef.current = null;
    setPhase("loading"); setStatus("Checking this Outlook draft…");
    setPreview(null); setSelected(""); setRestrictTo(null); setSubject(""); setCases([]); setPreviewing(false); setCaseListError("");

    (async () => {
      let session: ComposeSession | null = null;
      try { session = await getComposeSession(); } catch (e) {
        if (!alive()) return;
        setPhase("no-session");
        setStatus(`${message(e, "Outlook could not identify this draft.")} Nothing was changed; you can still edit the subject in Outlook and send normally.`);
        return;
      }
      if (!alive()) return;
      if (!session) {
        setPhase("no-session");
        setStatus("Open TechDesk from an Outlook reply or new message window to add a case number. Nothing was changed.");
        return;
      }
      sessionRef.current = session;
      let current: string;
      try { current = await session.readSubject(); } catch (e) {
        if (!alive()) return;
        setPhase("error"); setStatus(`${message(e, "Outlook could not read the subject.")} Nothing was changed.`);
        return;
      }
      if (!alive() || !session.isCurrent()) return;
      setSubject(current);

      const listSignal = boundedSignal(ctrl.signal);
      api<CaseOption[]>("/cases", { signal: listSignal.signal })
        .then(list => { if (alive() && Array.isArray(list)) setCases(list); })
        .catch(() => { if (alive()) setCaseListError("The case list could not load. Close and reopen TechDesk to retry, or edit the subject directly in Outlook."); })
        .finally(listSignal.done);

      const b = boundedSignal(ctrl.signal);
      let result: Lookup;
      try {
        result = await api<Lookup>("/outlook/compose/subject", post({
          mailboxEmail: session.mailboxEmail, inReplyTo: session.inReplyTo,
          conversationId: session.conversationId, subject: current,
        }, b.signal));
      } catch (e) {
        if (!alive()) return;
        if (e instanceof CompanionApiError && e.status === 401 && onSignedOut) {
          void getCurrentUser().then(u => { if (alive() && !u) onSignedOut(); }).catch(() => {});
        }
        if (e instanceof CompanionApiError && e.caseIds?.length) {
          setRestrictTo(e.caseIds);
          setPhase("ready");
          setStatus("This reply matches more than one case. Choose the correct case and review the subject before applying.");
        } else {
          setPhase("ready");
          setStatus(`${b.signal.aborted ? "The case lookup timed out." : message(e, "The case lookup failed.")} Nothing was changed. Choose a case to apply the number manually.`);
        }
        return;
      } finally { b.done(); }
      if (!alive() || !session.isCurrent()) return;

      const hasTag = TAG.test(current);
      if (result.caseId) { setSelected(result.caseId); setPreview(result); }
      if (result.caseId && result.subject === current) {
        attemptedItems.add(session.item);
        setPhase("applied"); setStatus(`The subject already includes ${result.caseId}.`);
        return;
      }
      const auto = !!result.caseId && !!session.inReplyTo && !hasTag && !attemptedItems.has(session.item);
      if (!auto) {
        setPhase("ready");
        setStatus(!result.caseId
          ? "No verified case is linked to this draft. Choose a case to preview and apply its number."
          : hasTag
            ? "The subject already has a different or duplicate case reference. Review the replacement below before applying."
            : attemptedItems.has(session.item)
              ? "TechDesk already checked this draft once and will not change it again automatically. Apply manually if needed."
              : "This draft is not a verified reply. Review the subject below and apply it manually.");
        return;
      }
      attemptedItems.add(session.item);
      setPhase("applying"); setStatus(`Adding ${result.caseId} to the subject…`);
      try {
        if (!alive() || !session.isCurrent()) return;
        await session.applySubject(current, result.subject, ctrl.signal);
        if (!alive()) return;
        setSubject(result.subject);
        setPhase("applied"); setStatus(`Added ${result.caseId} to this reply's subject.`);
      } catch (e) {
        if (!alive()) return;
        setPhase("ready");
        setStatus(`${message(e, "Outlook did not confirm the subject change.")} Check the subject in Outlook before trying again. Normal sending remains available.`);
      }
    })();
    return () => ctrl.abort();
  }, [generation]);

  // Poll local draft identity; a switched draft invalidates everything in flight.
  useEffect(() => {
    const id = setInterval(() => {
      const s = sessionRef.current;
      if (s && !s.isCurrent()) { abortRef.current?.abort(); sessionRef.current = null; restart(); }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [restart]);

  const choose = async (caseId: string) => {
    setSelected(caseId); setPreview(null);
    const s = sessionRef.current, ctrl = abortRef.current;
    if (!caseId || !s || !ctrl) return;
    setPreviewing(true);
    const b = boundedSignal(ctrl.signal);
    try {
      const current = await s.readSubject();
      const r = await api<Lookup>("/outlook/compose/subject", post({
        mailboxEmail: s.mailboxEmail, inReplyTo: s.inReplyTo, conversationId: s.conversationId, subject: current, caseId,
      }, b.signal));
      if (ctrl.signal.aborted || !s.isCurrent()) return;
      setSubject(current);
      if (r.caseId === caseId) { setPreview(r); setStatus("Review the proposed subject, then apply it."); }
      else setStatus("That case could not be verified for this mailbox. Nothing was changed.");
    } catch (e) {
      if (!ctrl.signal.aborted) setStatus(`${message(e, "Preview failed.")} Nothing was changed.`);
    } finally { b.done(); if (!ctrl.signal.aborted) setPreviewing(false); }
  };

  const applyManual = async () => {
    const s = sessionRef.current, ctrl = abortRef.current;
    if (!s || !ctrl || !preview?.caseId) return;
    setPhase("applying"); setStatus(`Applying ${preview.caseId}…`);
    try {
      const current = await s.readSubject();
      if (ctrl.signal.aborted) return;
      if (current !== subject) {
        setSubject(current); setPreview(null); setPhase("ready");
        setStatus("The subject changed since the preview. Choose the case again to refresh the preview.");
        return;
      }
      attemptedItems.add(s.item);
      await s.applySubject(current, preview.subject, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setSubject(preview.subject); setPhase("applied");
      setStatus(`Applied ${preview.caseId} to this draft's subject.`);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setPhase("ready"); setStatus(`${message(e, "Outlook did not confirm the subject change.")} Check the subject in Outlook before trying again.`);
    }
  };

  const options = restrictTo
    ? restrictTo.map(id => cases.find(c => c.id === id) ?? { id })
    : cases;
  const showManual = phase === "ready" || (phase === "applying" && !!preview);

  return (
    <div className="min-h-[100dvh] bg-background">
      <header className="flex items-center gap-2 border-b bg-[hsl(var(--sidebar))] px-3 py-2 text-[hsl(var(--sidebar-foreground))]">
        <Wordmark /><span className="ml-auto text-[11px]">Outlook compose</span>
      </header>
      <main className="space-y-3 p-3">
        <section className="td-card space-y-3 p-3" aria-label="Case number for this draft">
          <h1 className="text-[14px] font-semibold text-[hsl(var(--primary))]">Case number</h1>
          {phase === "loading"
            ? <div className="space-y-2" data-testid="status-loading"><div className="td-skel h-3 w-3/4" /><div className="td-skel h-3 w-1/2" /></div>
            : <p role="status" data-testid="status-compose" className="text-[12px] text-muted-foreground">{status}</p>}
          {subject && phase !== "loading" && (
            <div><div className="td-label">Current subject</div>
              <p data-testid="text-current-subject" className="break-words text-[12px]">{subject}</p></div>
          )}
          {showManual && (
            <div className="space-y-2">
              {caseListError && <p role="alert" className="text-[11px]">{caseListError}</p>}
              <label className="block"><span className="td-label">Case</span>
                <select className="td-input mt-1" data-testid="select-case" value={selected}
                  disabled={previewing || phase === "applying"} onChange={e => void choose(e.target.value)}>
                  <option value="">Choose a case…</option>
                  {options.map(c => <option key={c.id} value={c.id}>{c.id}{c.title ? ` — ${c.title}` : ""}</option>)}
                </select>
              </label>
              {previewing && <div className="td-skel h-3 w-2/3" />}
              {preview?.caseId && !previewing && (
                <div><div className="td-label">Proposed subject</div>
                  <p data-testid="text-proposed-subject" className="break-words text-[12px] font-medium">{preview.subject}</p></div>
              )}
              <button className="td-btn td-btn-primary w-full" data-testid="button-apply-case-number"
                disabled={!preview?.caseId || previewing || phase === "applying"} onClick={() => void applyManual()}>
                Apply Case Number
              </button>
            </div>
          )}
          {(phase === "no-session" || phase === "error") && (
            <button className="td-btn td-btn-ghost w-full" data-testid="button-recheck" onClick={restart}>Check again</button>
          )}
          <p className="text-[11px] text-muted-foreground">TechDesk never sends mail. You can always edit the subject and send from Outlook.</p>
        </section>
        <button className="td-btn td-btn-ghost w-full" data-testid="button-home" onClick={openHomePage}>Open Home Page</button>
      </main>
    </div>
  );
}
