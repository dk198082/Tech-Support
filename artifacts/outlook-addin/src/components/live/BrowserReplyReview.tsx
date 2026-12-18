import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ClipboardCopy, Loader2, Sparkles, X } from 'lucide-react';
import { errorText, proposeReply } from '@/hooks/use-companion';

/**
 * Browser review of a real AI proposal (or approved KB solution text) for one case.
 * Copy only: inserting into a draft is native-Outlook-only. Nothing is sent or saved.
 */
export function BrowserReplyReview({ caseId, injected, onInjectedConsumed, onDirtyChange }: {
  caseId: string;
  injected?: { caseId: string; text: string } | null;
  onInjectedConsumed?: () => void;
  onDirtyChange?: (d: boolean) => void;
}) {
  const [instructions, setInstructions] = useState('');
  const [text, setText] = useState('');
  const [origin, setOrigin] = useState<'ai' | 'kb' | null>(null);
  const [sources, setSources] = useState<{ id: string; title: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const reqCase = useRef(caseId);
  const editRevision = useRef(0);

  const dirty = text.trim() !== '' || instructions.trim() !== '';
  const cb = useRef(onDirtyChange);
  cb.current = onDirtyChange;
  useEffect(() => { cb.current?.(dirty); }, [dirty]);
  useEffect(() => () => { reqCase.current = ''; editRevision.current++; cb.current?.(false); }, []);
  useEffect(() => { reqCase.current = caseId; setText(''); setOrigin(null); setSources([]); setMsg(null); setInstructions(''); }, [caseId]);

  const consumed = useRef(onInjectedConsumed);
  consumed.current = onInjectedConsumed;
  useEffect(() => {
    if (!injected || injected.caseId !== caseId) return;
    if (text.trim() && text !== injected.text && !window.confirm('Replace your current reply text with this Knowledge Base solution?')) {
      consumed.current?.();
      return;
    }
    editRevision.current++;
    setText(injected.text); setOrigin('kb'); setSources([]); setMsg({ kind: 'ok', text: 'Approved knowledge text added for review. Copy it into your Outlook reply.' });
    consumed.current?.();
  }, [injected, caseId]);

  async function draft() {
    if (text.trim() && !window.confirm('Replace the current text with a new AI proposal?')) return;
    const forCase = caseId;
    const revision = ++editRevision.current;
    setBusy(true); setMsg(null);
    try {
      const r = await proposeReply(forCase, instructions.trim() || undefined);
      if (reqCase.current !== forCase) return;
      if (revision !== editRevision.current) {
        setMsg({ kind: 'ok', text: 'Your edits were kept instead of replacing them with the arriving AI proposal.' });
        return;
      }
      setText(r.text); setOrigin('ai'); setSources(r.sources ?? []);
    } catch (e) {
      if (reqCase.current === forCase) setMsg({ kind: 'err', text: errorText(e, 'The AI proposal could not be generated. Try again shortly.') });
    } finally { if (reqCase.current === forCase) setBusy(false); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(text); setMsg({ kind: 'ok', text: 'Copied. Paste into your reply in Outlook and review before sending.' }); }
    catch { setMsg({ kind: 'err', text: 'Clipboard blocked by the browser. Select the text and copy it manually.' }); }
  }

  return (
    <section className="td-card p-3" aria-label="Reply proposal" data-testid="section-reply-review">
      <h2 className="flex items-center gap-1.5 text-[13px] font-semibold"><Sparkles className="h-3.5 w-3.5 text-[hsl(var(--primary))]" aria-hidden /> Reply proposal
        <span className="td-chip ml-auto">copy only in browser</span></h2>
      <div className="mt-2 space-y-2">
        <input className="td-input" maxLength={2000} placeholder="Guidance (optional), e.g. ask for the load cell serial"
          value={instructions} onChange={(e) => { editRevision.current++; setInstructions(e.target.value); }} aria-label="Guidance for the AI" data-testid="input-live-reply-instructions" />
        <button className="td-btn td-btn-navy w-full" onClick={draft} disabled={busy} data-testid="button-live-generate-reply">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {busy ? 'Drafting from case and knowledge…' : text ? 'New AI proposal' : 'Propose reply'}
        </button>
        {busy && !text && <div className="space-y-1.5" aria-hidden>{[90, 100, 75, 60].map((w) => <div key={w} className="td-skel h-3" style={{ width: `${w}%` }} />)}</div>}
        {text && (
          <>
            <p className="td-label">{origin === 'kb' ? 'Approved knowledge solution' : 'AI proposal'} — review and edit</p>
            <textarea rows={9} className="td-input resize-y text-[12.5px] leading-relaxed" value={text} onChange={(e) => { editRevision.current++; setText(e.target.value); }} aria-label="Proposed reply" data-testid="input-live-reply-text" />
            {sources.length > 0 && (
              <ul className="space-y-0.5">
                <li className="td-label flex items-center gap-1"><BookOpen className="h-3 w-3" aria-hidden /> Based on</li>
                {sources.map((s) => <li key={s.id} className="truncate text-[11.5px]" data-testid={`text-live-source-${s.id}`}><span className="font-mono text-[10px] text-[hsl(var(--muted-foreground))]">{s.id}</span> {s.title}</li>)}
              </ul>
            )}
            <div className="flex gap-2">
              <button className="td-btn td-btn-primary flex-1" onClick={copy} disabled={!text.trim()} data-testid="button-copy-reply"><ClipboardCopy className="h-3.5 w-3.5" /> Copy text</button>
              <button className="td-btn td-btn-ghost" onClick={() => { if (window.confirm('Discard this text?')) { setText(''); setOrigin(null); setSources([]); setMsg(null); } }} aria-label="Discard text" data-testid="button-discard-reply"><X className="h-3.5 w-3.5" /></button>
            </div>
            <p className="text-[10.5px] text-[hsl(var(--muted-foreground))]">Inserting into a draft works only in the Outlook panel. Nothing is sent or saved to the case from here.</p>
          </>
        )}
        {msg && <p role={msg.kind === 'err' ? 'alert' : 'status'} className={`flex items-center gap-1 text-[12px] ${msg.kind === 'err' ? 'text-[hsl(var(--destructive))]' : 'text-[hsl(147_55%_30%)]'}`} data-testid="status-live-reply">{msg.kind === 'ok' && <Check className="h-3.5 w-3.5" />}{msg.text}</p>}
      </div>
    </section>
  );
}
