import { GRAPH_BASE } from "./graph-client.js";
import { EmailWorkspaceError } from "./email-workspace-model.js";
import type { MailAuthority } from "./email-workspace-service.js";
import type { NewEmailAttachment } from "./email-store.js";
import type { FileProgress } from "./email-workspace-progress.js";

export interface TransferObserver {
  check: () => Promise<void>;
  report: (progress: FileProgress) => Promise<void>;
}

// Bound the whole operation, not just each individual file. Exchange may impose
// a lower mailbox message-size limit; those failures must never send partial mail.
export const WORKSPACE_ATTACHMENT_LIMIT = 150 * 1024 * 1024;

export const WORKSPACE_SIMPLE_LIMIT = 3 * 1024 * 1024;
const MAX_FILES = 100;
export interface WorkspaceAttachment {
  id: string; name: string; contentType: string; sizeBytes: number;
  isInline: boolean; contentId?: string;
}
const unavailable = () => new EmailWorkspaceError(409, "This draft contains unsupported or oversized Outlook attachments. Keep editing it in Outlook to preserve all files (TechDesk supports up to 100 file attachments totaling 150 MB).");

/** Request-local capability, never serialized into draft metadata or accepted
 * from a browser. The closure retains the verified Microsoft source authority. */
export interface WorkspaceAttachmentTransfer extends WorkspaceAttachment {
  uploadTo: (token: string, graphOwner: string, draftId: string) => Promise<WorkspaceAttachment>;
}
async function read(a: MailAuthority, url: string) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${a.token}`, Prefer: 'IdType="ImmutableId"' },
    signal: AbortSignal.timeout(20_000),
    redirect: "error",
  });
  if (!response.ok) throw new EmailWorkspaceError(409, "An Outlook draft attachment is unavailable. Reload the saved draft before sending.");
  // Bound the actual response too; Graph metadata is not a memory limit.
  const reader = response.body?.getReader();
  if (!reader) throw unavailable();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 5 * 1024 * 1024) { await reader.cancel(); throw unavailable(); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, any>;
  } finally { reader.releaseLock(); }
}
const base = (a: MailAuthority, messageId: string) =>
  `${GRAPH_BASE}/${a.graphOwner}/messages/${encodeURIComponent(messageId)}/attachments`;

/** Only raster formats with matching byte signatures may be served at our origin. */
export async function previewWorkspaceAttachment(a: MailAuthority, messageId: string, attachmentId: string) {
  const files = await listWorkspaceAttachments(a, messageId);
  const file = files.find(f => f.id === attachmentId);
  if (!file) throw new EmailWorkspaceError(404, "Draft image not found.");
  const type = file.contentType.toLowerCase();
  if (!file.isInline || !file.contentId || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(type)) {
    throw new EmailWorkspaceError(415, "This file cannot be previewed safely. View it in Outlook.");
  }
  const data = await read(a, `${base(a, messageId)}/${encodeURIComponent(file.id)}`);
  if (data["@odata.type"] !== "#microsoft.graph.fileAttachment" || data.id !== file.id
    || data.contentType?.toLowerCase() !== type || data.contentId !== file.contentId || data.isInline !== true
    || typeof data.contentBytes !== "string"
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data.contentBytes)) throw unavailable();
  const bytes = Buffer.from(data.contentBytes, "base64");
  if (!bytes.length || bytes.length > file.sizeBytes || bytes.length > WORKSPACE_ATTACHMENT_LIMIT) throw unavailable();
  const valid = type === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
    : type === "image/jpeg" ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : type === "image/gif" ? ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii"))
    : bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  if (!valid) throw new EmailWorkspaceError(415, "This file cannot be previewed safely. View it in Outlook.");
  return { bytes, contentType: type };
}

export async function listWorkspaceAttachments(a: MailAuthority, messageId: string): Promise<WorkspaceAttachment[]> {
  const endpoint = base(a, messageId);
  let url: string | undefined = `${endpoint}?$select=id,name,contentType,size,isInline,contentId&$top=100`;
  const files: WorkspaceAttachment[] = [];
  let total = 0, pages = 0;
  while (url) {
    if (++pages > 10) throw unavailable();
    const page = await read(a, url);
    if (!Array.isArray(page.value)) throw unavailable();
    for (const file of page.value) {
      if (file["@odata.type"] !== "#microsoft.graph.fileAttachment"
        || typeof file.id !== "string" || !file.id || typeof file.name !== "string"
        || !Number.isSafeInteger(file.size) || file.size < 0
        || files.some(f => f.id === file.id)) throw unavailable();
      total += file.size;
      if (total > WORKSPACE_ATTACHMENT_LIMIT || files.length >= MAX_FILES) throw unavailable();
      if (file.isInline === true && (typeof file.contentId !== "string" || !file.contentId || /[\r\n<>]/.test(file.contentId))) throw unavailable();
      files.push({
        id: file.id, name: file.name, contentType: typeof file.contentType === "string" ? file.contentType : "application/octet-stream",
        sizeBytes: file.size, isInline: file.isInline === true,
        ...(typeof file.contentId === "string" ? { contentId: file.contentId } : {}),
      });
    }
    const next = page["@odata.nextLink"];
    // Never send credentials to a provider-supplied arbitrary host or mailbox.
    if (next != null && (typeof next !== "string" || next.split("?")[0] !== endpoint)) throw unavailable();
    url = next;
  }
  return files;
}

export async function transferWorkspaceAttachments(a: MailAuthority, messageId: string, observer?: TransferObserver): Promise<OutgoingEmailAttachment[]> {
  await observer?.check();
  const files = await listWorkspaceAttachments(a, messageId);
  // Observed sends use capabilities even for small files so progress measures
  // destination acknowledgement, not source download or bytes queued locally.
  if (observer) {
    const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    let transferredBytes = 0;
    return files.map((file, index) => ({ ...file, uploadTo: async (token: string, owner: string, draft: string) => {
      const report = (fileBytes: number) => observer.report({
        fileIndex: index + 1, fileCount: files.length, fileName: file.name, fileBytes, fileSize: file.sizeBytes,
        transferredBytes: transferredBytes + fileBytes, totalBytes,
      });
      await observer.check();
      await report(0);
      const result = await streamWorkspaceFile(a, messageId, file, token, owner, draft, observer.check, report);
      transferredBytes += file.sizeBytes;
      return result;
    } }));
  }
  // Do not accumulate a large aggregate of individually small base64 files.
  if (files.reduce((sum, file) => sum + file.sizeBytes, 0) >= WORKSPACE_SIMPLE_LIMIT) {
    return files.map(file => ({ ...file, uploadTo: (token: string, owner: string, draft: string) =>
      streamWorkspaceFile(a, messageId, file, token, owner, draft) }));
  }
  const result: NewEmailAttachment[] = [];
  let total = 0;
  for (const file of files) {
    const data = await read(a, `${base(a, messageId)}/${encodeURIComponent(file.id)}`);
    if (data["@odata.type"] !== "#microsoft.graph.fileAttachment" || data.id !== file.id
      || typeof data.contentBytes !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data.contentBytes)) throw unavailable();
    const bytes = Buffer.from(data.contentBytes, "base64");
    total += bytes.length;
    if (total >= WORKSPACE_SIMPLE_LIMIT || bytes.length !== file.sizeBytes) throw unavailable();
    result.push({ ...file, contentBytes: data.contentBytes, sizeBytes: bytes.length });
  }
  return result;
}

async function streamWorkspaceFile(a: MailAuthority, sourceId: string, file: WorkspaceAttachment,
  token: string, owner: string, draftId: string, check?: () => Promise<void>, report?: (bytes: number) => Promise<void>): Promise<WorkspaceAttachment> {
  const target = `${GRAPH_BASE}/${owner}/messages/${encodeURIComponent(draftId)}/attachments`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' };
  const failed = () => new EmailWorkspaceError(409, "Could not transfer an Outlook attachment. Email was not sent; reload the original draft in Outlook.");
  const source = await fetch(`${base(a, sourceId)}/${encodeURIComponent(file.id)}/$value`, {
    headers: { Authorization: `Bearer ${a.token}`, Prefer: 'IdType="ImmutableId"' },
    signal: AbortSignal.timeout(10 * 60_000), redirect: "error",
  });
  if (!source.ok || !source.body) throw failed();
  const reader = source.body.getReader();
  let pending = new Uint8Array(0), offset = 0, eof = false;
  // At most one upload chunk plus the fetch stream's own bounded chunk is held.
  const take = async (size: number): Promise<Buffer> => {
    const chunk = Buffer.alloc(size);
    let filled = 0;
    while (filled < size) {
      if (!pending.length) {
        const next = await reader.read();
        if (next.done) { eof = true; throw failed(); }
        pending = next.value;
      }
      const count = Math.min(size - filled, pending.length);
      chunk.set(pending.subarray(0, count), filled);
      pending = pending.subarray(count);
      filled += count;
    }
    offset += filled;
    if (offset === file.sizeBytes) {
      // Confirm exact EOF before committing the final chunk, including empty files.
      if (pending.length || !(await reader.read()).done) throw failed();
      eof = true;
    }
    return chunk;
  };
  try {
    if (file.sizeBytes < WORKSPACE_SIMPLE_LIMIT) {
      const content = await take(file.sizeBytes);
      const response = await fetch(target, { method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ "@odata.type": "#microsoft.graph.fileAttachment", name: file.name, contentType: file.contentType,
          contentBytes: content.toString("base64"), isInline: file.isInline, contentId: file.contentId }) });
      if (!response.ok) throw failed();
      // Graph can echo contentBytes in a simple-create response. Keep that
      // response bounded by one small file, not the session-metadata budget.
      const data = await readJsonBounded(response, 5 * 1024 * 1024);
      if (typeof data.id !== "string" || !data.id) throw failed();
      await report?.(file.sizeBytes);
      return { ...file, id: data.id };
    }
    const sessionResponse = await fetch(`${target}/createUploadSession`, {
      method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ AttachmentItem: { attachmentType: "file", name: file.name, size: file.sizeBytes,
        contentType: file.contentType, isInline: file.isInline, ...(file.contentId ? { contentId: file.contentId } : {}) } }),
    });
    if (!sessionResponse.ok) throw failed();
    const session = await readJsonBounded(sessionResponse);
    if (typeof session.uploadUrl !== "string") throw failed();
    const url = new URL(session.uploadUrl);
    // Upload URLs are preauthenticated capabilities; never add the Graph bearer
    // token, follow redirects, or permit arbitrary hosts from a bad response.
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !["outlook.office.com", "outlook.office365.com"].includes(url.hostname)) throw failed();
    while (offset < file.sizeBytes) {
      await check?.();
      const start = offset;
      const content = await take(Math.min(WORKSPACE_UPLOAD_CHUNK, file.sizeBytes - offset));
      const response = await fetch(session.uploadUrl, {
        method: "PUT", redirect: "error", signal: AbortSignal.timeout(60_000),
        headers: { "Content-Type": "application/octet-stream", "Content-Length": String(content.length),
          "Content-Range": `bytes ${start}-${offset - 1}/${file.sizeBytes}` },
        body: content,
      });
      if (offset === file.sizeBytes) {
        if (response.status !== 201) throw failed();
        const location = response.headers.get("Location");
        if (location) {
          const created = new URL(location);
          const match = created.pathname.match(/\/Attachments\('([^']+)'\)$/i);
          if (created.protocol !== "https:" || created.host !== url.host || created.username || created.password || !match) throw failed();
          await report?.(offset);
          return { ...file, id: decodeURIComponent(match[1]) };
        }
        const data = await readJsonBounded(response);
        if (typeof data.id !== "string" || !data.id) throw failed();
        await report?.(offset);
        return { ...file, id: data.id };
      }
      // Outlook upload sessions acknowledge intermediate ranges with 200.
      if (response.status !== 200 && response.status !== 202) throw failed();
      const progress = await readJsonBounded(response);
      if (!Array.isArray(progress.nextExpectedRanges) || progress.nextExpectedRanges.length !== 1 ||
        ![String(offset), `${offset}-`].includes(progress.nextExpectedRanges[0])) throw failed();
      await report?.(offset);
    }
    throw failed();
  } catch (error) {
    if ((error as { emailNotSent?: boolean }).emailNotSent) throw error;
    // Never propagate errors that might embed the preauthenticated upload URL.
    throw failed();
  } finally {
    if (!eof) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function readJsonBounded(response: Response, limit = 64 * 1024): Promise<Record<string, any>> {
  const reader = response.body?.getReader();
  if (!reader) throw unavailable();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > limit) { await reader.cancel(); throw unavailable(); }
      chunks.push(next.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { reader.releaseLock(); }
}

export type OutgoingEmailAttachment = NewEmailAttachment | WorkspaceAttachmentTransfer;

export async function attachWorkspaceFiles(files: OutgoingEmailAttachment[], token: string, graphOwner: string, draftId: string) {
  const attached: WorkspaceAttachment[] = [];
  for (const file of files) {
    if (isWorkspaceTransfer(file)) {
      attached.push(await file.uploadTo(token, graphOwner, draftId));
    } else {
      const response = await fetch(`${GRAPH_BASE}/${graphOwner}/messages/${encodeURIComponent(draftId)}/attachments`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' },
        body: JSON.stringify({ "@odata.type": "#microsoft.graph.fileAttachment", name: file.name,
          contentType: file.contentType, contentBytes: file.contentBytes, isInline: file.isInline, contentId: file.contentId }),
        signal: AbortSignal.timeout(30_000), redirect: "error",
      });
      if (!response.ok) throw new EmailWorkspaceError(409, "Could not transfer an Outlook attachment. Email was not sent; the original draft is unchanged.");
    }
  }
  return attached;
}

export const WORKSPACE_UPLOAD_CHUNK = 320 * 1024;

export function isWorkspaceTransfer(file: OutgoingEmailAttachment): file is WorkspaceAttachmentTransfer {
  return "uploadTo" in file;
}
