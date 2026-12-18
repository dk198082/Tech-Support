import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getCurrentUser } from '@/lib/companion-api';
import { BookOpen, CheckCircle2, ExternalLink, FilePlus2, Inbox, KeyRound, Link2, LogOut, Mail, MailQuestion, Paperclip, RefreshCw, ShieldAlert } from 'lucide-react';
import type { Case, OutlookMessageContext } from '@workspace/api-client-react';
import {
  getSelectedMessage,
  onDialogSaved,
  onMessageChanged,
  openCompanionDialog,
  openHomePage,
  openFullCase,
} from '@/lib/office-host';
import {
  errorText, fetchContext, keys, linkMessage, quickUpdate,
  useCase, useCustomerContext, useMessageContext, useMicrosoftStatus,
  type ApiError, type MessageRef,
} from '@/hooks/use-companion';
import { QuickCaseUpdate, type QuickCaseUpdatePayload } from '@workspace/case-companion-ui';
import { CaseSummary } from './CaseSummary';
import { WorkspaceFrame } from './WorkspaceFrame';
import { LinkCasePicker } from './LinkCasePicker';
import { ComposeSubjectPanel } from './ComposeSubjectPanel';
import { ErrorState, PaneSkeleton, StatePanel, Wordmark, initials } from './shared';
import { useToast } from '@/hooks/use-toast';

type User = { id: string; email: string; firstName?: string; lastName?: string };
const sameRef = (a: MessageRef | null, b: MessageRef | null) => a?.messageId === b?.messageId && a?.mode === b?.mode;
const MS_UNAVAILABLE = new Set([403, 412, 424, 428, 502, 503]);

type TaskPaneProps = { user: User; onSignedOut: () => void; onDisconnect: () => void };
export function TaskPane(props: TaskPaneProps) {
  const isComposing = () => typeof window.Office?.context.mailbox?.item?.subject === "object";
  const [compose, setCompose] = useState(isComposing);
  useEffect(() => {
    // Also detects read-to-compose transitions for unsaved items with no ID.
    const timer = setInterval(() => setCompose(isComposing()), 500);
    return () => clearInterval(timer);
  }, []);
  return compose ? <ComposeSubjectPanel onSignedOut={props.onSignedOut} /> : <ReadTaskPane {...props} />;
}

