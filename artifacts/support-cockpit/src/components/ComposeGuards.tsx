import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DraftStatus } from "../hooks/use-compose-draft";

export function DraftStatusChip({ status, error, savedAt, onReload, onRetry, testId = "compose-draft-status" }: {
  status: DraftStatus; error: string | null; savedAt: Date | null; onReload?: () => void; onRetry?: () => void; testId?: string;
}) {
  if (status === "idle") return null;
  const time = savedAt?.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (status === "error" || status === "conflict") {
    return (
      <div role="alert" data-testid={testId} className="flex items-start gap-1.5 text-xs text-destructive">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{error}{" "}
          {status === "conflict" && onReload && <button type="button" onClick={onReload} className="font-semibold underline" data-testid="draft-reload">Reload saved version</button>}
          {status === "error" && onRetry && <button type="button" onClick={onRetry} className="font-semibold underline" data-testid="draft-retry">Retry save</button>}
        </span>
      </div>
    );
  }
  return (
    <div data-testid={testId} aria-live="polite" className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {status === "saving" && <><Loader2 className="h-3 w-3 animate-spin" /> Saving draft…</>}
      {status === "saved" && <><Check className="h-3 w-3" /> Draft saved{time ? ` at ${time}` : ""}</>}
      {status === "dirty" && <>Unsaved changes</>}
    </div>
  );
}

interface GuardProps {
  closeOpen: boolean; closeBusy: boolean; draftError: string | null;
  onCloseSave: () => void; onCloseDiscard: () => void; onCloseKeep: () => void;
  reloadOpen?: boolean; onReloadConfirm?: () => void; onReloadCancel?: () => void;
  attachOpen: boolean; onSendAnyway: () => void; onAttachCancel: () => void;
}

const secondary = "rounded-md border border-[#D7DBE0] px-3 py-2 text-sm font-medium hover:bg-[#F0F2F5] disabled:opacity-50";

export function ComposeGuardDialogs(g: GuardProps) {
  return (
    <>
      <Dialog open={g.closeOpen} onOpenChange={open => { if (!open && !g.closeBusy) g.onCloseKeep(); }}>
        <DialogContent className="max-w-md" data-testid="draft-close-dialog">
          <DialogHeader><DialogTitle className="text-base font-semibold">Save this draft?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">You have unsaved changes. Saved drafts are stored in Microsoft 365 and can be resumed later.</p>
          {g.draftError && <p role="alert" className="text-xs text-destructive" data-testid="draft-close-error">{g.draftError}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={g.onCloseKeep} disabled={g.closeBusy} data-testid="draft-keep-editing" className={secondary}>Keep editing</button>
            <button type="button" onClick={g.onCloseDiscard} disabled={g.closeBusy} data-testid="draft-discard" className={secondary}>Discard</button>
            <button type="button" onClick={g.onCloseSave} disabled={g.closeBusy} data-testid="draft-save-close" className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {g.closeBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save draft
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(g.reloadOpen)} onOpenChange={open => { if (!open) g.onReloadCancel?.(); }}>
        <DialogContent className="max-w-md" data-testid="draft-reload-dialog">
          <DialogHeader><DialogTitle className="text-base font-semibold">Replace your edits?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Loading the saved version discards the changes you have not saved.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={g.onReloadCancel} data-testid="draft-reload-cancel" className={secondary}>Keep my edits</button>
            <button type="button" onClick={g.onReloadConfirm} data-testid="draft-reload-confirm" className="rounded-md bg-destructive px-3 py-2 text-sm font-semibold text-white">Load saved version</button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={g.attachOpen} onOpenChange={open => { if (!open) g.onAttachCancel(); }}>
        <DialogContent className="max-w-md" data-testid="attachment-warning-dialog">
          <DialogHeader><DialogTitle className="text-base font-semibold">Did you forget an attachment?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Your message mentions an attachment, but none is included.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={g.onAttachCancel} data-testid="attachment-warning-cancel" className={secondary}>Cancel</button>
            <button type="button" onClick={g.onSendAnyway} data-testid="attachment-warning-send" className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-white">Send anyway</button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
