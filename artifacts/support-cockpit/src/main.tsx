import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { Building2, Wrench } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { CompanionHost, isCompanionRoute } from "./components/CompanionHost";
import { resolveAgentDisplayName } from "./lib/agentIdentity";
import "./index.css";
import "./outlook-embedded.css";
import { initializeOutlookWorkspace, isOutlookWorkspace, requestOutlookLogout } from "./lib/outlook-workspace";
import { WorkspaceBoot } from "./components/WorkspaceBoot";
if (isOutlookWorkspace()) document.documentElement.dataset.outlookWorkspace = "1";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      // Prevent every component mount from triggering a background refetch for
      // data that was already fresh from a recent load.  Components can always
      // override this with a smaller staleTime when they need live data.
      staleTime: 30_000,
    },
  },
});

/* ─── Shared loading / connecting screens ───────────────── */
function ConnectingScreen({ message, detail }: { message: string; detail?: string }) {
  return (
    <div className="h-screen flex items-center justify-center bg-background">
      <div className="max-w-sm text-center space-y-4 px-6">
        <div className="flex items-center justify-center gap-2 text-[#1E2761]">
          <Wrench className="w-5 h-5" />
          <span className="text-lg font-bold tracking-tight">TechDesk</span>
        </div>
        <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-sm font-medium text-foreground">{message}</p>
        {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
      </div>
    </div>
  );
}

/* ─── Login screen ──────────────────────────────────────── */
function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const hasAuthError = new URLSearchParams(window.location.search).get("authError") === "entra";
  return (
    <div className="h-screen w-full flex flex-col items-center justify-center bg-background font-sans">
      <div className="text-center space-y-6 px-8 py-10 rounded-xl border bg-card shadow-sm max-w-sm w-full mx-4">
        <div className="flex items-center justify-center gap-2 text-[#1E2761]">
          <Wrench className="w-6 h-6" />
          <span className="text-xl font-bold tracking-tight">TechDesk</span>
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-semibold text-foreground">Sign in to continue</h1>
          <p className="text-sm text-muted-foreground">
            Use your organization&apos;s Microsoft Entra account to access TechDesk.
          </p>
        </div>
        {hasAuthError && (
          <p role="alert" className="rounded-md border border-[#FF3B30]/30 bg-[#FFF2F1] px-3 py-2 text-xs text-[#B42318]">
            Microsoft sign-in could not be completed. Please try again or contact your administrator.
          </p>
        )}
        <button
          onClick={onLogin}
          className="w-full h-10 bg-[#1E2761] text-white rounded-md text-sm font-medium hover:bg-[#1E2761]/90 transition-colors flex items-center justify-center gap-2"
        >
          <Building2 className="h-4 w-4" />
          Sign in with Microsoft
        </button>
        <p className="text-[11px] text-muted-foreground">Microsoft Entra ID authentication required</p>
      </div>
    </div>
  );
}

/* ─── Auth gate ─────────────────────────────────────────── */
function AuthBoot() {
  const { user, isLoading, isAuthenticated, login, logout } = useAuth();

  if (isLoading) {
    return (
      <div className="h-screen flex items-center justify-center bg-background text-muted-foreground text-sm">
        Loading…
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    if (isOutlookWorkspace()) return <LoginScreen onLogin={requestOutlookLogout} />;
    if (isCompanionRoute()) {
      return <LoginScreen onLogin={() => {
        window.location.assign(`/api/auth/entra/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`);
      }} />;
    }
    return <LoginScreen onLogin={login} />;
  }

  if (isCompanionRoute()) return <CompanionHost user={user} />;

  const agentName = resolveAgentDisplayName(user);
  // Queue matching must use the immutable login identifier rather than the
  // optional display name returned by Entra. Display names remain for UI copy.
  const agentIdentity = user.email?.trim() || agentName;

  return (
    <WorkspaceBoot
      key={user.id}
      agentId={user.id}
      agentName={agentName}
      agentIdentity={agentIdentity}
      onLogout={isOutlookWorkspace() ? requestOutlookLogout : logout}
    />
  );
}

const root = createRoot(document.getElementById("root")!);
if (isOutlookWorkspace()) root.render(<ConnectingScreen message="Connecting to your Outlook session…" />);
void initializeOutlookWorkspace().then(() => root.render(
  <QueryClientProvider client={queryClient}>
    <AuthBoot />
    <Toaster position="bottom-right" richColors />
  </QueryClientProvider>,
)).catch(() => root.render(
  <div role="alert" className="p-6 text-center">
    <p>TechDesk could not connect to the Outlook panel. Close and reopen the add-in to retry.</p>
  </div>,
));
