/**
 * EmailSettingsDialog - per-user, per-sender compose preferences, signature CRUD
 * with preview, default signature choice, and discoverable saved drafts.
 */
import { useEffect, useRef, useState } from "react";
import { Loader2, Plus, Trash2, FileText } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RichComposer, type RichComposerHandle } from "./RichComposer";
import { useEmailWorkspace, useWorkspaceMutations } from "../hooks/use-email-workspace";
import type { InboxMode } from "../lib/mailbox-api";
import type { DraftSummary, WorkspacePreferences, WorkspaceSignature } from "../lib/email-workspace-api";
import { WorkspaceApiError, uploadSignatureLogo } from "../lib/email-workspace-api";
import { requestDraftResume } from "../lib/draft-resume";
import { escapeHtml, isHttpsUrl, sanitizeComposeHtml } from "../lib/rich-html";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: InboxMode;
  sessionKey: string | undefined;
  /** Context key of the composer that opened settings; resuming it just reloads in place. */
  currentContextKey?: string;
  onResumeCurrent?: () => void;
  /** Wraps navigation away from an open composer (e.g. dirty-close guard). */
  resumeGuard?: (go: () => void) => void;
}

const field = "rounded-md border border-[#D7DBE0] bg-white px-2 py-1.5 text-sm outline-none focus:border-primary";
const ACTION_LABEL = { new: "New message", reply: "Reply", replyAll: "Reply all", forward: "Forward" } as const;