function ReadTaskPane({ user, onSignedOut, onDisconnect }: TaskPaneProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [ref, setRef] = useState<MessageRef | null>(null);
  const [selecting, setSelecting] = useState(true);
  const [pending, setPending] = useState<MessageRef | null | undefined>(undefined);
  const [selectionError, setSelectionError] = useState<unknown>(null);
  const refreshSelection = useRef<() => void>(() => {});
  const [linkMode, setLinkMode] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [workspaceRefresh, setWorkspaceRefresh] = useState(0);
  const dirty = useRef({ quick: false, reply: false, summary: false });
  const refRef = useRef(ref);
  refRef.current = ref;

  // Track Outlook selection; protect unsaved work before switching.
  useEffect(() => {
    let live = true;
    let version = 0;
    const select = async () => {
      const request = ++version;
      const hasEdits = () => dirty.current.quick || dirty.current.reply || dirty.current.summary;
      if (!hasEdits()) setSelecting(true);
      try {
        const next = await getSelectedMessage();
        if (!live || request !== version) return;
        setSelectionError(null);
        if (sameRef(next, refRef.current)) { setPending(undefined); return; }
        if (hasEdits()) setPending(next);
        else {
          refRef.current = next;
          setRef(next); setPending(undefined); setLinkMode(false); setLinkError(null);
        }
      } catch (error) {
        // A failed selection read is not "no email selected" or a logout.
        if (live && request === version) setSelectionError(error);
      } finally {
        if (live && request === version) setSelecting(false);
      }
    };
    refreshSelection.current = () => { void select(); };
    void select();
    const off = onMessageChanged(select);
    return () => { live = false; version++; off(); };
  }, []);

  const context = useMessageContext(ref);
  const caseId = context.data?.caseId ?? null;
  const caseQ = useCase(caseId);
  const crm = useCustomerContext(caseId);
  const ctxStatus = (context.error as ApiError | null)?.status;
  const ms = useMicrosoftStatus(!!ctxStatus && MS_UNAVAILABLE.has(ctxStatus));

  useEffect(() => {
    let active = true;
    if (ctxStatus === 401 || (caseQ.error as ApiError | null)?.status === 401) {
      void getCurrentUser().then(sessionUser => {
        if (active && !sessionUser) onSignedOut();
      }).catch(() => { /* A temporary network error is not proof of logout. */ });
    }
    return () => { active = false; };
  }, [ctxStatus, caseQ.error, onSignedOut]);

  useEffect(() => onDialogSaved((savedId, original) => {
    void qc.invalidateQueries({ queryKey: keys.case(savedId) });
    void qc.invalidateQueries({ queryKey: keys.cases });
    // Refresh the message that opened the dialog, never a subsequently selected
    // email. Cancel old unlinked reads before fetching the durable association.
    if (original) void (async () => {
      await qc.cancelQueries({ queryKey: keys.context(original), exact: true });
      await qc.fetchQuery({ queryKey: keys.context(original), queryFn: () => fetchContext(original), staleTime: 0 });
      if (sameRef(original, refRef.current)) {
        setLinkMode(false);
        setWorkspaceRefresh(value => value + 1);
      }
    })().catch(() => toast({
      title: `Case ${savedId} saved`,
      description: 'The case was saved, but its display could not refresh. Use Retry; do not create it again.',
      variant: 'destructive',
    }));
    toast({ title: `Case ${savedId} updated`, description: 'Refreshing from TechDesk.' });
  }), [qc, toast]);

  const launch = useCallback(async (kind: 'kb' | 'resolve' | 'create', id?: string) => {
    try { await openCompanionDialog(kind, id, refRef.current ?? undefined); }
    catch (e) { toast({ title: 'Window not opened', description: errorText(e, 'Close the other TechDesk window first, then try again.'), variant: 'destructive' }); }
  }, [toast]);

  async function confirmLink(c: Case) {
    if (!ref) return;
    const original = ref;
    setLinking(true); setLinkError(null);
    try {
      const ctx = await linkMessage(original, c.id);
      await qc.cancelQueries({ queryKey: keys.context(original), exact: true });
      qc.setQueryData<OutlookMessageContext>(keys.context(original), ctx);
      void qc.invalidateQueries({ queryKey: keys.case(c.id) });
      void qc.invalidateQueries({ queryKey: keys.cases });
      if (sameRef(original, refRef.current)) {
        setLinkMode(false);
        setWorkspaceRefresh(value => value + 1);
      }
      toast({ title: `Linked to ${c.id}`, description: 'Email admitted to case history.' });
    } catch (e) {
      setLinkError((e as ApiError).status === 409 ? 'This email is already linked to a different case. Reload to see it.' : errorText(e, 'Linking failed. Nothing was changed.'));
    } finally { setLinking(false); }
  }

  async function save(payload: QuickCaseUpdatePayload) {
    const updated = await quickUpdate(caseId!, payload).catch((e) => {
      if ((e as ApiError).status === 409) qc.invalidateQueries({ queryKey: keys.case(caseId!) });
      throw e;
    });
    qc.setQueryData(keys.case(caseId!), updated);
    qc.invalidateQueries({ queryKey: keys.cases });
    return updated;
  }

  const switchNow = () => {
    if (pending === undefined) return;
    dirty.current = { quick: false, reply: false, summary: false };
    refRef.current = pending;
    setRef(pending); setPending(undefined); setLinkMode(false); setLinkError(null);
  };
  const msg = context.data?.message;
  const showWorkspace = !selecting && !selectionError && (!ref || (!!caseId && !!caseQ.data && !context.isError && !caseQ.isError));
  const lastWorkspaceCase = useRef<string | null>(null);
  if (!ref && !selecting) lastWorkspaceCase.current = null;
  else if (caseId && caseQ.data) lastWorkspaceCase.current = caseId;

  let body;
  if (selecting) body = <PaneSkeleton />;
  else if (selectionError) body = <ErrorState title="Couldn't read the selected Outlook email" message={errorText(selectionError)} onRetry={() => refreshSelection.current()} />;
  else if (!ref) body = (
    <StatePanel icon={<MailQuestion className="h-5 w-5" />} title="Select an email" testId="status-no-message">
      Open or select a single message in Outlook. TechDesk shows its case here.
    </StatePanel>
  );
  else if (context.isLoading) body = <PaneSkeleton />;
  else if (context.isError) {
    if (ctxStatus === 409) body = (
      <StatePanel icon={<MailQuestion className="h-5 w-5" />} title="Draft email" testId="status-draft-message"
        actions={<button className="td-btn td-btn-ghost" onClick={openHomePage}>Open Home Page</button>}>
        You are still signed in. Select a received or sent email to create or link a case. Unsent drafts cannot be added to case history.
      </StatePanel>
    );
    else if (ctxStatus && MS_UNAVAILABLE.has(ctxStatus)) {
      const needsMsConnect = Boolean(ms.data?.configured && (ms.data.reconnectRequired || ms.data.connected === false));
      const title = ms.data && !ms.data.configured
        ? 'Microsoft access not configured'
        : ms.data?.reconnectRequired
          ? 'Reconnect Microsoft 365'
          : needsMsConnect
            ? 'Connect Microsoft 365'
            : 'Can’t read this mailbox';
      body = (
      <StatePanel tone="warn" icon={<ShieldAlert className="h-5 w-5" />} testId="status-ms-unavailable"
        title={title}
        actions={<>
          {needsMsConnect && <button className="td-btn td-btn-primary" onClick={openHomePage} data-testid="button-reconnect-ms"><KeyRound className="h-3.5 w-3.5" /> Open TechDesk</button>}
          <button className="td-btn td-btn-ghost" onClick={() => context.refetch()} data-testid="button-retry"><RefreshCw className="h-3.5 w-3.5" /> Retry</button>
        </>}
      >
        {errorText(context.error, 'TechDesk could not access this message through Microsoft 365.')}
        {needsMsConnect && (
          <span className="block mt-1">
            {ms.data?.reconnectRequired ? 'Reconnect' : 'Connect'} Microsoft 365 from TechDesk’s account menu. Your TechDesk login is separate.
          </span>
        )}
        {ref.mode === 'support' && <span className="block mt-1">Shared Tech Support mailbox access must be granted to your account by an administrator.</span>}
      </StatePanel>
      );
    }
    else body = <ErrorState title="Couldn't load this email" message={errorText(context.error)} onRetry={() => context.refetch()} />;
  } else if (!caseId) body = linkMode ? (
    <LinkCasePicker suggestedQuery={msg?.subject ?? ''} onCancel={() => { setLinkMode(false); setLinkError(null); }} onConfirm={confirmLink} linking={linking} error={linkError} />
  ) : (
    <section className="td-card td-rise p-3" data-testid="section-unlinked">
      <div className="flex items-center gap-2"><Inbox className="h-4 w-4 text-[hsl(var(--muted-foreground))]" aria-hidden /><h2 className="text-[13.5px] font-semibold">Not on a case yet</h2></div>
      <p className="mt-1 text-[12px] leading-relaxed text-[hsl(var(--muted-foreground))]">Nothing is linked automatically. Choose what this email belongs to.</p>
      <div className="mt-3 grid gap-2">
        <button className="td-btn td-btn-primary justify-start py-2" onClick={() => launch('create')} data-testid="button-create-case">
          <FilePlus2 className="h-4 w-4" /> <span className="text-left">Create case from this email<span className="block text-[10.5px] font-normal opacity-85">Review the prefilled proposal first</span></span>
        </button>
        <button className="td-btn td-btn-ghost justify-start py-2" onClick={() => setLinkMode(true)} data-testid="button-open-link">
          <Link2 className="h-4 w-4" /> <span className="text-left">Link to existing case<span className="block text-[10.5px] font-normal text-[hsl(var(--muted-foreground))]">Search open cases</span></span>
        </button>
        <button className="td-btn td-btn-ghost justify-start py-2" onClick={() => {
          try { openHomePage(); }
          catch (e) { toast({ title: 'Home could not open', description: errorText(e), variant: 'destructive' }); }
        }} data-testid="button-open-home">
          <ExternalLink className="h-4 w-4" /> <span className="text-left">Open Home Page<span className="block text-[10.5px] font-normal text-[hsl(var(--muted-foreground))]">Open TechDesk Home in a separate window</span></span>
        </button>
      </div>
    </section>
  );
  else if (caseQ.isLoading) body = <PaneSkeleton />;
  else if (caseQ.isError || !caseQ.data) body = (caseQ.error as ApiError | null)?.status === 403
    ? <StatePanel tone="warn" icon={<ShieldAlert className="h-5 w-5" />} title={`No access to ${caseId}`}>This email is linked to a case you aren’t authorized to view.</StatePanel>
    : <ErrorState title={`Couldn't load ${caseId}`} message={errorText(caseQ.error)} onRetry={() => caseQ.refetch()} />;
  else {
    const c = caseQ.data;
    body = (
      <div className="space-y-2.5 td-rise">
        <CaseSummary key={c.id} c={c} onSummaryDirtyChange={(value) => { dirty.current.summary = value; }} />
        <nav className="grid grid-cols-3 gap-1.5" aria-label="Case tools">
          <button className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11px]" onClick={() => launch('kb', c.id)} data-testid="button-open-kb"><BookOpen className="h-4 w-4 text-[hsl(var(--primary))]" />Knowledge</button>
          <button className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11px]" onClick={() => launch('resolve', c.id)} disabled={c.status.toLowerCase().includes('closed')} data-testid="button-open-resolve"><CheckCircle2 className="h-4 w-4 text-[hsl(147_55%_34%)]" />Resolve</button>
          <button className="td-btn td-btn-ghost flex-col gap-0.5 py-1.5 text-[11px]" onClick={() => openFullCase(c.id)} data-testid="button-open-full-case"><ExternalLink className="h-4 w-4 text-[hsl(var(--sidebar))]" />Full case</button>
        </nav>
        <section className="td-card p-3" aria-label="Quick update">
          <h2 className="mb-2 flex items-center justify-between text-[13px] font-semibold">Quick update
            {caseQ.isFetching && <RefreshCw className="h-3 w-3 animate-spin text-[hsl(var(--muted-foreground))]" aria-label="Refreshing" />}
          </h2>
          <QuickCaseUpdate
            caseData={c} customerName={!crm.isError && crm.data?.contact.id === c.contactId ? crm.data.contact.name ?? undefined : undefined} onSave={save}
            onDirtyChange={(d) => { dirty.current.quick = d; }}
          />
        </section>
      </div>
    );
  }

  return (
    <>
    {pending !== undefined && (
      <div role="alert" className="sticky top-0 z-30 border-b bg-amber-50 px-3 py-2 text-[12px] text-amber-950" data-testid="status-pending-switch">
        You selected another email, but this case has unsaved changes.
        <div className="mt-1.5 flex gap-2">
          <button className="td-btn td-btn-ghost py-1 text-[11.5px]" onClick={() => setPending(undefined)} data-testid="button-keep-editing">Keep editing</button>
          <button className="td-btn py-1 text-[11.5px]" onClick={switchNow} data-testid="button-discard-switch">Discard &amp; switch</button>
        </div>
      </div>
    )}
    <div hidden={!showWorkspace}>
      <div className="flex h-[100dvh] min-h-0 flex-col">
        <div className="min-h-0 flex-1">
          <WorkspaceFrame fill caseId={lastWorkspaceCase.current} active={showWorkspace} selectionKey={ref?.messageId} refreshKey={workspaceRefresh} onDisconnect={onDisconnect}
            reply={showWorkspace && caseId && ref ? { caseId, reference: ref, subject: msg?.subject ?? '' } : null} />
        </div>
      </div>
    </div>
    <div hidden={showWorkspace} className="min-h-[100dvh] bg-background">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-[hsl(var(--sidebar-border))] bg-[hsl(var(--sidebar))] px-3 py-2 text-[hsl(var(--sidebar-foreground))]">
        <Wordmark />
        {context.data && (
          <span className="rounded-full bg-white/10 px-2 py-[1px] text-[10px] font-semibold uppercase tracking-wider" title={context.data.mailboxEmail} data-testid="text-mailbox-mode">
            {context.data.mode === 'support' ? 'Shared' : 'Personal'}
          </span>
        )}
        <div className="relative ml-auto">
          <button onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} aria-label="Account" data-testid="button-account"
            className="grid h-7 w-7 place-items-center rounded-full bg-white/15 font-mono text-[11px] font-semibold hover:bg-white/25">
            {initials(user.firstName, user.lastName, user.email)}
          </button>
          {menu && (
            <div role="menu" className="td-card td-rise absolute right-0 top-9 w-56 p-1 text-[hsl(var(--foreground))]">
              <p className="truncate px-2 py-1.5 text-[11.5px] text-[hsl(var(--muted-foreground))]" data-testid="text-user-email">{user.email}</p>
              <button role="menuitem" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12.5px] hover:bg-[hsl(var(--muted))]" onClick={() => { setMenu(false); onDisconnect(); }} data-testid="button-disconnect">
                <LogOut className="h-3.5 w-3.5" /> Disconnect TechDesk
              </button>
            </div>
          )}
        </div>
      </header>

      {msg && (
        <div className="border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2" data-testid="section-message">
          <p className="flex items-center gap-1.5 truncate text-[12.5px] font-semibold" title={msg.subject}>
            <Mail className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden />
            <span className="truncate" data-testid="text-message-subject">{msg.subject || '(no subject)'}</span>
            {msg.hasAttachment && <Paperclip className="h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))]" aria-label="Has attachments" />}
          </p>
          <p className="truncate pl-5 text-[11px] text-[hsl(var(--muted-foreground))]">{msg.from} · {new Date(msg.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</p>
        </div>
      )}

      {/* Hidden legacy editors must not mount or generate unsaved proposals. */}
      <main className="p-2.5">{!showWorkspace && body}</main>
    </div>
    </>
  );
}
