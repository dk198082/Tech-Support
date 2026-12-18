import { useCallback, useEffect, useRef, useState } from "react";
import type { DraftPreparation } from "@workspace/api-client-react";
import type { InboxMode } from "../lib/mailbox-api";
import { fetchDraftPreparation, cancelDraftPreparation } from "../lib/email-workspace-api";

/** Observe the existing send request; never start or retry delivery from polling. */
export function useDraftPreparation(mode: InboxMode, scopeKey = "") {
  const [attempt, setAttempt] = useState<{ id: string; revision: number } | null>(null);
  const [progress, setProgress] = useState<DraftPreparation | null>(null);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const generation = useRef(0);
  const active = useRef(false);
  const start = useCallback((draft: { id: string; revision: number }) => {
    generation.current++;
    active.current = true;
    setProgress(null); setError(""); setCancelling(false); setAttempt({ id: draft.id, revision: draft.revision });
  }, []);
  const stop = useCallback(() => {
    generation.current++;
    active.current = false;
    setAttempt(null); setProgress(null); setError(""); setCancelling(false);
  }, []);
  useEffect(() => {
    stop();
    return () => { generation.current++; active.current = false; };
  }, [mode, scopeKey, stop]);
  useEffect(() => {
    if (!attempt) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [attempt]);
  useEffect(() => {
    if (!attempt) return;
    const current = generation.current;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await fetchDraftPreparation(mode, attempt.id, attempt.revision);
        if (!disposed && current === generation.current) { setProgress(value); setError(""); }
      } catch {
        if (!disposed && current === generation.current) setError("Progress is temporarily unavailable. The send may still be running; do not retry.");
      } finally {
        if (!disposed && current === generation.current) timer = setTimeout(poll, 1000);
      }
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [attempt, mode]);
  const cancel = useCallback(async () => {
    if (!attempt || cancelling) return;
    const current = generation.current;
    setCancelling(true);
    try {
      const value = await cancelDraftPreparation(mode, attempt.id, attempt.revision);
      if (current === generation.current) { setProgress(value); setError(""); }
    } catch (error) {
      if (current === generation.current) {
        setError(error instanceof Error ? error.message : "Cancellation could not be confirmed. Do not retry sending.");
        setCancelling(false);
      }
    }
  }, [attempt, cancelling, mode]);
  return { start, stop, progress, error, cancelling, cancel, monitoring: attempt !== null, isActive: () => active.current };
}