export function EmailSettingsDialog({ open, onOpenChange, mode, sessionKey, currentContextKey, onResumeCurrent, resumeGuard }: Props) {
  const resume = (draft: DraftSummary) => {
    if (currentContextKey && draft.contextKey === currentContextKey && onResumeCurrent) {
      onResumeCurrent(); onOpenChange(false); return;
    }
    if (!sessionKey) { toast.error("Sign in again to resume drafts"); return; }
    const go = () => { onOpenChange(false); requestDraftResume({ sessionKey, mode, draft }); };
    if (resumeGuard) resumeGuard(go); else go();
  };
  const ws = useEmailWorkspace(mode, sessionKey, open);
  const { savePreferences, saveSignature, removeSignature, removeDraft } = useWorkspaceMutations(mode, sessionKey);
  const prefs = ws.preferences;
  const editorRef = useRef<RichComposerHandle>(null);
  const [editing, setEditing] = useState<WorkspaceSignature | "new" | null>(null);
  const [name, setName] = useState("");
  const [html, setHtml] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [imageError, setImageError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const uploadVersion = useRef(0);
  useEffect(() => {
    uploadVersion.current++;
    setEditing(null); setUploading(false);
    return () => { uploadVersion.current++; };
  }, [open, mode, sessionKey]);

  const uploadLogo = async (file?: File) => {
    if (!file) return;
    const version = ++uploadVersion.current;
    setUploading(true); setImageError(null);
    try {
      const logo = await uploadSignatureLogo(mode, file);
      if (version !== uploadVersion.current) return;
      const current = editorRef.current?.getHtml() ?? "";
      editorRef.current?.setHtml(`${current}<div><img src="${escapeHtml(logo.src)}" alt="Signature logo"></div>`);
    } catch (err) {
      if (version === uploadVersion.current) setImageError(err instanceof Error ? err.message : "Logo upload failed.");
    } finally { if (version === uploadVersion.current) setUploading(false); }
  };

  const setPref = (patch: Partial<WorkspacePreferences>) => {
    savePreferences.mutate(patch, {
      onError: err => toast.error("Setting not saved", { description: err instanceof Error ? err.message : String(err) }),
    });
  };

  const startEdit = (sig: WorkspaceSignature | "new") => {
    uploadVersion.current++; setUploading(false);
    setEditing(sig);
    setName(sig === "new" ? "" : sig.name);
    setHtml(sig === "new" ? "" : sig.html);
    setImageUrl(""); setImageError(null); setFormError(null);
  };

  const insertImage = () => {
    if (!isHttpsUrl(imageUrl)) {
      setImageError("Only HTTPS-hosted image URLs are supported. data:, file: and javascript: addresses are rejected.");
      return;
    }
    const current = editorRef.current?.getHtml() ?? "";
    editorRef.current?.setHtml(`${current}<div><img src="${escapeHtml(imageUrl.trim())}" alt=""></div>`);
    setImageUrl(""); setImageError(null);
  };

  const submit = () => {
    if (!editing || uploading) return;
    const trimmed = name.trim();
    if (!trimmed) { setFormError("Give the signature a name."); return; }
    const clean = sanitizeComposeHtml(editorRef.current?.getHtml() ?? html, { images: "https" });
    saveSignature.mutate(
      editing === "new" ? { name: trimmed, html: clean } : { id: editing.id, revision: editing.revision, name: trimmed, html: clean },
      {
        onSuccess: () => { toast.success("Signature saved"); setEditing(null); },
        onError: err => setFormError(err instanceof WorkspaceApiError && err.isConflict
          ? "This signature changed elsewhere. Close and reopen settings to reload it."
          : err instanceof Error ? err.message : String(err)),
      },
    );
  };

  const doDelete = (sig: WorkspaceSignature) => {
    removeSignature.mutate({ id: sig.id, revision: sig.revision }, {
      onSuccess: () => { setConfirmDelete(null); if (editing !== "new" && editing?.id === sig.id) setEditing(null); toast.success("Signature deleted"); },
      onError: err => toast.error("Signature not deleted", { description: err instanceof Error ? err.message : String(err) }),
    });
  };

  const sigSelect = (value: string | null, key: "defaultNewSignatureId" | "defaultReplySignatureId", label: string, testId: string) => (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <select value={value ?? ""} onChange={event => setPref({ [key]: event.target.value || null })} data-testid={testId} className={field}>
        <option value="">None</option>
        {ws.signatures.map(sig => <option key={sig.id} value={sig.id}>{sig.name}</option>)}
      </select>
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="email-settings-dialog">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">
            Email settings · {mode === "personal" ? "Personal mailbox" : "Tech Support mailbox"}
          </DialogTitle>
          {ws.workspace && <p className="text-xs text-muted-foreground">Applies to {ws.workspace.identity.mailboxEmail} for your account only.</p>}
        </DialogHeader>

        {ws.isLoading && <div className="space-y-2" data-testid="email-settings-loading"><div className="h-8 animate-pulse rounded bg-[#F0F2F5]" /><div className="h-8 animate-pulse rounded bg-[#F0F2F5]" /></div>}
        {ws.isError && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm" data-testid="email-settings-error">
            Settings could not be loaded: {ws.error instanceof Error ? ws.error.message : "unknown error"}.{" "}
            <button type="button" onClick={() => void ws.refetch()} className="font-semibold underline">Retry</button>
          </div>
        )}

        {ws.workspace && (
          <div className="space-y-6">
            <section className="space-y-3" aria-label="Composition">
              <h3 className="text-sm font-semibold">Composition</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-xs text-muted-foreground">Compose format
                  <select value={prefs.format} onChange={e => setPref({ format: e.target.value as "html" | "text" })} data-testid="pref-format" className={field}>
                    <option value="html">Rich text (HTML)</option>
                    <option value="text">Plain text</option>
                  </select>
                </label>
                <div className="grid grid-cols-[1fr_5rem] gap-2">
                  <label className="grid gap-1 text-xs text-muted-foreground">New message font
                    <select value={prefs.fontFamily} onChange={e => setPref({ fontFamily: e.target.value as WorkspacePreferences["fontFamily"] })} data-testid="pref-font-family" className={field}>
                      {["Aptos", "Calibri", "Arial"].map(f => <option key={f}>{f}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs text-muted-foreground">Size (pt)
                    <input type="number" min={8} max={28} value={prefs.fontSize} onChange={e => { const n = Number(e.target.value); if (n >= 8 && n <= 28) setPref({ fontSize: n }); }} data-testid="pref-font-size" className={field} />
                  </label>
                </div>
                <div className="grid grid-cols-[1fr_5rem] gap-2 sm:col-start-2">
                  <label className="grid gap-1 text-xs text-muted-foreground">Plain text font
                    <select value={prefs.plainFontFamily} onChange={e => setPref({ plainFontFamily: e.target.value as "Calibri" | "Arial" })} data-testid="pref-plain-font-family" className={field}>
                      {["Calibri", "Arial"].map(f => <option key={f}>{f}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs text-muted-foreground">Size (pt)
                    <input type="number" min={8} max={28} value={prefs.plainFontSize} onChange={e => { const n = Number(e.target.value); if (n >= 8 && n <= 28) setPref({ plainFontSize: n }); }} data-testid="pref-plain-font-size" className={field} />
                  </label>
                </div>
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={prefs.autosave} onChange={e => setPref({ autosave: e.target.checked })} data-testid="pref-autosave" className="mt-1 accent-primary" />
                <span>Autosave drafts to Microsoft 365 every minute while editing
                  <span className="block text-xs text-muted-foreground">TechDesk default, not an Outlook setting. Never longer than three minutes.</span></span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={prefs.markReadOnSelectionChange} onChange={e => setPref({ markReadOnSelectionChange: e.target.checked })} data-testid="pref-mark-read" className="mt-1 accent-primary" />
                <span>Mark a message read when I select a different message
                  <span className="block text-xs text-muted-foreground">Updates Microsoft 365 only. It never creates or accepts a case.</span></span>
              </label>
            </section>

            <section className="space-y-3" aria-label="Signatures">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Signatures</h3>
                <button type="button" onClick={() => startEdit("new")} data-testid="signature-new" className="inline-flex items-center gap-1 rounded-md border border-[#D7DBE0] px-2 py-1 text-xs font-medium hover:bg-[#F0F2F5]">
                  <Plus className="h-3.5 w-3.5" /> New signature
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {sigSelect(prefs.defaultNewSignatureId, "defaultNewSignatureId", "Default for new messages", "pref-sig-new")}
                {sigSelect(prefs.defaultReplySignatureId, "defaultReplySignatureId", "Default for replies and forwards", "pref-sig-reply")}
              </div>
              {ws.signatures.length === 0 && !editing && (
                <p className="rounded-md border border-dashed border-[#D7DBE0] p-4 text-center text-sm text-muted-foreground" data-testid="signature-empty">
                  No signatures yet. Messages are sent without one until you create and select one.
                </p>
              )}
              <ul className="space-y-2">
                {ws.signatures.map(sig => (
                  <li key={sig.id} className="rounded-md border border-[#E5E5EA]" data-testid={`signature-row-${sig.id}`}>
                    <div className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="truncate text-sm font-medium">{sig.name}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        <button type="button" onClick={() => startEdit(sig)} data-testid={`signature-edit-${sig.id}`} className="rounded px-2 py-1 text-xs hover:bg-[#F0F2F5]">Edit</button>
                        {confirmDelete === sig.id ? (
                          <>
                            <button type="button" onClick={() => doDelete(sig)} disabled={removeSignature.isPending} data-testid={`signature-confirm-delete-${sig.id}`} className="rounded bg-destructive px-2 py-1 text-xs font-semibold text-white">Delete</button>
                            <button type="button" onClick={() => setConfirmDelete(null)} className="rounded px-2 py-1 text-xs hover:bg-[#F0F2F5]">Keep</button>
                          </>
                        ) : (
                          <button type="button" aria-label={`Delete ${sig.name}`} onClick={() => setConfirmDelete(sig.id)} data-testid={`signature-delete-${sig.id}`} className="rounded p-1 text-muted-foreground hover:bg-[#F0F2F5] hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
                        )}
                      </span>
                    </div>
                    <div
                      className="border-t border-[#F0F2F5] bg-[#FAFBFC] px-3 py-2 text-sm"
                      data-testid={`signature-preview-${sig.id}`}
                      dangerouslySetInnerHTML={{ __html: sanitizeComposeHtml(sig.html, { images: "https" }) || "<em>Empty signature</em>" }}
                    />
                  </li>
                ))}
              </ul>

              {editing && (
                <div className="space-y-2 rounded-md border border-primary/30 p-3" data-testid="signature-form">
                  <input value={name} onChange={e => setName(e.target.value)} placeholder="Signature name" aria-label="Signature name" data-testid="signature-name" className={`${field} w-full`} />
                  <div className="h-40 overflow-hidden rounded-md border border-[#D7DBE0]">
                    <RichComposer
                      ref={editorRef} initialHtml={html} resetKey={editing === "new" ? "new" : editing.id}
                      onChange={() => undefined} format="html" fontFamily={prefs.fontFamily} fontSizePt={prefs.fontSize}
                      testIdPrefix="signature" placeholder="Signature text, links and HTTPS images" className="h-full"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input value={imageUrl} onChange={e => { setImageUrl(e.target.value); setImageError(null); }} placeholder="https://cdn.example.com/logo.png" aria-label="Signature image URL" data-testid="signature-image-url" className={`${field} min-w-0 flex-1`} />
                    <button type="button" onClick={insertImage} data-testid="signature-image-add" className="rounded-md border border-[#D7DBE0] px-2 py-1 text-xs font-medium hover:bg-[#F0F2F5]">Add image</button>
                  </div>
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    {uploading ? "Uploading and checking logo…" : "Upload a logo · PNG or JPEG, up to 2 MB"}
                    <input type="file" accept="image/png,image/jpeg" aria-label="Upload signature logo" data-testid="signature-logo-upload"
                      disabled={uploading || saveSignature.isPending} onChange={e => { void uploadLogo(e.target.files?.[0]); e.target.value = ""; }} />
                  </label>
                  {imageError && <p role="alert" className="text-xs text-destructive" data-testid="signature-image-error">{imageError}</p>}
                  {formError && <p role="alert" className="text-xs text-destructive" data-testid="signature-form-error">{formError}</p>}
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => { uploadVersion.current++; setUploading(false); setEditing(null); }} className="rounded-md border border-[#D7DBE0] px-3 py-1.5 text-sm hover:bg-[#F0F2F5]">Cancel</button>
                    <button type="button" onClick={submit} disabled={saveSignature.isPending || uploading} data-testid="signature-save" className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
                      {saveSignature.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save signature
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-2" aria-label="Saved drafts">
              <h3 className="text-sm font-semibold">Saved drafts</h3>
              {ws.workspace.drafts.length === 0 ? (
                <p className="text-sm text-muted-foreground" data-testid="drafts-empty">No saved drafts for this mailbox.</p>
              ) : (
                <ul className="space-y-1.5">
                  {ws.workspace.drafts.map(draft => (
                    <li key={draft.id} className="flex items-center justify-between gap-2 rounded-md border border-[#E5E5EA] px-3 py-2 text-sm" data-testid={`draft-row-${draft.id}`}>
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{ACTION_LABEL[draft.action]}{draft.caseId ? ` · ${draft.caseId}` : ""}
                          <span className="ml-2 text-xs text-muted-foreground">{new Date(draft.updatedAt).toLocaleString()}</span></span>
                      </span>
                      <span className="flex shrink-0 gap-1">
                        <button type="button" onClick={() => resume(draft)} data-testid={`draft-resume-${draft.id}`} className="rounded px-2 py-1 text-xs font-medium text-primary hover:bg-[#E8EEFF]">Resume</button>
                        <button type="button" onClick={() => removeDraft.mutate({ id: draft.id, revision: draft.revision }, { onError: err => toast.error("Draft not deleted", { description: err instanceof Error ? err.message : String(err) }) })} data-testid={`draft-delete-${draft.id}`} className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-[#F0F2F5] hover:text-destructive">Delete</button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
