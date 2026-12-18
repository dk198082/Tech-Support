import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  completeCaseAttachmentUpload,
  getListCaseAttachmentsQueryKey,
  requestCaseAttachmentUpload,
  useListCaseAttachments,
} from "@workspace/api-client-react";
import { ExternalLink, File, FileArchive, FileImage, FileText, LoaderCircle, Paperclip, Upload } from "lucide-react";
import { toast } from "sonner";
import type { EmailAttachment, EmailMessage } from "../lib/types";

interface Props {
  caseId: string;
  emailMessages: EmailMessage[];
}

function formatSize(sizeBytes?: number) {
  if (sizeBytes === undefined) return "Size unavailable";
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileIcon(contentType?: string, name?: string) {
  const extension = name?.split(".").pop()?.toLowerCase();
  if (contentType?.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp"].includes(extension ?? "")) {
    return <FileImage className="w-8 h-8 text-[#5856D6]" />;
  }
  if (["zip", "rar", "7z", "tar", "gz"].includes(extension ?? "")) {
    return <FileArchive className="w-8 h-8 text-[#FF9500]" />;
  }
  if (contentType === "application/pdf" || extension === "pdf") {
    return <FileText className="w-8 h-8 text-[#FF3B30]" />;
  }
  return <File className="w-8 h-8 text-muted-foreground" />;
}

export function AttachmentsTab({ caseId, emailMessages }: Props) {
  const [isDragging, setIsDragging] = useState(false);
  const [uploadsInProgress, setUploadsInProgress] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const {
    data: uploaded = [],
    isLoading: isLoadingUploads,
    isError: uploadedFilesUnavailable,
  } = useListCaseAttachments(caseId);

  const emailAttachments = emailMessages.flatMap(message =>
    (message.attachments ?? []).map(attachment => ({
      ...attachment,
      source: "email" as const,
      emailId: attachment.emailId ?? message.id,
    })),
  );

  // Older messages may only have hasAttachment until Graph/email metadata is
  // available. Keep those visible without inventing a downloadable filename.
  const attachmentCount = emailAttachments.length + uploaded.length;

  async function uploadFile(file: File) {
    const target = await requestCaseAttachmentUpload(caseId, {
      name: file.name,
      size: file.size,
      contentType: file.type || "application/octet-stream",
    });
    const uploadResponse = await fetch(target.uploadURL, {
      method: "PUT",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    });
    if (!uploadResponse.ok) throw new Error(`Storage upload failed (${uploadResponse.status})`);
    await completeCaseAttachmentUpload(caseId, { attachmentId: target.attachmentId });
  }

  async function addFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploadsInProgress(previous => previous + files.length);
    const results = await Promise.allSettled(files.map(uploadFile));
    setUploadsInProgress(previous => Math.max(0, previous - files.length));
    await queryClient.invalidateQueries({ queryKey: getListCaseAttachmentsQueryKey(caseId) });

    const failed = results.filter(result => result.status === "rejected");
    if (failed.length === 0) {
      toast.success(`${files.length} attachment${files.length === 1 ? "" : "s"} saved to ${caseId}.`);
      return;
    }
    const detail = failed[0]?.status === "rejected" && failed[0].reason instanceof Error
      ? failed[0].reason.message
      : "The file upload could not be completed.";
    toast.error(`${failed.length} attachment${failed.length === 1 ? "" : "s"} could not be saved.`, {
      description: detail,
    });
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    void addFiles(event.dataTransfer.files);
  }

  return (
    <div className="p-4 space-y-4" data-testid="attachments-tab">
      <div
        className={`rounded-lg border-2 border-dashed p-5 text-center transition-colors ${
          isDragging ? "border-primary bg-[#E8EEFF]" : "border-[#C9CDD4] bg-[#FAFBFC]"
        }`}
        onDragEnter={event => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragOver={event => event.preventDefault()}
        onDragLeave={event => {
          if (event.currentTarget === event.target) setIsDragging(false);
        }}
        onDrop={handleDrop}
        data-testid="attachment-dropzone"
      >
        <Upload className={`w-7 h-7 mx-auto mb-2 ${isDragging ? "text-primary" : "text-muted-foreground"}`} />
        <p className="text-sm font-semibold text-foreground">
          {isDragging ? "Drop files to add them to this case" : "Drag and drop attachments here"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">or choose files from your computer</p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-3 rounded-full border border-primary px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary hover:text-white transition-colors"
          data-testid="btn-choose-attachments"
        >
          Choose files
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={event => {
            if (event.target.files) void addFiles(event.target.files);
            event.target.value = "";
          }}
          data-testid="input-attachments"
        />
      </div>

      {uploadsInProgress > 0 && (
        <div className="flex items-center gap-2 rounded-md border border-primary/20 bg-[#E8EEFF] px-3 py-2 text-xs font-medium text-primary">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          Saving {uploadsInProgress} attachment{uploadsInProgress === 1 ? "" : "s"} to this case…
        </div>
      )}

      {uploadedFilesUnavailable && (
        <div role="alert" className="rounded-md border border-[#FF3B30]/25 bg-[#FFF2F1] px-3 py-2 text-xs text-[#B42318]">
          Saved case attachments could not be loaded.
        </div>
      )}

      {attachmentCount === 0 && !isLoadingUploads && uploadsInProgress === 0 ? (
        <div className="rounded-lg border border-[#E5E5EA] p-8 text-center">
          <Paperclip className="mx-auto mb-2 h-7 w-7 text-muted-foreground/50" />
          <p className="text-sm font-medium text-foreground">No attachments on this case</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Attachments from case emails will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          {emailAttachments.map(attachment => (
            <AttachmentCard
              key={`${attachment.emailId ?? "email"}-${attachment.id}`}
              attachment={attachment}
              viewUrl={attachment.emailId && attachment.availability !== "unavailable"
                ? `/api/email/${encodeURIComponent(caseId)}/messages/${encodeURIComponent(attachment.emailId)}/attachments/${encodeURIComponent(attachment.id)}/view`
                : undefined}
            />
          ))}
          {uploaded.map(attachment => (
            <AttachmentCard
              key={attachment.id}
              attachment={{
                id: attachment.id,
                name: attachment.name,
                sizeBytes: attachment.sizeBytes,
                contentType: attachment.contentType,
                source: "upload",
              }}
              viewUrl={`/api/cases/${encodeURIComponent(caseId)}/attachments/${encodeURIComponent(attachment.id)}/view`}
            />
          ))}
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        {emailAttachments.length} from email{emailAttachments.length === 1 ? "" : "s"} · {uploaded.length} added here
      </p>
    </div>
  );
}

function AttachmentCard({
  attachment,
  viewUrl,
}: {
  attachment: EmailAttachment;
  viewUrl?: string;
}) {
  const cardContent = (
    <>
      {viewUrl && (
        <ExternalLink
          className="absolute right-2 top-2 h-4 w-4 text-primary opacity-0 transition-opacity group-hover:opacity-100"
          aria-hidden="true"
        />
      )}
      {fileIcon(attachment.contentType, attachment.name)}
      <div className="mt-2 text-sm font-semibold text-foreground w-full truncate" title={attachment.name}>
        {attachment.name}
      </div>
      <div className="text-xs text-muted-foreground mt-1">
        {formatSize(attachment.sizeBytes)} · {attachment.source === "email" ? "From email" : "Added to case"}
      </div>
      {attachment.availability === "recoverable" && (
        <div className="mt-1 text-[11px] font-medium text-[#8A5A00]">Recover on open</div>
      )}
      {attachment.availability === "unavailable" && (
        <div className="mt-1 text-[11px] font-medium text-[#B42318]">No longer available</div>
      )}
    </>
  );

  const className = "border border-[#E5E5EA] rounded-md p-3 flex flex-col items-center justify-center text-center group hover:bg-[#F8F9FA] transition-colors relative min-w-0";

  if (viewUrl) {
    return (
      <a
        href={viewUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={`${className} hover:border-primary hover:bg-[#F2F5FF]`}
        data-testid={`attachment-view-${attachment.id}`}
        title={`Open ${attachment.name}`}
      >
        {cardContent}
      </a>
    );
  }

  return (
    <div
      className="border border-[#E5E5EA] rounded-md p-3 flex flex-col items-center justify-center text-center group hover:bg-[#F8F9FA] transition-colors relative min-w-0"
      data-testid={`attachment-card-${attachment.id}`}
    >
      {cardContent}
    </div>
  );
}