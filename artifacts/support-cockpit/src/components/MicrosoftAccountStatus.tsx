import { useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Link2, LogOut, X } from "lucide-react";
import { toast } from "sonner";
import { QueryClientContext, useQueryClient } from "@tanstack/react-query";
import {
  getGetMicrosoftAuthStatusQueryKey,
  useDisconnectMicrosoftAccount,
  useGetMicrosoftAuthStatus,
} from "@workspace/api-client-react";

function useMicrosoftOAuthActions() {
  const queryClient = useQueryClient();
  const popupMessageReceivedRef = useRef(false);
  const msStatusQuery = useGetMicrosoftAuthStatus({
    query: {
      queryKey: getGetMicrosoftAuthStatusQueryKey(),
      staleTime: 60_000,
    },
  });
  const disconnectMutation = useDisconnectMicrosoftAccount();

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string } | undefined;
      if (data?.type === "microsoft-connected") {
        popupMessageReceivedRef.current = true;
        queryClient.invalidateQueries({ queryKey: getGetMicrosoftAuthStatusQueryKey() });
        toast.success("Microsoft 365 connected", {
          description: "Your mailbox connection is now active for TechDesk and Outlook.",
        });
      } else if (data?.type === "microsoft-connect-failed") {
        popupMessageReceivedRef.current = true;
        toast.error("Microsoft sign-in was not completed");
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [queryClient]);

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

  return {
    msStatus: msStatusQuery.data,
    openConnectPopup,
    disconnectMutation,
    queryClient,
  };
}

function MicrosoftAccountStatusDotInner() {
  const msStatusQuery = useGetMicrosoftAuthStatus({
    query: {
      queryKey: getGetMicrosoftAuthStatusQueryKey(),
      staleTime: 60_000,
    },
  });
  const ms = msStatusQuery.data;
  if (!ms?.configured || ms.connected) return null;
  return (
    <span
      className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-[#0E1B3D]"
      title={ms.reconnectRequired ? "Microsoft 365 reconnect required" : "Microsoft 365 not connected"}
      data-testid="indicator-ms-disconnected"
    />
  );
}

/** Small amber dot on the NavBar avatar when Microsoft 365 is not connected. */
export function MicrosoftAccountStatusDot() {
  const hasQueryClient = Boolean(useContext(QueryClientContext));
  if (!hasQueryClient) return null;
  return <MicrosoftAccountStatusDotInner />;
}

function MicrosoftConnectionMenuSectionInner() {
  const { msStatus, openConnectPopup, disconnectMutation, queryClient } = useMicrosoftOAuthActions();
  const [disconnectConfirm, setDisconnectConfirm] = useState(false);

  if (!msStatus?.configured) return null;

  const connected = Boolean(msStatus.connected);
  const reconnectRequired = Boolean(msStatus.reconnectRequired);

  function handleDisconnect() {
    disconnectMutation.mutate(undefined, {
      onSuccess: () => {
        setDisconnectConfirm(false);
        queryClient.invalidateQueries({ queryKey: getGetMicrosoftAuthStatusQueryKey() });
        toast.success("Microsoft 365 disconnected");
      },
      onError: () => {
        setDisconnectConfirm(false);
        toast.error("Failed to disconnect — please try again");
      },
    });
  }

  return (
    <div className="border-b px-3 py-2.5 text-xs" data-testid="account-menu-ms-section">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-foreground">Microsoft 365</span>
        {connected ? (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200"
            data-testid="badge-ms-status-connected"
          >
            <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            Connected
          </span>
        ) : (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 border border-amber-200"
            data-testid="badge-ms-status-disconnected"
          >
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
            {reconnectRequired ? "Reconnect needed" : "Not connected"}
          </span>
        )}
      </div>

      {connected ? (
        <div className="mt-1.5 space-y-1.5">
          {(msStatus.email || msStatus.displayName) && (
            <p className="truncate text-[11px] text-muted-foreground" title={msStatus.email ?? msStatus.displayName ?? ""}>
              {msStatus.email ?? msStatus.displayName}
            </p>
          )}
          {!disconnectConfirm ? (
            <button
              type="button"
              onClick={() => setDisconnectConfirm(true)}
              data-testid="btn-account-disconnect-microsoft"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-destructive transition-colors"
            >
              <LogOut className="h-3 w-3" aria-hidden="true" />
              Disconnect Microsoft 365
            </button>
          ) : (
            <div className="flex items-center gap-2 pt-0.5" data-testid="panel-account-disconnect-confirm">
              <span className="text-[11px] text-muted-foreground">Disconnect?</span>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={disconnectMutation.isPending}
                data-testid="btn-account-disconnect-confirm"
                className="text-[11px] font-semibold text-destructive hover:underline"
              >
                {disconnectMutation.isPending ? "Disconnecting…" : "Yes"}
              </button>
              <button
                type="button"
                onClick={() => setDisconnectConfirm(false)}
                className="text-[11px] font-medium text-muted-foreground hover:underline"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          <p className="text-[11px] leading-snug text-muted-foreground">
            {reconnectRequired
              ? "Your Microsoft 365 mailbox session expired. Reconnect to restore Outlook and mailbox access."
              : "Connect Microsoft 365 to enable mailbox access in TechDesk and the Outlook add-in."}
          </p>
          <button
            type="button"
            onClick={openConnectPopup}
            data-testid="btn-account-connect-microsoft"
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-primary/90 transition-colors"
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            {reconnectRequired ? "Reconnect Microsoft 365" : "Connect Microsoft 365"}
          </button>
        </div>
      )}
    </div>
  );
}

/** Account-menu section showing Microsoft 365 status and one-click Connect/Reconnect. */
export function MicrosoftConnectionMenuSection() {
  const hasQueryClient = Boolean(useContext(QueryClientContext));
  if (!hasQueryClient) return null;
  return <MicrosoftConnectionMenuSectionInner />;
}

function MicrosoftConnectionBannerInner() {
  const { msStatus, openConnectPopup } = useMicrosoftOAuthActions();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed || !msStatus?.configured || msStatus.connected) return null;

  const reconnectRequired = Boolean(msStatus.reconnectRequired);

  return (
    <div
      role="status"
      data-testid="banner-microsoft-disconnected"
      className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-amber-300/70 bg-amber-50 px-4 py-2 text-xs text-amber-950"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
        <span className="font-medium">
          {reconnectRequired
            ? "Your Microsoft 365 mailbox connection expired. Reconnect to restore mailbox access in TechDesk and Outlook."
            : "Microsoft 365 is not connected. Connect your account so TechDesk and the Outlook add-in can access your mailbox."}
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={openConnectPopup}
          data-testid="btn-banner-connect-microsoft"
          className="inline-flex items-center gap-1.5 rounded-md bg-amber-900 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-800 transition-colors"
        >
          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
          {reconnectRequired ? "Reconnect Microsoft 365" : "Connect Microsoft 365"}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss Microsoft 365 connection banner"
          data-testid="btn-banner-dismiss-microsoft"
          className="rounded p-1 text-amber-800/80 hover:bg-amber-200/60 hover:text-amber-950 transition-colors"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** Dismissible top banner shown in the main TechDesk browser app when Microsoft 365 is not connected. */
export function MicrosoftConnectionBanner() {
  const hasQueryClient = Boolean(useContext(QueryClientContext));
  if (!hasQueryClient) return null;
  return <MicrosoftConnectionBannerInner />;
}
