import { api, setSessionToken } from "./companion-api";
import { loadOfficeRuntime } from "./office-runtime";

// A narrow Office.js boundary keeps UI controls host-neutral for Teams.
// Microsoft supplies Office.js at runtime; no mailbox credentials live here.
type Result<T> = { status: string; value: T; error?: { message: string; code?: number } };
type OfficeDialog = {
  close(): void;
  addEventHandler(event: string, fn: (arg: { message?: string; origin?: string; error?: number }) => void): void;
};
type MailItem = {
  itemId?: string;
  itemType?: string;
  subject?: string | {
    getAsync(callback: (r: Result<string>) => void): void;
    setAsync?(value: string, callback: (r: Result<void>) => void): void;
  };
  inReplyTo?: string | null;
  conversationId?: string;
  from?: { getAsync(callback: (r: Result<{ emailAddress: string }>) => void): void };
  body?: {
    prependAsync(html: string, options: { coercionType: string }, callback: (r: Result<void>) => void): void;
  };
  getSharedPropertiesAsync?: (callback: (r: Result<{ targetMailbox: string }>) => void) => void;
  displayReplyForm?: (data: { htmlBody: string }) => void;
};
type OfficeApi = {
  onReady(callback: (info: { host: string | null }) => void): void;
  context: {
    requirements: { isSetSupported(name: string, version?: string): boolean };
    mailbox?: {
      item?: MailItem;
      userProfile: { emailAddress: string };
      convertToRestId(id: string, version: string): string;
      convertToEwsId?(id: string, version: string): string;
      displayMessageForm?(itemId: string): void;
      addHandlerAsync(event: string, callback: () => void, complete: (r: Result<void>) => void): void;
      removeHandlerAsync(event: string, options: { handler: () => void }, complete: (r: Result<void>) => void): void;
    };
    ui: {
      displayDialogAsync(url: string, options: { height: number; width: number; displayInIframe: boolean; promptBeforeOpen?: boolean }, callback: (r: Result<OfficeDialog>) => void): void;
      openBrowserWindow?(url: string): void;
    };
  };
  MailboxEnums: { RestVersion: { v2_0: string } };
  EventType: { ItemChanged: string; DialogMessageReceived: string; DialogEventReceived: string };
};
declare global { interface Window { Office?: OfficeApi } }
type Reference = { messageId: string; mode: "personal" | "support" };
let ready: Promise<boolean> | undefined;
let currentDialog: OfficeDialog | null = null;
const savedListeners = new Set<(caseId: string, reference?: Reference) => void>();
const office = () => {
  if (!window.Office?.context.mailbox) throw new Error("Open TechDesk inside a supported Outlook client.");
  return window.Office;
};
const base64url = (data: Uint8Array) => btoa(String.fromCharCode(...data)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const nonce = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export function initializeOffice(): Promise<boolean> {
  return ready ??= loadOfficeRuntime().then(() => new Promise<boolean>(resolve => {
    if (!window.Office) return resolve(false);
    // Office.js outside Office can wait indefinitely; the standalone page is
    // installation guidance, not a simulated Outlook mailbox.
    const timeout = window.setTimeout(() => resolve(false), 3500);
    window.Office.onReady(info => { clearTimeout(timeout); resolve(info.host === "Outlook"); });
  })).catch(error => {
    ready = undefined;
    throw error;
  });
}

export async function getSelectedMessage(): Promise<Reference | null> {
  if (!await initializeOffice()) return null;
  const host = office();
  const mailbox = host.context.mailbox!;
  const item = mailbox.item;
  if (!item?.itemId || typeof item.subject === "object") return null;
  let mailboxEmail = mailbox.userProfile.emailAddress;
  if (item.getSharedPropertiesAsync) {
    const shared = await new Promise<string | null>(resolve =>
      item.getSharedPropertiesAsync!(r => resolve(r.status === "succeeded" ? r.value.targetMailbox : null)));
    if (shared) mailboxEmail = shared;
  }
  // The server decides the actual mailbox address for each mode. This config
  // endpoint reveals no credentials and prevents guessing arbitrary mailboxes.
  const config = await api<{ supportMailboxEmail: string }>("/outlook/config");
  const personal = mailbox.userProfile.emailAddress.toLowerCase();
  const selected = mailboxEmail.toLowerCase();
  if (selected !== personal && selected !== config.supportMailboxEmail.toLowerCase()) {
    throw new Error("This shared mailbox is not the configured Technical Support mailbox.");
  }
  return {
    messageId: mailbox.convertToRestId(item.itemId, host.MailboxEnums.RestVersion.v2_0),
    mode: selected === config.supportMailboxEmail.toLowerCase() ? "support" : "personal",
  };
}

export type ComposeSession = {
  item: object;
  mailboxEmail: string;
  inReplyTo?: string;
  conversationId?: string;
  isCurrent(): boolean;
  readSubject(): Promise<string>;
  applySubject(expected: string, value: string, signal?: AbortSignal): Promise<void>;
};

function officeResult<T>(start: (done: (r: Result<T>) => void) => void, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out. Check the draft in Outlook before trying again.`)), 5000);
    try {
      start(r => {
        clearTimeout(timer);
        if (r.status === "succeeded") resolve(r.value);
        else reject(new Error(r.error?.message ?? `${label} failed.`));
      });
    } catch (error) { clearTimeout(timer); reject(error); }
  });
}

/** Capture the native composer itself, never a previous read-mode selection. */
export async function getComposeSession(): Promise<ComposeSession | null> {
  if (!await initializeOffice()) return null;
  const mailbox = office().context.mailbox!;
  const item = mailbox.item;
  const subject = item?.subject;
  if (!item || !subject || typeof subject === "string" || !subject.setAsync) return null;
  const sender = async () => {
    if (item.from?.getAsync) {
      const from = await officeResult<{ emailAddress: string }>(done => item.from!.getAsync(done), "Reading the From address");
      if (!from?.emailAddress) throw new Error("Outlook could not verify the From address.");
      return from.emailAddress.toLowerCase();
    }
    if (item.getSharedPropertiesAsync) {
      const shared = (await officeResult<{ targetMailbox: string }>(done =>
        item.getSharedPropertiesAsync!(done), "Reading the shared mailbox")).targetMailbox;
      if (shared) return shared.toLowerCase();
    }
    throw new Error("Outlook could not verify the draft's From address. Use an updated Outlook client and try again.");
  };
  const mailboxEmail = await sender();
  const inReplyTo = item.inReplyTo || undefined;
  const conversationId = item.conversationId || undefined;
  const isCurrent = () => window.Office?.context.mailbox?.item === item
    && (item.inReplyTo || undefined) === inReplyTo && (item.conversationId || undefined) === conversationId;
  const assertCurrent = () => { if (!isCurrent()) throw new Error("The Outlook reply changed. Nothing was applied to the new reply. Try again."); };
  const readSubject = async () => {
    assertCurrent();
    const value = await officeResult<string>(done => subject.getAsync(done), "Reading the subject");
    assertCurrent();
    return value;
  };
  assertCurrent();
  return {
    item, mailboxEmail, inReplyTo, conversationId, isCurrent, readSubject,
    async applySubject(expected, value, signal) {
      const assertWritable = () => {
        assertCurrent();
        if (signal?.aborted) throw new Error("The subject operation was cancelled. Check the draft in Outlook.");
      };
      if (value.length > 255) throw new Error("Shorten the subject in Outlook first. Nothing was changed.");
      assertWritable();
      if (await sender() !== mailboxEmail) throw new Error("The From address changed. Nothing was applied; recheck the case.");
      if (await readSubject() !== expected) throw new Error("The subject changed. Review it and try again.");
      assertWritable();
      if (value === expected) return;
      // Outlook owns the draft; no Graph draft mutation, autosave or send hook.
      await officeResult<void>(done => subject.setAsync!(value, done), "Updating the subject");
      assertCurrent();
      if (await readSubject() !== value) throw new Error("Outlook did not confirm the subject. Check the draft before trying again.");
    },
  };
}

/** Reply only to the explicitly selected, server-verified case email. */
export async function replyInOutlook(expected: Reference, caseId: string): Promise<void> {
  if (!await initializeOffice()) throw new Error("Open TechDesk inside Outlook to reply.");
  const item = office().context.mailbox!.item;
  if (!item || typeof item.subject !== "string" || !item.displayReplyForm) {
    throw new Error("Select the received email in Outlook, then open TechDesk to reply.");
  }
  const current = await getSelectedMessage();
  if (!current || current.messageId !== expected.messageId || current.mode !== expected.mode) {
    throw new Error("The selected email changed. Select the intended case email and try again.");
  }
  const context = await api<{ caseId: string | null }>("/outlook/message/context", {
    method: "POST", body: JSON.stringify(expected),
  });
  if (context.caseId !== caseId) throw new Error("This email is no longer linked to this case. Refresh before replying.");
  // Authorization is session- and mailbox-based, never based on case creator.
  const latest = await getSelectedMessage();
  if (office().context.mailbox!.item !== item || latest?.messageId !== expected.messageId || latest?.mode !== expected.mode) {
    throw new Error("The selected email changed. Nothing was opened.");
  }
  item.displayReplyForm({ htmlBody: "" });
}

/**
 * Open a specific authorized case email in Outlook so the agent can start a
 * genuine native reply preserving its original thread and quoted history.
 * Never substitutes a new message disguised as a reply.
 */
export async function openCaseMessageInOutlook(restMessageId: string, subject: string): Promise<string> {
  if (!await initializeOffice()) throw new Error("Open TechDesk inside Outlook to open this email.");
  const host = office();
  const mailbox = host.context.mailbox!;
  if (!mailbox.displayMessageForm || !mailbox.convertToEwsId) {
    throw new Error(
      `This Outlook client cannot jump directly to "${subject || "that email"}". Select it in Outlook, then click Reply and open TechDesk in the compose window.`,
    );
  }
  const ewsId = mailbox.convertToEwsId(restMessageId, host.MailboxEnums.RestVersion.v2_0);
  mailbox.displayMessageForm(ewsId);
  return "Opened the selected email in Outlook. Click Reply there, then open TechDesk in the compose window to apply the verified case number.";
}

export function onMessageChanged(callback: () => void): () => void {
  let stopped = false;
  let remove = () => {};
  let timer: ReturnType<typeof setInterval> | undefined;
  void initializeOffice().then(supported => {
    if (stopped || !supported) return;
    const host = office();
    const mailbox = host.context.mailbox!;
    // Some pinned Outlook clients miss ItemChanged, particularly after folder
    // navigation. Poll only the local Office selection, never the mailbox/API.
    const key = () => host.context.mailbox?.item?.itemId ?? null;
    let previous = key();
    const changed = () => {
      if (stopped) return;
      previous = key();
      callback();
    };
    timer = setInterval(() => { if (key() !== previous) changed(); }, 1500);
    try {
      mailbox.addHandlerAsync(host.EventType.ItemChanged, changed, () => {});
      remove = () => mailbox.removeHandlerAsync(host.EventType.ItemChanged, { handler: changed }, () => {});
    } catch { /* The local-selection watchdog remains active if Office rejects registration. */ }
    // Reconcile selection changes that happened while Office was initializing.
    callback();
  }).catch(() => { /* Selection reads surface connection failures in the pane. */ });
  return () => { stopped = true; if (timer) clearInterval(timer); remove(); };
}
export function onDialogSaved(callback: (caseId: string, reference?: Reference) => void) {
  savedListeners.add(callback);
  return () => { savedListeners.delete(callback); };
}

async function openDialog(path: string, handler: (data: Record<string, unknown>) => Promise<void> | void, promptBeforeOpen = true): Promise<void> {
  if (currentDialog) throw new Error("Close the current TechDesk window before opening another.");
  const host = office();
  if (!host.context.requirements.isSetSupported("DialogApi", "1.1")
      || !host.context.requirements.isSetSupported("DialogOrigin", "1.1")) {
    throw new Error("This Outlook version does not support secure TechDesk dialogs. Update Outlook or use Outlook on the web.");
  }
  const binding = nonce();
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin) throw new Error("Dialog must use the TechDesk origin.");
  url.searchParams.set("binding", binding);
  await new Promise<void>((resolve, reject) => {
    host.context.ui.displayDialogAsync(url.href, { height: 82, width: 66, displayInIframe: false, promptBeforeOpen }, result => {
      if (result.status !== "succeeded") return reject(new Error(
        [12009, 12011].includes(result.error?.code ?? 0)
          ? "The TechDesk window was blocked. Allow pop-ups for Outlook in your browser, then click the action again. No case was created."
          : result.error?.message ?? "Outlook could not open the window."));
      const dialog = result.value;
      currentDialog = dialog;
      dialog.addEventHandler(host.EventType.DialogEventReceived, () => {
        if (currentDialog === dialog) currentDialog = null;
      });
      dialog.addEventHandler(host.EventType.DialogMessageReceived, arg => {
        if (arg.origin !== location.origin || !arg.message || arg.message.length > 100_000) return;
        let data: Record<string, unknown>;
        try { data = JSON.parse(arg.message); } catch { return; }
        if (data.binding !== binding || typeof data.type !== "string") return;
        Promise.resolve(handler(data)).catch(error => window.dispatchEvent(new CustomEvent("techdesk-host-error", { detail: error instanceof Error ? error.message : "Dialog operation failed." })));
      });
      resolve();
    });
  });
}

export async function connectTechDesk(): Promise<void> {
  if (!await initializeOffice()) {
    location.assign(`/api/auth/entra/login?returnTo=${encodeURIComponent(`${import.meta.env.BASE_URL}`)}`);
    return;
  }
  const verifier = nonce();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const { requestId } = await api<{ requestId: string }>("/outlook/auth/start", { method: "POST", body: JSON.stringify({ challenge }) });
  await openDialog(`/companion/auth?requestId=${encodeURIComponent(requestId)}`, async data => {
    if (data.type !== "authenticated") return;
    const { token } = await api<{ token: string }>("/outlook/auth/exchange", { method: "POST", body: JSON.stringify({ requestId, verifier }) });
    setSessionToken(token);
    currentDialog?.close();
    currentDialog = null;
    window.dispatchEvent(new Event("techdesk-auth-changed"));
  });
}

export async function disconnectTechDesk(): Promise<void> {
  await Promise.all([
    api("/outlook/auth/forget", { method: "POST" }),
    api("/mobile-auth/logout", { method: "POST" }),
  ]);
  setSessionToken(null);
  window.dispatchEvent(new Event("techdesk-auth-changed"));
}

export async function openCompanionDialog(kind: "kb" | "resolve" | "create", caseId?: string, reference?: Reference): Promise<void> {
  if (kind !== "create" && !caseId) throw new Error("Choose a linked case first.");
  reference ??= await getSelectedMessage() ?? undefined;
  const params = new URLSearchParams();
  if (caseId) params.set("caseId", caseId);
  if (reference) {
    params.set("messageId", reference.messageId);
    params.set("mode", reference.mode);
  }
  const boundCase = caseId;
  await openDialog(`/companion/${kind}?${params}`, async data => {
    if (data.type === "saved" && typeof data.caseId === "string" && (!boundCase || data.caseId === boundCase)) {
      savedListeners.forEach(listener => listener(data.caseId as string, reference));
      // Creation is durable now. Reveal the refreshed case in the pinned pane.
      if (kind === "create") {
        currentDialog?.close();
        currentDialog = null;
      }
    } else if (data.type === "insert-text" && typeof data.text === "string" && data.caseId === boundCase) {
      const selected = await getSelectedMessage();
      if (reference && (selected?.messageId !== reference.messageId || selected.mode !== reference.mode)) {
        throw new Error("The selected Outlook email changed. Nothing was inserted. Return to the original email.");
      }
      await insertReply(data.text, reference);
    } else if (data.type === "close") {
      currentDialog?.close();
      currentDialog = null;
    }
  }, kind !== "create");
}

export async function insertReply(text: string, expected?: Reference): Promise<void> {
  if (!text.trim()) throw new Error("Review or write the draft before inserting it.");
  const verifySelection = async () => {
    if (!expected) return;
    const current = await getSelectedMessage();
    if (current?.messageId !== expected.messageId || current.mode !== expected.mode) {
      throw new Error("The selected Outlook message changed. Nothing was inserted. Return to the original email or discard this draft and switch.");
    }
  };
  await verifySelection();
  const item = office().context.mailbox!.item;
  if (!item) throw new Error("Select the Outlook email you want to reply to.");
  if (!window.confirm("Insert this reviewed text into Outlook? Existing text and signatures will not be replaced. Review recipients and send from Outlook.")) {
    throw new Error("Insertion cancelled. Your Outlook email is unchanged.");
  }
  await verifySelection();
  const html = `<div>${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\n", "<br>")}</div><br>`;
  if (typeof item.subject !== "string" && item.body?.prependAsync) {
    await new Promise<void>((resolve, reject) => item.body!.prependAsync(html, { coercionType: "html" },
      r => r.status === "succeeded" ? resolve() : reject(new Error(r.error?.message ?? "Outlook could not insert the text."))));
  } else if (item.displayReplyForm) item.displayReplyForm({ htmlBody: html });
  else throw new Error("This Outlook client cannot insert a reply here. Open a reply composer first.");
}

export function openFullCase(caseId: string) {
  openWorkspaceWindow(`/?caseId=${encodeURIComponent(caseId)}`);
}

export function openHomePage() {
  openWorkspaceWindow("/");
}

export function openLargerView(caseId: string | null) {
  openWorkspaceWindow(caseId ? `/?caseId=${encodeURIComponent(caseId)}` : "/", true);
}

function openWorkspaceWindow(path: string, larger = false) {
  const url = new URL(path, location.origin).href;
  if (window.Office?.context.mailbox && window.Office.context.ui.openBrowserWindow) {
    window.Office.context.ui.openBrowserWindow(url);
  } else window.open(url, "_blank", larger
    ? "popup,width=1200,height=900,resizable=yes,scrollbars=yes,noopener,noreferrer"
    : "noopener,noreferrer");
}
