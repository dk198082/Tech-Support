/**
 * RichComposer - shared contentEditable editor + formatting toolbar used by the
 * inbox compose dialog and the case compose pane. Output is always passed through
 * the allowlist sanitizer; pasted local images are refused with a visible message.
 */
import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState,
  type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent, type ReactNode,
} from "react";
import { Bold, Italic, Underline, Link2, List, Settings2 } from "lucide-react";
import type { WorkspaceSignature } from "../lib/email-workspace-api";
import { FONT_STACKS, escapeHtml, isSafeLinkUrl, sanitizeComposeHtml } from "../lib/rich-html";
import { renderDraftImages, restoreDraftImages, type DraftImageContext } from "../lib/draft-image-preview";

export interface RichComposerHandle {
  getHtml: () => string;
  setHtml: (html: string) => void;
  focus: (atStart?: boolean) => void;
}

interface Props {
  draftImages?: DraftImageContext;
  initialHtml: string;
  /** Changing this re-initializes the editor content. */
  resetKey: string | number;
  onChange: (html: string) => void;
  format: "html" | "text";
  fontFamily: string;
  fontSizePt: number;
  /** Prefix for data-testids: `${prefix}-format-b`, `${prefix}-body`, ... */
  testIdPrefix: string;
  placeholder?: string;
  toolbarRight?: ReactNode;
  signatures?: WorkspaceSignature[];
  signatureId?: string | null;
  onSignatureChange?: (id: string | null) => void;
  onOpenSettings?: () => void;
  editorClassName?: string;
  toolbarClassName?: string;
  className?: string;
}

export const UNSUPPORTED_PASTE_MESSAGE =
  "Pasted or dropped images cannot be embedded. Attach the file instead, or use an HTTPS-hosted image URL in a signature.";

export function normalizeLinkInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return isSafeLinkUrl(candidate) ? candidate : null;
}

