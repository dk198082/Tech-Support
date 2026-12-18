import { useCallback, useEffect, useRef, useState } from "react";
import type { InboxMode } from "../lib/mailbox-api";
import {
  WorkspaceApiError, createDraft, fetchWorkspace, deleteDraft, getDraft, saveDraft,
  type DraftInput, type DraftSummary, type FullDraft,
} from "../lib/email-workspace-api";

export type DraftStatus = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
export const AUTOSAVE_INTERVAL_MS = 60_000; // well under the 3 minute ceiling

interface Options {
  mode: InboxMode;
  contextKey: string;
  enabled: boolean;
  autosave: boolean;
  /** Drafts known to the workspace; undefined until loaded. */
  drafts: DraftSummary[] | undefined;
  workspaceSettled: boolean;
  getInput: () => DraftInput;
}

/** Microsoft-backed draft lifecycle. Content only ever lives in the editor and on the server. */
export function useComposeDraft(opts: Options) {
  const { mode, contextKey, enabled, autosave, drafts, workspaceSettled } = opts;
  const getInputRef = useRef(opts.getInput);
  getInputRef.current = opts.getInput;

  const [status, setStatus] = useState<DraftStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [resumed, setResumed] = useState<FullDraft | null>(null);
  const [resuming, setResuming] = useState(true);
  const ref = useRef<{ id: string; revision: number } | null>(null);
  const editCount = useRef(0);
  const dirty = useRef(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const resumedFor = useRef<string | null>(null);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  // Resume the exact-context draft once per context.
  useEffect(() => {
    if (!enabled) { resumedFor.current = null; setResuming(true); return; }
    if (!enabled || !workspaceSettled || resumedFor.current === contextKey) return;
    resumedFor.current = contextKey;
    ref.current = null;
    dirty.current = false;
    editCount.current = 0;
    setStatus("idle"); setError(null); setResumed(null);
    let cancelled = false;
    setResuming(true);
    // Ask the server for the freshest draft list so a draft saved elsewhere (or before a reload) is found.
    fetchWorkspace(mode)
      .then(fresh => fresh.drafts, () => draftsRef.current ?? [])
      .then(list => {
        const existing = list.find(d => d.contextKey === contextKey);
        if (!existing) return null;
        return getDraft(mode, existing.id);
      })
      .then(full => {
        if (cancelled || !full) return;
        ref.current = { id: full.id, revision: full.revision };
        setResumed(full); setStatus("saved"); setSavedAt(new Date(full.updatedAt));
      })
      .catch(err => {
        if (cancelled) return;
        setStatus("error");
        setError(`Saved draft could not be loaded: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => { if (!cancelled) setResuming(false); });
    return () => { cancelled = true; };
  }, [enabled, workspaceSettled, contextKey, mode]);

  useEffect(() => {
    if (!enabled) resumedFor.current = null;
  }, [enabled]);

  const markDirty = useCallback(() => {
    editCount.current += 1;
    dirty.current = true;
    setStatus(prev => (prev === "saving" || prev === "conflict" ? prev : "dirty"));
  }, []);

  const markClean = useCallback(() => { dirty.current = false; ref.current = null; setStatus("idle"); }, []);

  const saveNow = useCallback((): Promise<{ id: string; revision: number } | null> => {
    const run = async () => {
      if (!dirty.current && ref.current) return ref.current;
      const seen = editCount.current;
      setStatus("saving"); setError(null);
      const input = getInputRef.current();
      try {
        const saved = ref.current
          ? await saveDraft(mode, ref.current.id, { ...input, revision: ref.current.revision })
          : await createDraft(mode, input);
        ref.current = { id: saved.id, revision: saved.revision };
        const stillClean = seen === editCount.current;
        if (stillClean) dirty.current = false;
        setStatus(stillClean ? "saved" : "dirty");
        setSavedAt(new Date());
        return ref.current;
      } catch (err) {
        // A create can reach Microsoft even if its response is lost. Discover
        // only the actor-owned metadata ID; never replace the current editor.
        if (!ref.current) {
          try {
            const fresh = await fetchWorkspace(mode);
            const existing = fresh.drafts.find(d => d.contextKey === getInputRef.current().contextKey);
            if (existing) ref.current = { id: existing.id, revision: existing.revision };
          } catch { /* Keep the original save error and all unsaved text. */ }
        }
        const conflict = err instanceof WorkspaceApiError && err.isConflict;
        setStatus(conflict ? "conflict" : "error");
        setError(conflict
          ? "This draft was changed elsewhere. Your edits are kept here; reload the saved version to reconcile."
          : `Draft not saved: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    };
    const next = chain.current.then(run, run);
    chain.current = next.catch(() => null);
    return next;
  }, [mode]);

  const reload = useCallback(async () => {
    const current = ref.current;
    const target = current?.id ?? draftsRef.current?.find(d => d.contextKey === contextKey)?.id;
    if (!target) return;
    try {
      const full = await getDraft(mode, target);
      ref.current = { id: full.id, revision: full.revision };
      dirty.current = false;
      setResumed(full); setStatus("saved"); setError(null); setSavedAt(new Date(full.updatedAt));
    } catch (err) {
      setStatus("error");
      setError(`Could not reload the saved draft: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [contextKey, mode]);

  const discard = useCallback(async (): Promise<boolean> => {
    if (ref.current) {
      try { await deleteDraft(mode, ref.current.id, ref.current.revision); }
      catch (err) {
        setStatus("error");
        setError(`Draft not discarded: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    }
    dirty.current = false; ref.current = null; setStatus("idle");
    return true;
  }, [mode]);

  useEffect(() => {
    if (!enabled || !autosave) return;
    const timer = window.setInterval(() => {
      if (dirty.current) void saveNow();
    }, AUTOSAVE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [enabled, autosave, saveNow]);

  useEffect(() => {
    if (!enabled) return;
    const handler = (event: BeforeUnloadEvent) => {
      if (!dirty.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [enabled]);

  return {
    status, error, savedAt, resumed, resuming,
    isDirty: () => dirty.current,
    markDirty, markClean, saveNow, discard, reload,
  };
}
