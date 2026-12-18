import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuthUser, CreateCaseResult, CaseCustomerContext } from "@workspace/api-client-react";
import { NewCaseModal } from "./NewCaseModal";
import { KbSearchPanel } from "./KbSearchPanel";
import { ResolutionPanel, type ConfirmedResolutionData } from "./ResolutionPanel";
import type { CrmData } from "../lib/crm";
import type { Case, CaseRecord, KBEntry, ResolutionData, ResolutionDraft } from "../lib/types";
import { resolveAgentDisplayName } from "../lib/agentIdentity";
import { emptyCrm, readCrmSelection } from "../lib/crm-search";

type DialogOffice = {
  onReady(callback: () => void): void;
  context: { ui: { messageParent(message: string, options: { targetOrigin: string }): void } };
};
const params = () => new URLSearchParams(location.search);
export const isCompanionRoute = () => /^\/companion\/(auth|create|kb|resolve)\/?$/.test(location.pathname);

async function request<T>(path: string, body?: unknown, method = "POST", signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? "GET" : method, credentials: "include", cache: "no-store", signal,
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `Request failed (${response.status})`);
  return data;
}
function loadOffice(): Promise<DialogOffice> {
  return new Promise((resolve, reject) => {
    const done = () => {
      const office = (window as unknown as { Office?: DialogOffice }).Office;
      if (!office) return reject(new Error("This window must be opened from Outlook."));
      const timer = setTimeout(() => reject(new Error("Open this dialog from the TechDesk Outlook pane.")), 6000);
      office.onReady(() => { clearTimeout(timer); resolve(office); });
    };
    if ((window as unknown as { Office?: unknown }).Office) return done();
    const script = document.createElement("script");
    script.src = "https://appsforoffice.microsoft.com/lib/1/hosted/office.js";
    script.onload = done;
    script.onerror = () => reject(new Error("Microsoft Office.js could not load. Check your network."));
    document.head.append(script);
  });
}

