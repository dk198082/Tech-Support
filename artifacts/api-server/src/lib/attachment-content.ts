const INLINE_ATTACHMENT_TYPES = new Set([
  "application/pdf",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/csv",
  "text/plain",
]);

/**
 * Only content types that browsers can safely render as passive document
 * previews are eligible for inline display. Office files and active formats
 * remain downloads.
 */
export function canRenderAttachmentInline(contentType: string): boolean {
  return INLINE_ATTACHMENT_TYPES.has(contentType.split(";", 1)[0].trim().toLowerCase());
}