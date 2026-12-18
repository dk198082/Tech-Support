import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { KeyRound, Loader2 } from 'lucide-react';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { connectTechDesk, disconnectTechDesk, initializeOffice } from '@/lib/office-host';
import { getCurrentUser, restoreAuth } from '@/lib/companion-api';
import { TaskPane } from '@/components/TaskPane';
import { BrowserHome } from '@/components/BrowserHome';
import { BrandMark, Skel } from '@/components/shared';
import { errorText } from '@/hooks/use-companion';
import { toast } from '@/hooks/use-toast';
import { clearIdentityQueries, queryClient } from '@/lib/query-client';

type User = { id: string; email: string; firstName?: string; lastName?: string };
type Boot = { phase: 'loading' } | { phase: 'ready'; office: boolean; user: User | null } | { phase: 'error'; message: string };

function BootSkeleton() {
  return (
    <div className="min-h-[100dvh] bg-background" role="status" aria-label="Starting TechDesk">
      <div className="flex items-center gap-2 bg-[hsl(var(--sidebar))] px-3 py-2"><BrandMark /><span className="text-[13px] font-bold text-[hsl(var(--sidebar-foreground))]">TechDesk</span></div>
      <div className="space-y-2 p-3"><Skel className="h-16 w-full" /><Skel className="h-32 w-full" /></div>
    </div>
  );
}

function PaneSignIn({ onConnected }: { onConnected: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  async function go() {
    setBusy(true); setErr(null);
    try { await connectTechDesk(); setWaiting(true); onConnected(); } catch (e) { setErr(errorText(e, 'Sign-in was cancelled or blocked. Allow pop-ups for Outlook and try again.')); } finally { setBusy(false); }
  }
  return (
    <div className="td-grid-bg flex min-h-[100dvh] flex-col items-center justify-center bg-background px-5 text-center">
      <div className="td-rise">
        <BrandMark size={40} />
        <h1 className="mt-4 text-[17px] font-bold tracking-tight">Connect TechDesk</h1>
        <p className="mx-auto mt-1.5 max-w-[280px] text-[12.5px] leading-relaxed text-[hsl(var(--muted-foreground))]">
          See the case behind each email, update it in seconds, and draft replies — while Outlook keeps doing the sending.
        </p>
        <button className="td-btn td-btn-primary mt-5 px-4 py-2" onClick={go} disabled={busy} data-testid="button-connect">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} {busy ? 'Opening sign-in…' : waiting ? 'Connect again' : 'Connect'}
        </button>
        {waiting && !err && <p role="status" className="mx-auto mt-3 max-w-[280px] text-[12px] text-[hsl(var(--accent-foreground))]" data-testid="status-awaiting-approval">Approve TechDesk in the sign-in window. This panel updates automatically once you do.</p>}
        {err && <p role="alert" className="mx-auto mt-3 max-w-[280px] text-[12px] text-[hsl(var(--destructive))]" data-testid="status-connect-error">{err}</p>}
        <p className="mt-6 text-[10.5px] text-[hsl(var(--muted-foreground))]">Uses your Tinius Olsen account. Nothing is stored in Outlook.</p>
      </div>
    </div>
  );
}

function Home() {
  const [boot, setBoot] = useState<Boot>({ phase: 'loading' });
  const loadVersion = useRef(0);

  const load = useCallback(async (office?: boolean) => {
    const version = ++loadVersion.current;
    try {
      const isOffice = office ?? (await initializeOffice());
      await restoreAuth();
      const user = await getCurrentUser();
      if (version === loadVersion.current) setBoot({ phase: 'ready', office: isOffice, user });
    } catch (e) {
      if (version === loadVersion.current) setBoot({ phase: 'error', message: errorText(e, 'TechDesk could not start.') });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const officeRef = useRef(false);
  // Keep the host mode through loading, including overlapping auth events.
  if (boot.phase === 'ready') officeRef.current = boot.office;
  // Connect resolves when the approval dialog opens; the host fires
  // techdesk-auth-changed once PKCE approval (or disconnect) completes.
  const refreshUser = useCallback(() => {
    // Unmount the previous identity's readers while resolving the new session.
    setBoot({ phase: 'loading' });
    clearIdentityQueries();
    void load(officeRef.current);
  }, [load]);

  useEffect(() => {
    const onAuth = () => refreshUser();
    const onHostError = (e: Event) => {
      const detail = (e as CustomEvent<unknown>).detail;
      toast({ title: 'Outlook action failed', description: typeof detail === 'string' && detail ? detail : 'The Outlook host reported an error.', variant: 'destructive' });
    };
    window.addEventListener('techdesk-auth-changed', onAuth);
    window.addEventListener('techdesk-host-error', onHostError);
    return () => {
      window.removeEventListener('techdesk-auth-changed', onAuth);
      window.removeEventListener('techdesk-host-error', onHostError);
    };
  }, [refreshUser]);
  const signedOut = useCallback(() => {
    ++loadVersion.current;
    clearIdentityQueries();
    setBoot((b) => (b.phase === 'ready' ? { ...b, user: null } : b));
  }, []);
  const disconnect = useCallback(async () => {
    if (!window.confirm('Sign out of TechDesk here? Unsaved changes will be lost.')) return;
    try {
      await disconnectTechDesk();
      signedOut();
    } catch {
      toast({ title: 'Sign-out could not be confirmed', description: 'Check your connection and try again so TechDesk can revoke the saved session.', variant: 'destructive' });
    }
  }, [signedOut]);

  if (boot.phase === 'loading') return <BootSkeleton />;
  if (boot.phase === 'error') return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background p-6 text-center">
      <div role="alert"><BrandMark size={32} /><h1 className="mt-3 text-[15px] font-semibold">TechDesk couldn’t start</h1>
        <p className="mt-1 max-w-[300px] text-[12.5px] text-[hsl(var(--muted-foreground))]">{boot.message}</p>
        <button className="td-btn td-btn-ghost mt-4" onClick={() => { setBoot({ phase: 'loading' }); void load(); }} data-testid="button-retry-boot">Try again</button></div>
    </div>
  );
  if (!boot.office) return <BrowserHome user={boot.user} onConnected={refreshUser} onDisconnect={disconnect} onSignedOut={signedOut} />;
  if (!boot.user) return <PaneSignIn onConnected={refreshUser} />;
  return <TaskPane user={boot.user} onSignedOut={signedOut} onDisconnect={disconnect} />;
}

function Router() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
