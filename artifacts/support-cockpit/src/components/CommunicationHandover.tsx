import { useState } from "react";
import { TeamsConnectionControls } from "./TeamsConnectionControls";
import { fetchWorkspace, getDraft, type WorkspaceData } from "../lib/email-workspace-api";
import { fetchSupportTriage, fetchPersonalTriage } from "./TriageInboxPanel";

/** Recovery only: never resumes the retired composer, sends, or changes triage. */
export function CommunicationHandover() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"personal" | "support">("personal");
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true); setMessage(""); setData(null);
    try {
      const workspace = await fetchWorkspace(mode);
      setData(workspace);
      const intake = await (mode === "personal" ? fetchPersonalTriage() : fetchSupportTriage());
      setMessage(`${intake.items.length} items in the current intake response. All unresolved intake remains carried forward, not rejected or deleted. Review the mailbox in Outlook and use Create Case or Link to Case.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Recovery information could not be loaded. Retry."); }
    finally { setBusy(false); }
  }
  async function download(id: string) {
    setBusy(true);
    try {
      const draft = await getDraft(mode, id);
      const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url; link.download = "techdesk-saved-draft.json"; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("Downloaded a recovery copy. Nothing was sent or deleted. Attachments are references, not downloaded file bytes; check the original Microsoft draft in Outlook.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Draft recovery failed."); }
    finally { setBusy(false); }
  }
  return <div className="border-b p-3 text-xs">
    <button type="button" className="font-medium text-primary" onClick={() => setOpen(!open)}>Outlook handover & saved drafts</button>
    {open && <div className="mt-3 max-h-[65vh] space-y-3 overflow-y-auto">
      <TeamsConnectionControls />
      <p>Use Outlook for mail and archives, and Teams for chat. TechDesk keeps case history, assignments, notes and due dates.</p>
      <p>The support mailbox team retains responsibility for unresolved shared intake; each agent retains their personal intake. Manual New Case remains available for phone and other non-email requests.</p>
      <a className="block text-primary underline" href="https://outlook.office.com/mail/" target="_blank" rel="noopener noreferrer">Open Outlook</a>
      <p>Saved Microsoft drafts remain in Outlook Drafts. Review Sent Items before resending any draft with uncertain delivery. Recovery below is read-only and scoped to your signed-in access.</p>
      <select aria-label="Recovery mailbox" disabled={busy} value={mode} onChange={e => { setMode(e.target.value as typeof mode); setData(null); setMessage(""); }} className="w-full rounded border p-1">
        <option value="personal">Personal mailbox</option><option value="support">Tech Support mailbox</option>
      </select>
      <button type="button" disabled={busy} onClick={load} className="text-primary underline">{busy ? "Loading…" : "Check saved drafts and pending intake"}</button>
      {message && <p role="status">{message}</p>}
      {data && <ul className="max-h-48 space-y-2 overflow-y-auto">
        {!data.drafts.length && <li>No saved drafts listed.</li>}
        {data.drafts.map(draft => <li key={draft.id}>
          <span className="block break-words">{draft.caseId || "Mailbox draft"} · {draft.action} · {draft.updatedAt} — {draft.status ?? "active"}</span>
          <button disabled={busy} type="button" onClick={() => download(draft.id)} className="text-primary underline">Download recovery copy</button>
        </li>)}
      </ul>}
    </div>}
  </div>;
}
