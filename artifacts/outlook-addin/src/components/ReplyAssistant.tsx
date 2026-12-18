import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, CornerDownLeft, Loader2, Sparkles } from 'lucide-react';
import { insertReply } from '@/lib/office-host';
import { errorText, proposeReply } from '@/hooks/use-companion';

/** AI reply proposal: reviewed + edited here, inserted only on explicit click. Never sends. */
export function ReplyAssistant({ caseId, reference, onDirtyChange }: { caseId: string; reference: { messageId: string; mode: "personal" | "support" }; onDirtyChange?: (d: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [text, setText] = useState('');
  const [original, setOriginal] = useState('');
  const [transferred, setTransferred] = useState<string | null>(null);
  const [sources, setSources] = useState<{ id: string; title: string }[]>([]);
  const [busy, setBusy] = useState<'draft' | 'insert' | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Generated suggestions are replaceable; protect actual edits and guidance.
  const dirty = instructions.trim() !== '' || text !== (transferred ?? original) || busy === 'insert';
  const cb = useRef(onDirtyChange);
  cb.current = onDirtyChange;
  useEffect(() => { cb.current?.(dirty); }, [dirty]);
  useEffect(() => () => cb.current?.(false), []);

  useEffect(() => { setText(''); setOriginal(''); setSources([]); setMsg(null); setInstructions(''); }, [caseId]);

  async function draft() {
    if (text.trim() && text !== original && !window.confirm('Replace your edited draft with a new proposal?')) return;
    setBusy('draft'); setMsg(null);
    try {
      const r = await proposeReply(caseId, instructions.trim() || undefined);
      setText(r.text); setOriginal(r.text); setTransferred(null); setSources(r.sources ?? []);
    } catch (e) {
      setMsg({ kind: 'err', text: errorText(e, 'The AI proposal could not be generated. Try again shortly.') });
    } finally { setBusy(null); }
  }

  async function insert() {
    setBusy('insert'); setMsg(null);
    try {
      await insertReply(text, reference);
      setTransferred(text);
      setInstructions('');
      setMsg({ kind: 'ok', text: 'Inserted into your Outlook reply. Review and send from Outlook.' });
    } catch (e) {
      setMsg({ kind: 'err', text: errorText(e, 'Could not insert into Outlook. Open a reply and try again.') });
    } finally { setBusy(null); }
  }

  return (
    <section className="td-card" aria-label="AI reply assistant">
      <button className="flex w-full items-center gap-2 px-3 py-2 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="button-toggle-reply">
        <Sparkles className="h-3.5 w-3.5 text-[hsl(var(--primary))]" aria-hidden />
        <span className="text-[13px] font-semibold">Draft a reply</span>
        {text && <span className="td-chip ml-1">draft ready</span>}
        <ChevronDown className={`ml-auto h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="space-y-2 border-t border-[hsl(var(--border))] p-3 td-rise">
          <label className="td-label" htmlFor="reply-instructions">Guidance <span className="normal-case tracking-normal font-normal">(optional)</span></label>
          <input id="reply-instructions" className="td-input" maxLength={2000} placeholder="e.g. ask for the load cell serial and a calibration photo"
            value={instructions} disabled={busy !== null} onChange={(e) => setInstructions(e.target.value)} data-testid="input-reply-instructions" />
          <button className="td-btn td-btn-navy w-full" onClick={draft} disabled={busy !== null} data-testid="button-generate-reply">
            {busy === 'draft' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {busy === 'draft' ? 'Drafting from case + knowledge…' : text ? 'Regenerate proposal' : 'Propose reply'}
          </button>

          {busy === 'draft' && !text && <div className="space-y-1.5" aria-hidden>{[90, 100, 75, 60].map((w) => <div key={w} className="td-skel h-3" style={{ width: `${w}%` }} />)}</div>}

          {text && (
            <>
              <label className="sr-only" htmlFor="reply-text">Proposed reply</label>
              <textarea id="reply-text" rows={9} className="td-input resize-y leading-relaxed text-[12.5px]" value={text} disabled={busy !== null} onChange={(e) => setText(e.target.value)} data-testid="input-reply-text" />
              {sources.length > 0 && (
                <div>
                  <div className="td-label flex items-center gap-1"><BookOpen className="h-3 w-3" aria-hidden /> Based on</div>
                  <ul className="mt-1 space-y-0.5">
                    {sources.map((s) => (
                      <li key={s.id} className="truncate text-[11.5px] text-[hsl(var(--secondary-foreground))]" data-testid={`text-source-${s.id}`}>
                        <span className="font-mono text-[10px] text-[hsl(var(--muted-foreground))]">{s.id}</span> {s.title}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <button className="td-btn td-btn-primary w-full" onClick={insert} disabled={busy !== null || !text.trim()} data-testid="button-insert-reply">
                {busy === 'insert' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CornerDownLeft className="h-3.5 w-3.5" />}
                Insert into Outlook reply
              </button>
              <p className="text-[10.5px] leading-snug text-[hsl(var(--muted-foreground))]">Outlook asks before touching existing text or your signature. Nothing is sent or saved to the case from here.</p>
            </>
          )}
          {msg && (
            <p role={msg.kind === 'err' ? 'alert' : 'status'} className={`text-[12px] ${msg.kind === 'err' ? 'text-[hsl(var(--destructive))]' : 'text-[hsl(147_55%_30%)]'}`} data-testid="status-reply">{msg.text}</p>
          )}
        </div>
      )}
    </section>
  );
}
