import { useState } from "react";
import { replyInOutlook } from "@/lib/office-host";
import type { MessageRef } from "@/hooks/use-companion";

/** The source is deliberately the highlighted Outlook email, not a guessed latest message. */
export function OutlookCaseReply({ caseId, reference, subject }: {
  caseId: string; reference: MessageRef; subject: string;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  return <section className="td-card mb-2 space-y-1.5 p-2" aria-label="Reply to case email">
    <p className="text-[12px] font-semibold">Reply to the selected email · {caseId}</p>
    <p className="truncate text-[11px] text-muted-foreground" title={subject}>{subject || "(no subject)"}</p>
    <button className="td-btn td-btn-primary w-full" disabled={busy} onClick={async () => {
      setBusy(true); setStatus("");
      try {
        await replyInOutlook(reference, caseId);
        setStatus("Reply opened. Open TechDesk in the reply's compose window to apply the verified case number.");
      } catch (error) { setStatus(error instanceof Error ? error.message : "Outlook could not open the reply. Try again."); }
      finally { setBusy(false); }
    }}>{busy ? "Opening reply…" : "Reply in Outlook"}</button>
    <p className="text-[10.5px] text-muted-foreground">
      To reply to a different email on this case, select that email in Outlook first. The received email stays unchanged.
    </p>
    {status && <p role="status" className="text-[11px]">{status}</p>}
  </section>;
}
