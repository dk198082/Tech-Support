import type { MicrosoftDraftAttachment } from "./email-workspace-api";
import type { InboxMode } from "./mailbox-api";
import { sanitizeComposeHtml } from "./rich-html";

export interface DraftImageContext {
  draftId: string;
  mode: InboxMode;
  files?: MicrosoftDraftAttachment[];
}

export function canPreviewDraftImage(file: MicrosoftDraftAttachment): boolean {
  return file.isInline && !!file.contentId && ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.contentType.toLowerCase());
}

/** This map is editor-local authority, never an attribute accepted from pasted HTML. */
export function renderDraftImages(html: string, context?: DraftImageContext) {
  const container = document.createElement("div");
  container.innerHTML = sanitizeComposeHtml(html, { images: "quote", keepMarkers: true });
  const originals = new Map<string, string>();
  if (context) for (const img of container.querySelectorAll("img")) {
    const cid = img.getAttribute("src") ?? "";
    if (!/^cid:/i.test(cid)) continue;
    let contentId = cid.slice(4);
    try { contentId = decodeURIComponent(contentId); } catch { /* Preserve malformed/unmatched CID unchanged. */ }
    const matches = context.files?.filter(file => file.contentId === contentId && canPreviewDraftImage(file)) ?? [];
    if (matches.length !== 1) continue;
    const url = `/api/email-workspace/drafts/${encodeURIComponent(context.draftId)}/images/${encodeURIComponent(matches[0].id)}?mode=${context.mode}`;
    // Preserve each original reference exactly, including encoded CID spellings.
    const preview = `${url}#${originals.size}`;
    originals.set(preview, cid);
    img.setAttribute("src", preview);
    img.setAttribute("referrerpolicy", "no-referrer");
  }
  return { html: container.innerHTML, originals };
}

/** Every output path (change, getHtml, signature replacement, save, send) uses this. */
export function restoreDraftImages(html: string, originals: Map<string, string>): string {
  const container = document.createElement("div");
  container.innerHTML = html;
  for (const img of container.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    const cid = originals.get(src);
    if (cid) img.setAttribute("src", cid);
    else if (/\/api\/email-workspace\/drafts\/[^/]+\/images\//i.test(src)) img.remove();
  }
  return sanitizeComposeHtml(container.innerHTML, { images: "quote", keepMarkers: true });
}
