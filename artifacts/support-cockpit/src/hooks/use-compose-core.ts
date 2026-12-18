import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RichComposerHandle } from "../components/RichComposer";
import { useEmailWorkspace } from "./use-email-workspace";
import { useDraftPreparation } from "./use-draft-preparation";
import { useComposeDraft } from "./use-compose-draft";
import { registerComposeGuard } from "../lib/compose-guard";
import type { InboxMode } from "../lib/mailbox-api";
import type { DraftAction, DraftInput } from "../lib/email-workspace-api";
import {
  applySignature, authoredText, htmlToText, initialEditorHtml, mentionsAttachment, wrapForSend,
} from "../lib/rich-html";

export interface ComposeFields {
  subject: string; to: string[]; cc: string[]; bcc: string[]; attachmentRefs: unknown[];
}

interface Params {
  mode: InboxMode;
  sessionKey: string | undefined;
  contextKey: string;
  action: DraftAction;
  caseId?: string;
  sourceMessageId?: string;
  active: boolean;
  quoteHtml: string;
  fields: () => ComposeFields;
}

/** Shared compose behavior: preferences, signature block, draft lifecycle, close and attachment guards. */
export function useComposeCore(p: Params) {
  const delivery = useDraftPreparation(p.mode, `${p.sessionKey ?? "anonymous"}:${p.contextKey}`);
  const ws = useEmailWorkspace(p.mode, p.sessionKey, p.active);
  const prefs = ws.preferences;
  const editorRef = useRef<RichComposerHandle>(null);
  const [signatureId, setSignatureId] = useState<string | null>(null);
  const [authored, setAuthored] = useState("");
  const [closeIntent, setCloseIntent] = useState<(() => void) | null>(null);
  const [attachIntent, setAttachIntent] = useState<(() => void) | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const fieldsRef = useRef(p.fields);
  fieldsRef.current = p.fields;
  const signatureIdRef = useRef<string | null>(null);
  signatureIdRef.current = signatureId;

  const lastHtmlRef = useRef("");
  const getInput = useCallback((): DraftInput => {
    const html = editorRef.current?.getHtml() ?? lastHtmlRef.current;
    const f = fieldsRef.current();
    return {
      contextKey: p.contextKey, ...(p.caseId ? { caseId: p.caseId } : {}),
      ...(p.sourceMessageId ? { sourceMessageId: p.sourceMessageId } : {}),
      action: p.action, ...f, html, text: htmlToText(html), signatureId: signatureIdRef.current,
    };
  }, [p.action, p.caseId, p.contextKey, p.sourceMessageId]);

  const draft = useComposeDraft({
    mode: p.mode, contextKey: p.contextKey, enabled: p.active, autosave: prefs.autosave,
    drafts: ws.drafts, workspaceSettled: ws.settled, getInput,
  });
  const resumed = draft.resumed;
  const defaultSigId = p.action === "new" ? prefs.defaultNewSignatureId : prefs.defaultReplySignatureId;
  const defaultSig = ws.signatures.find(s => s.id === defaultSigId) ?? null;
  const ready = ws.settled && !draft.resuming;

  const initialHtml = useMemo(
    () => resumed ? resumed.html : applySignature(initialEditorHtml(p.quoteHtml), defaultSig?.html ?? null, defaultSig?.id),
    [resumed, p.quoteHtml, defaultSig],
  );
  const resetKey = `${p.contextKey}|${ready ? "r" : "p"}|${resumed ? `${resumed.id}.${resumed.revision}` : ""}`;

  const suppress = useRef(true);
  const lastKey = useRef(resetKey);
  if (lastKey.current !== resetKey) { lastKey.current = resetKey; suppress.current = true; }
  const defaultSigRef = useRef(defaultSig);
  defaultSigRef.current = defaultSig;
  useEffect(() => {
    setSignatureId(resumed ? resumed.signatureId : defaultSigRef.current?.id ?? null);
  }, [resetKey, resumed]);

  const onEditorChange = useCallback((html: string) => {
    lastHtmlRef.current = html;
    setAuthored(authoredText(html));
    if (suppress.current) { suppress.current = false; return; }
    draft.markDirty();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.markDirty]);

  const changeSignature = useCallback((id: string | null) => {
    const sig = ws.signatures.find(s => s.id === id) ?? null;
    suppress.current = false;
    setSignatureId(sig?.id ?? null);
    editorRef.current?.setHtml(applySignature(editorRef.current.getHtml(), sig?.html ?? null, sig?.id));
    draft.markDirty();
  }, [draft, ws.signatures]);

  const textMode = prefs.format === "text";
  const fontFamily = textMode ? prefs.plainFontFamily : prefs.fontFamily;
  const fontSizePt = textMode ? prefs.plainFontSize : prefs.fontSize;

  /** Persist the current editor before a send so the server can claim the draft. */
  const saveForSend = useCallback(async () => {
    draft.markDirty();
    return draft.saveNow();
  }, [draft]);

  const buildBodies = useCallback(() => {
    const html = editorRef.current?.getHtml() ?? "";
    return {
      body: htmlToText(html),
      ...(textMode ? {} : { bodyHtml: wrapForSend(html, fontFamily, fontSizePt) }),
    };
  }, [fontFamily, fontSizePt, textMode]);

  /** Forgotten-attachment check uses new authored text only; never quoted history. */
  const guardAttachment = useCallback((hasAttachments: boolean, proceed: () => void) => {
    if (!hasAttachments && mentionsAttachment(authoredText(editorRef.current?.getHtml() ?? ""))) {
      setAttachIntent(() => proceed);
      return;
    }
    proceed();
  }, []);

  const requestClose = useCallback((close: () => void) => {
    if (delivery.isActive()) return;
    if (draft.isDirty()) setCloseIntent(() => close);
    else close();
  }, [draft, delivery]);

  // Register with the app navigation guard (case switch, view change, inbox switch).
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  const isDirtyRef = useRef(draft.isDirty);
  isDirtyRef.current = () => delivery.isActive() || draft.isDirty();
  useEffect(() => {
    if (!p.active) return;
    return registerComposeGuard({
      isDirty: () => isDirtyRef.current(),
      confirm: go => requestCloseRef.current(go),
    });
  }, [p.active]);

  const [reloadPending, setReloadPending] = useState(false);
  /** Reloading the saved version replaces the editor, so unsaved edits need explicit consent. */
  const requestReload = useCallback(() => {
    if (delivery.isActive()) return;
    if (draft.isDirty()) setReloadPending(true);
    else void draft.reload();
  }, [draft, delivery]);

  const closeSave = useCallback(async () => {
    if (!closeIntent) return;
    setCloseBusy(true);
    const saved = await draft.saveNow();
    setCloseBusy(false);
    if (saved) { const go = closeIntent; setCloseIntent(null); draft.markClean(); go(); }
  }, [closeIntent, draft]);

  const closeDiscard = useCallback(async () => {
    if (!closeIntent) return;
    setCloseBusy(true);
    const ok = await draft.discard();
    setCloseBusy(false);
    if (ok) { const go = closeIntent; setCloseIntent(null); go(); }
  }, [closeIntent, draft]);

  return {
    delivery,
    loading: !ready,
    ws, prefs, editorRef, signatureId, changeSignature, authored, draft,
    initialHtml, resetKey, onEditorChange, textMode, fontFamily, fontSizePt,
    saveForSend, buildBodies, guardAttachment, requestClose, requestReload,
    guards: {
      closeOpen: closeIntent !== null, closeBusy, draftError: draft.error,
      onCloseSave: () => void closeSave(), onCloseDiscard: () => void closeDiscard(), onCloseKeep: () => setCloseIntent(null),
      reloadOpen: reloadPending,
      onReloadConfirm: () => { setReloadPending(false); void draft.reload(); },
      onReloadCancel: () => setReloadPending(false),
      attachOpen: attachIntent !== null,
      onSendAnyway: () => { const go = attachIntent; setAttachIntent(null); go?.(); },
      onAttachCancel: () => setAttachIntent(null),
    },
  };
}
