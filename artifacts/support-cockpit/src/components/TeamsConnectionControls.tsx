import { useEffect, useRef, useState } from "react";
import { Link2, LogOut } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetMicrosoftAuthStatusQueryKey,
  getListTeamsThreadsQueryKey,
  useDisconnectMicrosoftAccount,
  useGetMicrosoftAuthStatus,
} from "@workspace/api-client-react";

interface Props {
  caseId?: string;
}

export function TeamsConnectionControls({ caseId }: Props) {
  const queryClient = useQueryClient();
  const [disconnectConfirm, setDisconnectConfirm] = useState(false);
  const popupMessageReceivedRef = useRef(false);
  const msStatusQuery = useGetMicrosoftAuthStatus({
    query: {
      queryKey: getGetMicrosoftAuthStatusQueryKey(),
      staleTime: 60_000,
    },
  });
  const msStatus = msStatusQuery.data;
  const msConnected = !!msStatus?.connected;
  const reconnectRequired = !!msStatus?.reconnectRequired;
  const disconnectMutation = useDisconnectMicrosoftAccount();

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string } | undefined;
      if (data?.type === "microsoft-connected") {
        popupMessageReceivedRef.current = true;
        queryClient.invalidateQueries({ queryKey: getGetMicrosoftAuthStatusQueryKey() });
        if (caseId) {
          queryClient.invalidateQueries({ queryKey: getListTeamsThreadsQueryKey(caseId) });
        }
        toast.success("Microsoft account connected", {
          description: "Your Microsoft 365 connection is available to TechDesk.",
        });
      } else if (data?.type === "microsoft-connect-failed") {
        popupMessageReceivedRef.current = true;
        toast.error("Microsoft sign-in was not completed");
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [caseId, queryClient]);

  function openConnectPopup() {
    const width = 520;
    const height = 640;
    const popup = window.open(
      "/api/auth/microsoft/begin",
      "microsoft-oauth",
      `width=${width},height=${height},left=${window.screenX + (window.outerWidth - width) / 2},top=${window.screenY + (window.outerHeight - height) / 2}`,
    );
    if (!popup) return;
    popupMessageReceivedRef.current = false;
    const timer = window.setInterval(() => {
      if (!popup.closed) return;
      window.clearInterval(timer);
      if (!popupMessageReceivedRef.current) {
        toast.error("Sign-in failed", {
          description: "Microsoft returned an error before reaching the sign-in page. Ask IT to check the registered redirect URI.",
          duration: 10_000,
        });
      }
    }, 500);
  }

  function handleDisconnect() {
    disconnectMutation.mutate(undefined, {
      onSuccess: () => {
        setDisconnectConfirm(false);
        queryClient.invalidateQueries({ queryKey: getGetMicrosoftAuthStatusQueryKey() });
        toast.success("Microsoft account disconnected");
      },
      onError: () => {
        setDisconnectConfirm(false);
        toast.error("Failed to disconnect — please try again");
      },
    });
  }

  if (!msStatus?.configured) return null;

  if (msConnected && !disconnectConfirm) {
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          data-testid="text-ms-identity"
          title={`Connected as ${msStatus.displayName ?? msStatus.email ?? ""}`}
          className="flex max-w-[138px] items-center gap-1 truncate text-[10px] font-semibold text-emerald-700"
        >
          <Link2 className="h-3 w-3 shrink-0" />
          {msStatus.displayName ?? msStatus.email ?? "Microsoft connected"}
        </span>
        <button
          onClick={() => setDisconnectConfirm(true)}
          data-testid="btn-disconnect-microsoft"
          aria-label="Disconnect Microsoft account"
          title="Disconnect Microsoft account"
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
        >
          <LogOut className="h-3 w-3" />
        </button>
      </div>
    );
  }

  if (msConnected && disconnectConfirm) {
    return (
      <div className="flex shrink-0 items-center gap-1.5" data-testid="panel-disconnect-confirm">
        <span className="text-[10px] text-muted-foreground">Disconnect Microsoft?</span>
        <button
          onClick={handleDisconnect}
          disabled={disconnectMutation.isPending}
          data-testid="btn-disconnect-confirm"
          className="text-[10px] font-semibold text-destructive hover:underline"
        >
          {disconnectMutation.isPending ? "Disconnecting…" : "Yes"}
        </button>
        <button
          onClick={() => setDisconnectConfirm(false)}
          data-testid="btn-disconnect-cancel"
          className="text-[10px] font-semibold text-muted-foreground hover:underline"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={openConnectPopup}
      data-testid="btn-connect-microsoft"
      title={reconnectRequired ? "Reconnect Microsoft account for Teams" : "Connect Microsoft account for Teams"}
      className="flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#5B5FC7] px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#4B4FB7]"
    >
      <Link2 className="h-3 w-3" />
      {reconnectRequired ? "Reconnect" : "Connect"}
    </button>
  );
}