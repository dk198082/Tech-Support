import type { ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-grid place-items-center rounded-[5px] bg-[hsl(var(--sidebar))] text-[hsl(var(--sidebar-foreground))] font-mono font-semibold shrink-0"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      TD
    </span>
  );
}

export function Wordmark({ sub }: { sub?: string }) {
  return (
    <span className="flex items-center gap-2 min-w-0">
      <BrandMark />
      <span className="leading-none min-w-0">
        <span className="block text-[13px] font-bold tracking-tight">TechDesk</span>
        {sub && <span className="block text-[10px] text-[hsl(var(--muted-foreground))] truncate mt-0.5">{sub}</span>}
      </span>
    </span>
  );
}

export function Skel({ className = '' }: { className?: string }) {
  return <div className={`td-skel ${className}`} aria-hidden />;
}

export function PaneSkeleton() {
  return (
    <div className="space-y-3 p-3" role="status" aria-label="Loading case context">
      <div className="td-card p-3 space-y-2">
        <Skel className="h-3 w-20" />
        <Skel className="h-4 w-4/5" />
        <Skel className="h-3 w-2/3" />
      </div>
      <div className="td-card p-3 space-y-2">
        <Skel className="h-3 w-24" />
        <Skel className="h-7 w-full" />
        <Skel className="h-7 w-full" />
        <Skel className="h-12 w-full" />
      </div>
    </div>
  );
}

export function StatePanel({
  icon,
  title,
  children,
  actions,
  tone = 'neutral',
  testId,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  tone?: 'neutral' | 'warn' | 'error';
  testId?: string;
}) {
  const ring =
    tone === 'error'
      ? 'bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]'
      : tone === 'warn'
        ? 'bg-[hsl(40_100%_92%)] text-[hsl(28_80%_32%)]'
        : 'bg-[hsl(var(--accent))] text-[hsl(var(--accent-foreground))]';
  return (
    <div className="td-rise px-4 py-8 text-center" data-testid={testId} role={tone === 'error' ? 'alert' : undefined}>
      <div className={`mx-auto mb-3 grid h-10 w-10 place-items-center rounded-full ${ring}`}>{icon}</div>
      <h2 className="text-[14px] font-semibold">{title}</h2>
      {children && <div className="mx-auto mt-1.5 max-w-[300px] text-[12.5px] leading-relaxed text-[hsl(var(--muted-foreground))]">{children}</div>}
      {actions && <div className="mt-4 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

export function ErrorState({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  return (
    <StatePanel
      tone="error" icon={<AlertTriangle className="h-5 w-5" />} title={title} testId="status-error"
      actions={onRetry && (
        <button className="td-btn td-btn-ghost" onClick={onRetry} data-testid="button-retry">
          <RefreshCw className="h-3.5 w-3.5" /> Try again
        </button>
      )}
    >
      {message}
    </StatePanel>
  );
}

export function StatusPill({ status, size = 'default' }: { status: string; size?: 'default' | 'caseTitle' }) {
  const s = status.toLowerCase();
  const tone = s.includes('closed')
    ? 'bg-[hsl(220_15%_92%)] text-[hsl(225_14%_38%)]'
    : s.includes('pending')
      ? 'bg-[hsl(40_100%_92%)] text-[hsl(28_80%_30%)]'
      : s.includes('solution')
        ? 'bg-[hsl(147_45%_91%)] text-[hsl(147_55%_26%)]'
        : s.includes('new')
          ? 'bg-[hsl(271_60%_94%)] text-[hsl(271_40%_38%)]'
          : 'bg-[hsl(var(--accent))] text-[hsl(var(--accent-foreground))]';
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-[1px] ${size === 'caseTitle' ? 'text-[13.5px]' : 'text-[10.5px]'} font-semibold ${tone}`} data-testid="status-case">
      {status === 'New/Unassigned' ? 'New' : status}
    </span>
  );
}

export function PriorityTag({ priority, size = 'default' }: { priority: string; size?: 'default' | 'caseTitle' }) {
  const p = priority.toUpperCase();
  const color = p === 'CRITICAL' ? 'hsl(2 74% 48%)' : p === 'HIGH' ? 'hsl(25 90% 45%)' : p === 'MEDIUM' ? 'hsl(211 80% 45%)' : 'hsl(225 10% 50%)';
  return (
    <span className={`inline-flex items-center gap-1 font-mono ${size === 'caseTitle' ? 'text-[13.5px]' : 'text-[10px]'} font-semibold tracking-wide`} style={{ color }} data-testid="text-priority">
      <span className={`${size === 'caseTitle' ? 'h-2 w-2' : 'h-1.5 w-1.5'} rounded-full`} style={{ background: color }} />
      {p}
    </span>
  );
}

export function initials(first?: string, last?: string, email?: string) {
  const s = `${first?.[0] ?? ''}${last?.[0] ?? ''}`.trim();
  return (s || email?.[0] || '?').toUpperCase();
}
