import type { MicrosoftDraftAttachment } from "../lib/email-workspace-api";
import { canPreviewDraftImage } from "../lib/draft-image-preview";

/** Files remain Microsoft-owned; the editor uses a separate owner-scoped preview. */
export function MicrosoftDraftAttachments({ files, onReload }: { files?: MicrosoftDraftAttachment[]; onReload?: () => void }) {
  if (!files?.length) return null;
  return (
    <div className="shrink-0 border-t px-3 py-2 text-xs" data-testid="microsoft-draft-attachments">
      <p className="font-semibold">Files added in Outlook</p>
      <ul className="mt-1 space-y-1">
        {files.map(file => <li key={file.id} className="break-words">
          {file.name} ({Math.ceil(file.sizeBytes / 1024)} KB){file.isInline ? " · Inline image" : ""}
          {file.isInline && !canPreviewDraftImage(file) ? " · Preview unavailable; view in Outlook" : ""}
        </li>)}
      </ul>
      <p className="mt-1 text-muted-foreground">These files will be included when you send. To change them, edit the saved draft in Outlook, then reload it here.</p>
      {onReload && <button type="button" onClick={onReload} className="mt-1 font-semibold underline">Reload saved version</button>}
    </div>
  );
}