export const RichComposer = forwardRef<RichComposerHandle, Props>(function RichComposer(props, handleRef) {
  const {
    initialHtml, resetKey, onChange, format, fontFamily, fontSizePt, testIdPrefix, placeholder = "Type your email…",
    toolbarRight, signatures, signatureId, onSignatureChange, onOpenSettings,
    editorClassName = "", toolbarClassName = "", className = "",
  } = props;
  const editorRef = useRef<HTMLDivElement>(null);
  const imageOriginals = useRef(new Map<string, string>());
  const imageContext = useRef(props.draftImages);
  imageContext.current = props.draftImages;
  const imageContextKey = JSON.stringify(props.draftImages);
  const savedRange = useRef<Range | null>(null);
  const initialRef = useRef(initialHtml);
  initialRef.current = initialHtml;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [empty, setEmpty] = useState(true);
  const isText = format === "text";

  const refreshEmpty = useCallback(() => {
    const el = editorRef.current;
    setEmpty(!el || (el.textContent ?? "").trim() === "" && !el.querySelector("img,hr"));
  }, []);

  const getHtml = useCallback(() => restoreDraftImages(editorRef.current?.innerHTML ?? "", imageOriginals.current), []);
  const renderHtml = useCallback((html: string) => {
    const el = editorRef.current;
    if (!el) return;
    const rendered = renderDraftImages(html, imageContext.current);
    imageOriginals.current = rendered.originals;
    el.innerHTML = rendered.html;
    refreshEmpty();
  }, [refreshEmpty]);
  const setHtml = useCallback((html: string) => {
    renderHtml(html);
    onChangeRef.current(getHtml());
  }, [renderHtml, getHtml]);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    setHtml(initialRef.current);
  }, [resetKey, setHtml]);

  useEffect(() => {
    // Metadata can arrive after initialization. Never replace in-progress edits.
    renderHtml(getHtml());
  }, [imageContextKey, renderHtml, getHtml]);

  useImperativeHandle(handleRef, () => ({
    getHtml,
    setHtml,
    focus: (atStart = false) => {
      const el = editorRef.current;
      if (!el) return;
      el.focus();
      if (!atStart) return;
      const range = document.createRange();
      range.setStart(el, 0);
      range.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    },
  }), [setHtml, getHtml]);

  const exec = (command: string, value?: string) => {
    editorRef.current?.focus();
    if (typeof document.execCommand === "function") document.execCommand(command, false, value);
    const el = editorRef.current;
    if (el) { refreshEmpty(); onChangeRef.current(getHtml()); }
  };

  const rememberSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRange.current = sel.getRangeAt(0).cloneRange();
    }
  };

  const applyLink = () => {
    const url = normalizeLinkInput(linkValue);
    if (!url) { setLinkError("Enter an http(s) or mailto address."); return; }
    const sel = window.getSelection();
    if (savedRange.current) { sel?.removeAllRanges(); sel?.addRange(savedRange.current); }
    const hasSelection = Boolean(sel && sel.toString());
    if (hasSelection) exec("createLink", url);
    else exec("insertHTML", `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`);
    setLinkOpen(false); setLinkValue(""); setLinkError(null);
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const data = event.clipboardData;
    const hasImageFile = Array.from(data.files ?? []).length > 0 || Array.from(data.items ?? []).some(item => item.kind === "file");
    const html = data.getData("text/html");
    const text = data.getData("text/plain");
    if (hasImageFile && !text && !html) {
      event.preventDefault();
      setNotice(UNSUPPORTED_PASTE_MESSAGE);
      return;
    }
    event.preventDefault();
    if (!isText && html) {
      if (/<img\b/i.test(html)) setNotice(UNSUPPORTED_PASTE_MESSAGE);
      const clean = sanitizeComposeHtml(html, { images: "none" });
      if (clean.trim()) { exec("insertHTML", clean); return; }
    }
    if (text) exec("insertText", text);
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (event.dataTransfer?.files?.length) {
      event.preventDefault();
      setNotice(UNSUPPORTED_PASTE_MESSAGE);
    }
  };

  const fmt = (command: string) => (event: React.MouseEvent) => { event.preventDefault(); if (!isText) exec(command); };
  const buttons = [
    ["b", Bold, "bold", "Bold"], ["i", Italic, "italic", "Italic"], ["u", Underline, "underline", "Underline"],
  ] as const;
  const btn = "p-1.5 rounded hover:bg-[#F0F2F5] text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div className={`flex min-h-0 flex-col ${className}`}>
      <div className={`flex items-center justify-between px-2 pt-1.5 pb-1 border-b border-[#F0F2F5] shrink-0 ${toolbarClassName}`}>
        <div className="flex items-center gap-0.5">
          {buttons.map(([tag, Icon, command, label]) => (
            <button
              key={tag} type="button" disabled={isText} aria-label={label} title={label}
              onMouseDown={fmt(command)} data-testid={`${testIdPrefix}-format-${tag}`} className={btn}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
          <button
            type="button" disabled={isText} aria-label="Bulleted list" title="Bulleted list"
            onMouseDown={fmt("insertUnorderedList")} data-testid={`${testIdPrefix}-format-list`} className={btn}
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button" disabled={isText} aria-label="Insert link" title="Insert link"
            onMouseDown={event => { event.preventDefault(); rememberSelection(); setLinkOpen(open => !open); }}
            data-testid={`${testIdPrefix}-format-link`} className={btn}
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
          {signatures && onSignatureChange && (
            <select
              value={signatureId ?? ""} aria-label="Signature"
              onChange={event => onSignatureChange(event.target.value || null)}
              data-testid={`${testIdPrefix}-signature-select`}
              className="ml-1 max-w-[9rem] rounded border border-transparent bg-transparent py-1 text-xs text-muted-foreground hover:border-[#D7DBE0] focus:outline-none"
            >
              <option value="">Signature: None</option>
              {signatures.map(sig => <option key={sig.id} value={sig.id}>{sig.name}</option>)}
            </select>
          )}
          {onOpenSettings && (
            <button
              type="button" onClick={onOpenSettings} aria-label="Email settings" title="Email settings and signatures"
              data-testid={`${testIdPrefix}-open-settings`} className={btn}
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-1">{toolbarRight}</div>
      </div>

      {linkOpen && (
        <div className="flex items-center gap-2 border-b border-[#F0F2F5] bg-[#FAFBFC] px-3 py-1.5 text-xs" data-testid={`${testIdPrefix}-link-form`}>
          <input
            autoFocus value={linkValue} aria-label="Link address" placeholder="https://example.com"
            onChange={event => { setLinkValue(event.target.value); setLinkError(null); }}
            onKeyDown={event => {
              if (event.key === "Enter") { event.preventDefault(); applyLink(); }
              if (event.key === "Escape") { event.stopPropagation(); setLinkOpen(false); }
            }}
            data-testid={`${testIdPrefix}-link-input`}
            className="min-w-0 flex-1 rounded border border-[#D7DBE0] px-2 py-1 outline-none focus:border-primary"
          />
          <button type="button" onClick={applyLink} data-testid={`${testIdPrefix}-link-apply`} className="rounded bg-primary px-2 py-1 font-semibold text-white">Apply</button>
          <button type="button" onClick={() => setLinkOpen(false)} className="rounded px-2 py-1 text-muted-foreground hover:bg-[#F0F2F5]">Cancel</button>
          {linkError && <span role="alert" className="text-destructive">{linkError}</span>}
        </div>
      )}

      {notice && (
        <div role="status" data-testid={`${testIdPrefix}-paste-notice`} className="flex items-start justify-between gap-2 border-b border-[#F0E3B8] bg-[#FFF8E1] px-3 py-1.5 text-xs text-[#6B5200]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 font-semibold underline">Dismiss</button>
        </div>
      )}

      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {empty && (
          <div aria-hidden className="pointer-events-none absolute left-3 top-2.5 text-sm text-muted-foreground">{placeholder}</div>
        )}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Message body"
          spellCheck
          data-testid={`${testIdPrefix}-body`}
          onInput={() => {
            const el = editorRef.current;
            if (!el) return;
            refreshEmpty();
            onChangeRef.current(getHtml());
          }}
          onPaste={handlePaste}
          onDrop={handleDrop}
          onErrorCapture={event => {
            const target = event.target;
            if (target instanceof HTMLImageElement && imageOriginals.current.has(target.getAttribute("src") ?? "")) {
              setNotice("An Outlook inline image could not be previewed. It is still preserved for saving and sending. Reload the saved draft or view it in Outlook.");
            }
          }}
          onKeyUp={rememberSelection}
          onMouseUp={rememberSelection}
          style={{ fontFamily: FONT_STACKS[fontFamily] ?? FONT_STACKS.Calibri, fontSize: `${fontSizePt}pt` }}
          className={`min-h-full px-3 py-2.5 text-sm focus:outline-none [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_td]:border [&_td]:px-1 ${editorClassName}`}
        />
      </div>
    </div>
  );
});
