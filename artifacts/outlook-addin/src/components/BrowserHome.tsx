import { useState } from 'react';
import { ArrowLeft, CheckCircle2, CircleDashed, KeyRound, Loader2, LogOut, ShieldAlert } from 'lucide-react';
import { connectTechDesk } from '@/lib/office-host';
import { errorText, useMicrosoftStatus } from '@/hooks/use-companion';
import { WorkspaceFrame } from './WorkspaceFrame';
import { BrandMark } from './shared';

type User = { id: string; email: string; firstName?: string; lastName?: string } | null;

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[26px_1fr] gap-3">
      <span className="grid h-[26px] w-[26px] place-items-center rounded-full border border-[hsl(var(--sidebar)/.25)] font-mono text-[11px] font-semibold text-[hsl(var(--sidebar))]">{n}</span>
      <div><h3 className="text-[13.5px] font-semibold">{title}</h3><div className="mt-0.5 text-[12.5px] leading-relaxed text-[hsl(var(--muted-foreground))]">{children}</div></div>
    </li>
  );
}

function Row({ ok, label, detail, loading }: { ok: boolean | null; label: string; detail: string; loading?: boolean }) {
  return (
    <div className="flex items-start gap-2.5 py-2">
      {loading ? <Loader2 className="mt-0.5 h-4 w-4 animate-spin text-[hsl(var(--muted-foreground))]" />
        : ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-[hsl(147_55%_36%)]" />
          : ok === false ? <ShieldAlert className="mt-0.5 h-4 w-4 text-[hsl(28_80%_40%)]" />
            : <CircleDashed className="mt-0.5 h-4 w-4 text-[hsl(var(--muted-foreground))]" />}
      <div className="min-w-0"><p className="text-[13px] font-medium">{label}</p><p className="truncate text-[11.5px] text-[hsl(var(--muted-foreground))]">{detail}</p></div>
    </div>
  );
}

export function BrowserHome({ user, onConnected, onDisconnect, onSignedOut }: { user: User; onConnected: () => void; onDisconnect: () => void; onSignedOut: () => void }) {
  const [setup, setSetup] = useState(false);
  if (user && !setup) return <WorkspaceFrame key={user.id} caseId={null} onDisconnect={onDisconnect} />;
  return <SetupAndSignIn user={user} onConnected={onConnected} onDisconnect={onDisconnect} onBack={user ? () => setSetup(false) : undefined} />;
}

function SetupAndSignIn({ user, onConnected, onDisconnect, onBack }: { user: User; onConnected: () => void; onDisconnect: () => void; onBack?: () => void }) {
  const ms = useMicrosoftStatus(!!user);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showInstall, setShowInstall] = useState(!!user);

  async function connect() {
    setBusy(true); setErr(null);
    try { await connectTechDesk(); onConnected(); } catch (e) { setErr(errorText(e, 'Sign-in was cancelled or blocked. Allow pop-ups for TechDesk and try again.')); } finally { setBusy(false); }
  }

  return (
    <div className="td-grid-bg min-h-[100dvh] bg-background px-4 py-10 sm:py-16">
      <div className="mx-auto max-w-5xl">
        {onBack && <button className="td-btn td-btn-ghost mb-4" onClick={onBack} data-testid="button-back-to-workspace"><ArrowLeft className="h-3.5 w-3.5" /> Back to cases</button>}
        <header className="td-rise flex items-center gap-3">
          <BrandMark size={34} />
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[.16em] text-[hsl(var(--muted-foreground))]">Tinius Olsen · Tech Support · Live pilot</p>
            <h1 className="text-[22px] font-bold tracking-tight sm:text-[26px]">TechDesk case workspace</h1>
          </div>
        </header>
        {!user && (
          <section className="td-card td-rise mt-6 max-w-xl p-5" aria-label="Sign in" data-testid="section-sign-in">
            <h2 className="text-[16px] font-semibold">Sign in to TechDesk</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[hsl(var(--muted-foreground))]">This workspace reads and updates the same real cases as the full TechDesk app. Use your Tinius Olsen account.</p>
            {err && <p role="alert" className="mt-3 text-[12px] text-[hsl(var(--destructive))]" data-testid="status-connect-error">{err}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button className="td-btn td-btn-primary px-4 py-2" onClick={connect} disabled={busy} data-testid="button-sign-in">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} {busy ? 'Opening sign-in…' : 'Sign in'}
              </button>
              <button className="text-[12px] underline text-[hsl(var(--muted-foreground))]" onClick={() => setShowInstall((v) => !v)} aria-expanded={showInstall} data-testid="button-toggle-install">{showInstall ? 'Hide' : 'Show'} Outlook install info</button>
            </div>
          </section>
        )}
        {showInstall && <div data-testid="section-install-info">
        <div className="mt-4 grid gap-5 md:grid-cols-[1.25fr_1fr]">
          <section className="td-card td-rise p-5" aria-label="Installation">
            <h2 className="td-label">Get it in Outlook</h2>
            <ol className="mt-4 space-y-4">
              <Step n={1} title="Administrator deploys the add-in">Your Microsoft 365 admin adds the TechDesk manifest in <em>Integrated apps</em> and assigns it to pilot agents. Rollout can take up to a few hours.</Step>
              <Step n={2} title="Open an email in Outlook">The pilot targets Classic Outlook, new Outlook for Windows and Outlook on the web. IT must verify the actual client builds before rollout. Select <strong className="text-[hsl(var(--foreground))]">TechDesk</strong> from the message’s Apps menu.</Step>
              <Step n={3} title="Connect once">The panel asks you to approve TechDesk in a small Microsoft window. No password is stored in Outlook.</Step>
              <Step n={4} title="Shared Tech Support mailbox">Works when an admin has granted your account access to the shared mailbox; otherwise the panel tells you exactly that.</Step>
            </ol>
          </section>

          <section className="td-card td-rise p-5" aria-label="Connection status">
            <h2 className="td-label">This browser</h2>
            <div className="mt-2 divide-y divide-[hsl(var(--border))]">
              <Row ok={!!user} label="TechDesk account" detail={user ? user.email : 'Not connected'} />
              <Row
                ok={!user ? null : ms.data ? ms.data.connected : ms.isError ? false : null} loading={!!user && ms.isLoading}
                label="Microsoft 365 mail access"
                detail={!user ? 'Connect TechDesk first'
                  : ms.isError ? 'Status unavailable'
                    : ms.data ? (ms.data.connected ? ms.data.email ?? 'Connected' : !ms.data.configured ? 'Not configured on the server' : ms.data.reconnectRequired ? 'Expired — reconnect required' : 'Not connected') : 'Checking…'}
              />
            </div>
            {err && <p role="alert" className="mt-3 text-[12px] text-[hsl(var(--destructive))]" data-testid="status-connect-error">{err}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              {!user || ms.data?.reconnectRequired || (ms.data && !ms.data.connected && ms.data.configured) ? (
                <button className="td-btn td-btn-primary" onClick={connect} disabled={busy} data-testid="button-connect">
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />} {user ? 'Reconnect Microsoft' : 'Connect TechDesk'}
                </button>
              ) : null}
              {user && <button className="td-btn td-btn-ghost" onClick={onDisconnect} data-testid="button-disconnect"><LogOut className="h-3.5 w-3.5" /> Disconnect</button>}
            </div>
          </section>
        </div>
        </div>}
        <p className="mt-8 text-center font-mono text-[10.5px] text-[hsl(var(--muted-foreground))]">Pilot build · Outlook sends ordinary mail · Resolution notices use a separate reviewed workflow</p>
      </div>
    </div>
  );
}
