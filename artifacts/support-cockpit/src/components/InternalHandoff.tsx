import { useEffect, useState } from "react";
import { registerComposeGuard } from "../lib/compose-guard";
import { CASE_RESPONSIBILITY_PEOPLE } from "../lib/caseResponsibilityPeople";
import type { InternalDependency, LogEntry } from "../lib/types";

/** The same case handoff used by Teams, without requiring a chat message. */
export function InternalHandoff({ agentName, onRecord }: {
  agentName: string;
  onRecord: (person: string, note: string, entry: LogEntry, dependency: InternalDependency) => void | Promise<void>;
}) {
  const [person, setPerson] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [saved, setSaved] = useState("");
  useEffect(() => registerComposeGuard({
    isDirty: () => busy || Boolean((person || note) && saved !== `${person}\n${note}`),
    confirm: go => {
      if (busy) { setResult("Wait for the handoff save to finish before leaving."); return; }
      if (window.confirm("Leave without recording these handoff changes?")) go();
    },
  }), [busy, person, note, saved]);
  return <details className="m-3 rounded border bg-white p-3 text-xs">
    <summary className="cursor-pointer font-semibold text-primary">Internal handoff</summary>
    <p className="my-2">Assign a colleague and record the request in case activity. No Teams message or email is sent. Set the follow-up time using the case’s Next Action field.</p>
    <form onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      setBusy(true); setResult("");
      const timestamp = new Date().toISOString();
      try {
      await onRecord(person, note, { id: `handoff-${timestamp}`, type: "note", actor: agentName, timestamp,
        description: `Internal handoff to ${person}: ${note}` }, { dept: person, loggedAt: timestamp });
      setResult("Assignment and handoff note saved. No message was sent.");
      setSaved(`${person}\n${note}`);
      } catch (error) { setResult(error instanceof Error ? error.message : "Handoff failed. Your request is retained."); }
      finally { setBusy(false); }
    }} className="space-y-2">
      <select required aria-label="Handoff colleague" value={person} onChange={e => setPerson(e.target.value)} className="w-full rounded border p-2">
        <option value="">Choose colleague</option>
        {CASE_RESPONSIBILITY_PEOPLE.map(p => <option key={p.value} value={p.value}>{p.name}</option>)}
      </select>
      <textarea required aria-label="Handoff request" value={note} onChange={e => setNote(e.target.value)} className="w-full rounded border p-2" />
      <button disabled={busy} type="submit" className="rounded border px-3 py-1.5 font-semibold text-primary">{busy ? "Saving…" : "Record handoff"}</button>
      {result && <p role="status">{result}</p>}
    </form>
  </details>;
}