/** Actual cockpit forms hosted in a case-bound native Office dialog. */
export function CompanionHost({ user }: { user: AuthUser }) {
  const [office, setOffice] = useState<DialogOffice | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [complete, setComplete] = useState(false);
  const [authApproved, setAuthApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<ResolutionDraft | null>(null);
  const [draftReady, setDraftReady] = useState(false);
  const [resolveKbOpen, setResolveKbOpen] = useState(false);
  const [resolvePrefill, setResolvePrefill] = useState<Partial<ResolutionData>>();
  const initial = useMemo(() => params(), []);
  const kind = location.pathname.split("/")[2];
  const caseId = initial.get("caseId");
  const binding = initial.get("binding");
  const browserHost = initial.get("host") === "browser" && kind !== "auth";
  const browserReady = browserHost && !!window.opener && !!binding && /^[A-Za-z0-9_-]{43}$/.test(binding);
  const reference = useMemo(() => ({
    messageId: initial.get("messageId") ?? "",
    mode: initial.get("mode") === "support" ? "support" as const : "personal" as const,
  }), [initial]);
  useEffect(() => {
    if (browserHost) {
      if (!browserReady) setError("Open case tools from the live TechDesk pilot.");
      return;
    }
    loadOffice().then(setOffice).catch(e => setError(e.message));
  }, [browserHost, browserReady]);
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  const send = (type: string, extra: Record<string, unknown> = {}) => {
    if (browserReady) {
      window.opener.postMessage(JSON.stringify({ type, binding, caseId, ...extra }), location.origin);
      return;
    }
    if (!office || !binding || !/^[A-Za-z0-9_-]{43}$/.test(binding)) throw new Error("Secure Outlook dialog connection is unavailable. No action was taken.");
    office.context.ui.messageParent(JSON.stringify({ type, binding, caseId, ...extra }), { targetOrigin: location.origin });
  };
  const close = () => {
    if (dirty && !confirm("Discard unsaved changes and close this window?")) return;
    try { send("close"); } catch (e) { setError((e as Error).message); }
  };
  const finish = (id: string, message: string) => {
    setDirty(false);
    setComplete(true);
    setNotice(message);
    try { send("saved", { caseId: id }); } catch (e) { setError((e as Error).message); }
  };
  const caseQuery = useQuery({
    queryKey: ["companion-case", caseId, user.id], enabled: !!caseId && kind !== "auth",
    queryFn: () => request<CaseRecord>(`/cases/${encodeURIComponent(caseId!)}`),
  });
  const customerContext = useQuery({
    queryKey: ["companion-customer-context", caseId, user.id],
    enabled: !!caseId && (kind === "kb" || kind === "resolve"),
    staleTime: 30_000,
    queryFn: ({ signal }) => request<CaseCustomerContext>(`/cases/${encodeURIComponent(caseId!)}/customer-context`, undefined, "GET", signal),
  });
  const analysis = useQuery({
    queryKey: ["companion-intake", reference, user.id], enabled: !browserHost && kind === "create" && !!reference.messageId,
    retry: false,
    queryFn: () => request<{
      title: string; accountId: string; contactId: string | null; assetId: string | null;
      priority: "MEDIUM"; category: string; description: string; assignedTo?: string; assetSerialNumber?: string;
      suggestedContact?: { name: string; email?: string; phone?: string };
    }>("/outlook/message/analyze", reference),
  });
  const crmQuery = useQuery({
    queryKey: ["companion-crm-selection", user.id, analysis.data?.accountId, analysis.data?.contactId, analysis.data?.assetId],
    enabled: kind === "create" && (browserHost || Boolean(analysis.data)),
    staleTime: 0,
    queryFn: ({ signal }): Promise<CrmData> => browserHost
      ? Promise.resolve({ ...emptyCrm, remote: true })
      : readCrmSelection(analysis.data!, signal),
  });
  useEffect(() => {
    if (kind !== "resolve" || !caseId) return;
    let active = true;
    request<ResolutionDraft | null>(`/cases/${encodeURIComponent(caseId)}/resolution-draft`)
      .then(saved => { if (active) { setDraft(saved); setDraftReady(true); } })
      .catch(e => { if (active) setError(`Could not load the resolution draft: ${e.message}`); });
    return () => { active = false; };
  }, [kind, caseId]);
  const resolved: Case | undefined = caseQuery.data && customerContext.data ? {
    ...caseQuery.data,
    customer: customerContext.data.account.name ?? (caseQuery.data.accountId ? `Customer record missing (${caseQuery.data.accountId})` : "No customer linked"),
    contact: customerContext.data.contact.name ?? (caseQuery.data.contactId ? `Contact record missing (${caseQuery.data.contactId})` : "No contact selected"),
    asset: customerContext.data.asset.name ?? (caseQuery.data.assetId ? `Machine record missing (${caseQuery.data.assetId})` : "No machine linked"),
    serialNumber: customerContext.data.asset.serialNumber ?? "N/A",
    phone: "",
  } : undefined;
  const approveAuth = async () => {
    setBusy(true); setError("");
    try {
      await request("/outlook/auth/approve", { requestId: initial.get("requestId") });
      setAuthApproved(true);
      send("authenticated");
      setNotice("Sign-in approved. Return to the Outlook task pane.");
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const useArticle = (entry: KBEntry) => {
    try {
      send("insert-text", {
        text: [entry.caseTitle, entry.summary, ...entry.steps.map(step => typeof step === "string" ? step : step.text)].filter(Boolean).join("\n\n"),
      });
      setNotice(browserHost
        ? "Solution returned to the case panel for review and copying. Nothing has been sent."
        : "Insertion requested. Review the confirmation and reply composer in Outlook. Nothing has been sent.");
    } catch (e) { setError((e as Error).message); }
  };
  const resolve = async (data: ConfirmedResolutionData) => {
    if (!caseId || !resolved) return;
    setBusy(true); setError(""); setNotice("");
    try {
      // ResolutionPanel flushes its revision-guarded save queue before calling
      // onConfirm. Do not perform a competing second draft write here.
      const { resolutionEmailAcknowledgment, ...confirmedResolution } = data;
      const result = await request<{ delivery?: string }>(`/cases/${encodeURIComponent(caseId)}/resolve`, {
        category: data.rootCause, resolvedInMinutes: Math.max(1, Math.round((Date.now() - Date.parse(resolved.createdAt)) / 60000) || 1),
        confirmedResolution, ...(data.sendEmail ? { resolutionEmailAcknowledgment } : {}),
      });
      // Resolution is already durable. KB failure must not invite another
      // resolution/send attempt: finish, with a visible publish warning.
      let warning = "";
      if (data.saveToKB) {
        try {
          await request("/kb", {
            caseId, caseTitle: resolved.title, rootCause: data.rootCause, category: data.rootCause,
            summary: data.summary, steps: data.steps,
          });
        } catch { warning += " The case was resolved, but Knowledge Base publication failed. Open TechDesk to review before retrying publication."; }
      }
      if (data.sendEmail && !["sent", "already_sent"].includes(result.delivery ?? "")) {
        warning += " Resolution email delivery is not confirmed. Check shared Sent Items before any resend; it will not be retried automatically.";
      }
      finish(caseId, `${data.type === "confirmed" ? "Case closed." : "Case is Pending Resolution and will close after seven days without further activity."}${warning}`);
    } catch (e) {
      setError(`Resolution was not confirmed: ${(e as Error).message} If the connection failed during submission, check the case before retrying.`);
      throw e;
    } finally { setBusy(false); }
  };
  const loading = kind !== "auth" && (kind === "create" ? !crmQuery.data || (!browserHost && !analysis.data) : !resolved);
  const queryError = (kind === "create" ? crmQuery.error : customerContext.error) ?? caseQuery.error ?? analysis.error;
  return <div className="min-h-screen bg-background text-foreground" onChangeCapture={() => !complete && setDirty(true)}>
    <header className="border-b bg-white px-5 py-3 flex items-center justify-between">
      <div><strong className="text-primary">TechDesk</strong><p className="text-xs text-muted-foreground">{kind === "auth" ? "Connect Outlook" : `${kind === "create" ? (browserHost ? "Create case · Live pilot" : "Create case from selected email") : kind === "kb" ? "Knowledge Base" : "Resolve case"}${caseId ? ` · ${caseId}` : ""}`}</p></div>
      <button className="text-sm underline" onClick={close}>Close</button>
    </header>
    {(error || queryError) && <div role="alert" className="m-4 border border-red-300 bg-red-50 text-red-900 p-4 rounded">{error || (queryError as Error)?.message}</div>}
    {notice && <div role="status" className="m-4 border border-blue-200 bg-blue-50 text-blue-950 p-4 rounded">{notice}</div>}
    {kind === "auth" ? <section className="max-w-md mx-auto p-8 space-y-5">
      <h1 className="text-xl font-semibold">Connect your TechDesk account</h1>
      <p>Signed in as <strong>{user.email}</strong>.</p>
      <p className="text-sm text-muted-foreground">Approve only if you opened this window from the TechDesk Outlook add-in. This connects your existing TechDesk identity; it does not grant new Microsoft mailbox permissions.</p>
      <button disabled={!office || busy || authApproved} className="rounded bg-primary text-primary-foreground px-4 py-2 disabled:opacity-50" onClick={approveAuth}>{busy ? "Connecting…" : authApproved ? "Approved" : "Connect this account"}</button>
      <a className="block text-sm underline" href={`/api/logout?returnTo=${encodeURIComponent(location.pathname + location.search)}`}>Use a different Microsoft account</a>
    </section> : !complete && queryError ? <div className="px-5 py-4">
      <p className="mb-3">Could not load the case tools. No case has been created or changed.</p>
      <button className="rounded bg-primary text-primary-foreground px-4 py-2" onClick={() => {
        if (crmQuery.isError) void crmQuery.refetch();
        if (analysis.isError) void analysis.refetch();
        if (caseQuery.isError) void caseQuery.refetch();
        if (customerContext.isError) void customerContext.refetch();
      }}>Retry loading</button>
    </div> : !complete && loading ? <p role="status" className="p-8">Loading {kind === "create" ? (browserHost ? "customer records" : "email analysis and customer records") : "case tools"}…</p> : !complete && (office || browserReady) ? <>
      {kind === "create" && (browserHost || analysis.data) && crmQuery.data && <NewCaseModal
        crm={crmQuery.data} agentName={resolveAgentDisplayName(user)} agentIdentity={user.email ?? undefined}
        onClose={close} onCreated={created => finish(created.id, browserHost ? `${created.id} created.` : `${created.id} created and the selected email linked.`)}
        initialAccount={crmQuery.data.accounts.find(a => a.id === analysis.data?.accountId)}
        initialContact={crmQuery.data.contacts.find(c => c.id === analysis.data?.contactId)}
        initialAsset={crmQuery.data.assets.find(a => a.id === analysis.data?.assetId)}
        initialNewContact={analysis.data?.suggestedContact} autoOpenNewContact={!browserHost && !analysis.data?.contactId}
        initialValues={analysis.data ? { ...analysis.data, serialNumber: analysis.data.assetSerialNumber } : undefined}
        autoDraftSummary={!browserHost}
        submitCase={browserHost ? undefined : review => request<CreateCaseResult>("/outlook/message/create", { reference, review })}
      />}
      {kind === "kb" && resolved && <KbSearchPanel active initialQuery={resolved.aiSummary || resolved.title} caseCategory={resolved.category}
        caseDescription={resolved.description} onClose={close} onUseSolution={useArticle} />}
      {kind === "resolve" && resolved && draftReady && <>
        {!busy && resolved.status !== "Closed" && <div className="px-5 py-3 border-b">
          <button className="text-primary text-sm font-semibold underline" onClick={() => setResolveKbOpen(!resolveKbOpen)}>
            {resolveKbOpen ? "Hide Knowledge Base" : "Research in Knowledge Base"}
          </button>
          <p className="text-xs text-muted-foreground mt-1">Research stays in this window; no second Outlook dialog opens.</p>
        </div>}
        {resolveKbOpen && <section className="max-h-[65vh] overflow-auto border-b">
          <KbSearchPanel active initialQuery={resolved.aiSummary || resolved.title} caseCategory={resolved.category}
            onClose={() => setResolveKbOpen(false)} onUseSolution={entry => {
              if (!confirm("Use this solution to replace the resolution summary and steps? You can edit them before confirming resolution.")) return;
              setResolvePrefill({ summary: entry.summary, steps: entry.steps });
              setDirty(true);
              setResolveKbOpen(false);
            }} />
        </section>}
        <ResolutionPanel embedded caseData={resolved} prefill={resolvePrefill}
          persistedDraft={draft} onDraftChange={value => { setDraft(value); setDirty(true); }}
          onClose={close} onConfirm={resolve} readOnly={busy || resolved.status === "Closed"} />
      </>}
    </> : null}
    {complete && <div className="px-5 py-4"><button className="rounded bg-primary text-primary-foreground px-4 py-2" onClick={close}>{browserHost ? "Return to live pilot" : "Return to Outlook"}</button></div>}
  </div>;
}
