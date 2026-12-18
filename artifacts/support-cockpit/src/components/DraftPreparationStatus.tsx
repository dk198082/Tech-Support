import type { useDraftPreparation } from "../hooks/use-draft-preparation";

const bytes = (value: number) => value >= 1024 * 1024
  ? `${(value / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(value / 1024)} KB`;

export function DraftPreparationStatus({ delivery }: { delivery: ReturnType<typeof useDraftPreparation> }) {
  if (!delivery.monitoring) return null;
  const p = delivery.progress;
  const canCancel = p && ["preparing", "transferring"].includes(p.phase) && !p.cancelRequested && !delivery.cancelling && !delivery.error;
  const text = !p ? "Preparing Outlook draft…"
    : p.cancelRequested && ["preparing", "transferring"].includes(p.phase) ? "Cancelling preparation after the current transfer request. Your original working draft will be kept."
    : p.phase === "transferring" ? `Copying file ${p.fileIndex} of ${p.fileCount}: ${p.fileName}`
    : p.phase === "dispatching" ? "Sending to Microsoft. Waiting for acceptance — do not retry."
    : p.phase === "accepted" ? "Microsoft accepted the email. Finishing case logging — do not resend."
    : p.phase === "cancelled" ? "Preparation cancelled. Email was not sent; your working draft is unchanged."
    : p.phase === "unknown" ? "Delivery is unconfirmed. Check Sent Items before sending again."
    : p.phase === "failed" ? "Preparation or sending failed. Check the send result before retrying."
    : "Preparing Outlook draft…";
  return (
    <div className="shrink-0 space-y-2 border-t bg-muted/30 px-4 py-3 text-xs" data-testid="draft-preparation-status">
      <p role="status" aria-live="polite" className="break-words">{text}</p>
      {p?.phase === "transferring" && <>
        <progress className="h-2 w-full" aria-label="Attachment bytes copied" max={Math.max(1, p.totalBytes)} value={p.transferredBytes} />
        <p>{bytes(p.fileBytes)} / {bytes(p.fileSize)} this file · {bytes(p.transferredBytes)} / {bytes(p.totalBytes)} total</p>
        <p className="text-muted-foreground">Last status update: {new Date(p.updatedAt).toLocaleTimeString()}</p>
        <p className="text-muted-foreground">Attachment progress is not send confirmation. Waiting for Microsoft acceptance after preparation.</p>
      </>}
      {delivery.error && <p role="alert">{delivery.error}</p>}
      {canCancel && <button type="button" className="rounded border px-3 py-1 font-medium" onClick={() => void delivery.cancel()}>Cancel preparation</button>}
    </div>
  );
}
