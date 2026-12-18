import { ExternalLink, Paperclip } from "lucide-react";

export interface EmailAttachmentDetails {
  id: string;
  name: string;
  sizeBytes?: number;
  contentType?: string;
  emailId?: string;
  availability?: "available" | "recoverable" | "unavailable";
}

function formatEmailAttachmentSize(sizeBytes?: number): string {
  if (!sizeBytes || sizeBytes < 1024) return sizeBytes ? `${sizeBytes} B` : "File";
  if (sizeBytes < 1024 * 1024) return `${Math.round(sizeBytes / 1024)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface EmailAttachmentSectionProps {
  attachments?: readonly EmailAttachmentDetails[];
  isLoading?: boolean;
  error?: boolean;
  emptyMessage?: string;
  getViewUrl?: (attachment: EmailAttachmentDetails) => string | undefined;
  testId?: string;
  attachmentTestId?: (attachment: EmailAttachmentDetails) => string;
}

/**
 * The attachment presentation used by the inbox email pop-out and case email
 * views. A URL is only rendered when the server can authorize the source file.
 */
export function EmailAttachmentSection({
  attachments = [],
  isLoading = false,
  error = false,
  emptyMessage = "No file attachments.",
  getViewUrl,
  testId,
  attachmentTestId,
}: EmailAttachmentSectionProps) {
  return (
    <section className="px-6 py-3 border-b border-[#E5E5EA] bg-[#FAFAFA] shrink-0">
      <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
        <Paperclip className="w-3.5 h-3.5 text-muted-foreground" />
        Attachments
        {attachments.length > 0 && (
          <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {attachments.length}
          </span>
        )}
      </div>
      {isLoading && <p className="mt-1.5 text-xs text-muted-foreground">Loading attachments…</p>}
      {!isLoading && error && (
        <p className="mt-1.5 text-xs text-muted-foreground">Attachments could not be loaded.</p>
      )}
      {!isLoading && !error && attachments.length === 0 && (
        <p className="mt-1.5 text-xs text-muted-foreground">{emptyMessage}</p>
      )}
      {attachments.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2" data-testid={testId}>
          {attachments.map(attachment => {
            const viewUrl = attachment.availability === "unavailable"
              ? undefined
              : getViewUrl?.(attachment);
            const content = (
              <>
                <Paperclip className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                <span className="max-w-48 truncate font-medium">{attachment.name}</span>
                <span className="text-muted-foreground">{formatEmailAttachmentSize(attachment.sizeBytes)}</span>
                {attachment.availability === "recoverable" && (
                  <span className="text-[#8A5A00]">Recover on open</span>
                )}
                {attachment.availability === "unavailable" && (
                  <span className="text-[#B42318]">Unavailable</span>
                )}
                {viewUrl && <ExternalLink className="w-3 h-3 shrink-0 text-muted-foreground" />}
              </>
            );
            const className = "inline-flex max-w-full items-center gap-1.5 rounded-md border border-[#D6DCE8] bg-white px-2.5 py-1.5 text-xs text-foreground";

            return viewUrl ? (
              <a
                key={attachment.id}
                href={viewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`${className} hover:border-primary hover:bg-[#F2F5FF]`}
                data-testid={attachmentTestId?.(attachment)}
                title={`View ${attachment.name}`}
              >
                {content}
              </a>
            ) : (
              <div
                key={attachment.id}
                className={className}
                data-testid={attachmentTestId?.(attachment)}
                title={attachment.availability === "unavailable"
                  ? `${attachment.name} is no longer available in Microsoft 365`
                  : attachment.name}
              >
                {content}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}