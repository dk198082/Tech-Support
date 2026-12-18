import { useCallback, useEffect, useRef, useState } from "react";
import type { QuickStep } from "@workspace/api-client-react";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";

export type RecordedQuickStepAction = QuickStep["action"];
export type StartQuickStepRecording = (
  complete: (action: RecordedQuickStepAction | null) => void,
) => void;

/** Capture one semantic action, not case-specific IDs or a replay of raw clicks. */
export function useQuickStepActionRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const completion = useRef<Parameters<StartQuickStepRecording>[0] | null>(null);

  const startRecording = useCallback<StartQuickStepRecording>((complete) => {
    if (!LEGACY_COMMUNICATION_UI) { complete(null); return; }
    completion.current = complete;
    setIsRecording(true);
  }, []);

  const finish = useCallback((action: RecordedQuickStepAction | null) => {
    const complete = completion.current;
    if (!complete) return false;
    completion.current = null;
    setIsRecording(false);
    complete(action);
    return true;
  }, []);

  const recordAction = useCallback((action: RecordedQuickStepAction) => LEGACY_COMMUNICATION_UI ? finish(action) : false, [finish]);
  const cancelRecording = useCallback(() => { finish(null); }, [finish]);

  useEffect(() => {
    if (!isRecording) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelRecording();
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, [isRecording, cancelRecording]);

  return { isRecording, startRecording, recordAction, cancelRecording };
}
