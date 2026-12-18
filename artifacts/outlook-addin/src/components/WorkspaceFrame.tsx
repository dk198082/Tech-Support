import { useEffect, useRef, useState } from "react";
import { getSessionToken } from "@/lib/companion-api";
import { openCaseMessageInOutlook, openLargerView, replyInOutlook } from "@/lib/office-host";
import type { MessageRef } from "@/hooks/use-companion";

/** The highlighted Outlook email and the case it is verified to be linked to. */
export type WorkspaceReplySource = { caseId: string; reference: MessageRef; subject: string };

const REPLY_OPENED = "Reply opened. Open TechDesk in the reply's compose window to apply the verified case number.";

/** Separate document: the existing desktop CSS cannot leak into the add-in or vice versa. */
export function WorkspaceFrame({ caseId, onDisconnect, active = true, selectionKey, refreshKey = 0, fill = false, reply = null }: {
  caseId: string | null;
  onDisconnect: () => void;
  active?: boolean;
  selectionKey?: string;
  refreshKey?: number;
  fill?: boolean;
  reply?: WorkspaceReplySource | null;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [handshake, setHandshake] = useState(0);
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyStatus, setReplyStatus] = useState("");
  const [openMessageState, setOpenMessageState] = useState<{ caseId: string | null; busy: boolean; status: string }>({
    caseId: null, busy: false, status: "",
  });
  const replyKey = reply ? `${reply.caseId}|${reply.reference.mode}|${reply.reference.messageId}` : "";
  const replyGeneration = useRef(0);
  const openGeneration = useRef(0);
  const current = useRef({ caseId, onDisconnect, active, reply, replyKey, busy: replyBusy, openBusy: openMessageState.busy });
  current.current = { caseId, onDisconnect, active, reply, replyKey, busy: replyBusy, openBusy: openMessageState.busy };

  // A different linked email invalidates any pending reply and its eventual result.
  useEffect(() => {
    replyGeneration.current++;
    openGeneration.current++;
    setReplyBusy(false);
    setReplyStatus("");
    setOpenMessageState({ caseId: null, busy: false, status: "" });
  }, [replyKey]);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === "techdesk-workspace-ready") {
        frame.current?.contentWindow?.postMessage({
          type: "techdesk-workspace-auth",
          token: getSessionToken(),
          caseId: current.current.caseId,
        }, window.location.origin);
        setReady(true);
        // A reloaded frame must receive the reply state again.
        setHandshake(value => value + 1);
      }
      if (event.data?.type === "techdesk-workspace-logout") current.current.onDisconnect();
      if (event.data?.type === "techdesk-workspace-open-larger"
        && (event.data.caseId === null || (typeof event.data.caseId === "string" && event.data.caseId.trim()))) {
        openLargerView(event.data.caseId);
      }
      if (event.data?.type === "techdesk-workspace-open-message"
        && typeof event.data.caseId === "string" && event.data.caseId.trim()
        && typeof event.data.messageId === "string" && event.data.messageId.trim()) {
        const { active: isActive, openBusy } = current.current;
        if (!isActive || openBusy) return;
        const targetCaseId = event.data.caseId.trim();
        const generation = ++openGeneration.current;
        current.current.openBusy = true;
        setOpenMessageState({ caseId: targetCaseId, busy: true, status: "" });
        const subject = typeof event.data.subject === "string" ? event.data.subject : "";
        void openCaseMessageInOutlook(event.data.messageId.trim(), subject).then(
          (msg) => { if (generation === openGeneration.current) setOpenMessageState({ caseId: targetCaseId, busy: false, status: msg }); },
          (error) => {
            if (generation === openGeneration.current) {
              setOpenMessageState({
                caseId: targetCaseId,
                busy: false,
                status: error instanceof Error ? error.message : "Outlook could not open that email. Select it directly in Outlook to reply.",
              });
            }
          },
        );
      }
      if (event.data?.type === "techdesk-workspace-reply") {
        const { reply: source, caseId: selected, active: isActive, busy } = current.current;
        // Reply only to the currently selected email's linked case, which must also be the case displayed.
        if (!source || !isActive || busy || typeof event.data.caseId !== "string"
          || event.data.caseId !== source.caseId || selected !== source.caseId) return;
        const generation = ++replyGeneration.current;
        current.current.busy = true;
        setReplyBusy(true); setReplyStatus("");
        void replyInOutlook(source.reference, source.caseId).then(
          () => { if (generation === replyGeneration.current) setReplyStatus(REPLY_OPENED); },
          (error) => {
            if (generation === replyGeneration.current) {
              setReplyStatus(error instanceof Error ? error.message : "Outlook could not open the reply. Try again.");
            }
          },
        ).finally(() => { if (generation === replyGeneration.current) setReplyBusy(false); });
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  useEffect(() => {
    if (ready && active) frame.current?.contentWindow?.postMessage({
      type: "techdesk-workspace-select", caseId, ...(refreshKey ? { refresh: true } : {}),
    }, window.location.origin);
  }, [caseId, ready, active, selectionKey, refreshKey]);
  const available = !!reply && active && caseId === reply.caseId;
  useEffect(() => {
    if (!ready) return;
    frame.current?.contentWindow?.postMessage({
      type: "techdesk-workspace-reply-state",
      available,
      caseId: available ? reply!.caseId : null,
      ...(available ? { selectedMessageId: reply!.reference.messageId } : {}),
      subject: available ? reply!.subject : "",
      busy: available && replyBusy,
      status: available ? replyStatus : "",
    }, window.location.origin);
  }, [ready, handshake, available, replyKey, reply?.subject, replyBusy, replyStatus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready) return;
    frame.current?.contentWindow?.postMessage({
      type: "techdesk-workspace-open-message-state",
      caseId: active ? openMessageState.caseId : null,
      busy: active && openMessageState.busy,
      status: active ? openMessageState.status : "",
    }, window.location.origin);
  }, [ready, handshake, active, openMessageState]);
  return <iframe ref={frame} title="TechDesk workspace" src="/?outlookWorkspace=1"
    style={{ width: "100%", height: fill ? "100%" : "100dvh", minHeight: 0, border: 0, display: "block", background: "white" }} />;
}
