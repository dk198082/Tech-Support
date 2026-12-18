import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@workspace/case-companion-ui", async importOriginal => ({ ...await importOriginal<object>(), LEGACY_COMMUNICATION_UI: true }));
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { EmailThread } from "./EmailThread";
import { EmailComposePane } from "./EmailComposePane";
import { CaseEmailRail } from "./CaseEmailRail";
import { ContextPanel } from "./ContextPanel";
import { SummaryTab } from "./SummaryTab";
import { OverviewEmailChain } from "./OverviewEmailChain";
import type { Case, EmailComposeDraft, EmailMessage } from "../lib/types";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  invalidateQueries: vi.fn(),
  useQuery: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  directoryUsers: [] as Array<{ id: string; displayName: string; email: string; jobTitle?: string }>,
}));

async function flush() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); }

async function typeBody(testId: string, text: string) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const el = screen.getByTestId(testId);
  el.textContent = text;
  fireEvent.input(el);
}

describe("Overview Email chain", () => {
  it("places a full-width latest-email section below all four cards, preserving the full rich body and earlier conversation", () => {
    const messages = [
      { ...MESSAGES[0], body: "<p>Original <b>customer request</b> and earlier details.</p>" },
      { ...MESSAGES[1], body: `<p>Latest <strong>response</strong>.</p><p>${"Complete message content. ".repeat(60)}</p><blockquote>Forwarded original details at the end.</blockquote>` },
    ];
    render(<SummaryTab caseData={CASE} fieldEdits={{}} onSummarySave={vi.fn(async () => undefined)} emailMessages={messages} onEmailComposeAction={vi.fn()} />);
    const section = screen.getByRole("region", { name: "Email chain" });
    expect(section).toHaveClass("w-full", "min-w-0");
    expect(section.parentElement).not.toHaveClass("grid");
    expect(section.previousElementSibling).toHaveClass("grid");
    expect(section.previousElementSibling?.children).toHaveLength(2);
    expect(section.previousElementSibling?.previousElementSibling?.children).toHaveLength(2);
    expect(within(section).getByTestId("overview-email-content-outbound-1")).toHaveTextContent("Forwarded original details at the end.");
    expect(within(section).getByTestId("overview-email-content-outbound-1").querySelector("strong")).toHaveTextContent("response");
    expect(section).toHaveTextContent("Original customer request and earlier details.");
    expect(within(section).queryByTestId("overview-email-message-inbound-1")).toBeNull();
    expect(within(section).getByRole("button", { name: "Reply" })).toBeEnabled();
    expect(within(section).getByRole("button", { name: "Forward" })).toBeEnabled();
    expect(within(section).queryByRole("button", { name: "Reply All" })).toBeNull();
  });

  it("opens real Reply and Forward drafts containing case-number subjects and the full conversation", () => {
    const onComposeAction = vi.fn();
    const messages = [MESSAGES[0], { ...MESSAGES[1], subject: "Case - 10423 Other case correspondence" }];
    render(<OverviewEmailChain caseId={CASE.id} messages={messages} onComposeAction={onComposeAction} />);
    for (const action of ["reply", "forward"] as const) {
      fireEvent.click(screen.getByTestId(`overview-email-${action}-outbound-1`));
      expect(onComposeAction).toHaveBeenLastCalledWith(action, messages[1], messages);
      const [, message, thread] = onComposeAction.mock.lastCall!;
      const editor = render(<EmailComposePane
        caseData={CASE} crm={CRM_WITH_CONTACTS} messages={messages}
        draft={{ requestId: action === "reply" ? 1 : 2, caseId: CASE.id, action, message, thread }}
        onSendAndLog={vi.fn()} onClose={vi.fn()}
      />);
      expect(screen.getByTestId("compose-subject")).toHaveValue(`Case - 1042 ${action === "reply" ? "RE" : "FW"}: Case - 10423 Other case correspondence`);
      expect(screen.getByTestId("compose-body").textContent).toContain("The machine is down. Logs are attached.");
      expect(screen.getByTestId("compose-body").textContent).toContain("We are investigating.");
      editor.unmount();
    }
  });

  it("handles loading, errors, retry, empty cases, and updates to the latest email without showing the previous case", () => {
    const onRetry = vi.fn();
    const view = render(<OverviewEmailChain caseId={CASE.id} messages={[]} loading />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading email chain");
    view.rerender(<OverviewEmailChain caseId={CASE.id} messages={[]} error onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    view.rerender(<OverviewEmailChain caseId={CASE.id} messages={[]} />);
    expect(screen.getByText("No emails are associated with this case yet.")).toBeInTheDocument();
    view.rerender(<OverviewEmailChain caseId={CASE.id} messages={MESSAGES} onComposeAction={vi.fn()} />);
    expect(screen.getByTestId("overview-email-content-outbound-1")).toHaveTextContent("We are investigating.");
    const newest = { ...MESSAGES[1], id: "newest-email", body: "<p>Newly received response.</p>" };
    view.rerender(<OverviewEmailChain caseId={CASE.id} messages={[...MESSAGES, newest]} onComposeAction={vi.fn()} />);
    expect(screen.getByTestId("overview-email-content-newest-email")).toHaveTextContent("Newly received response.");
    view.rerender(<OverviewEmailChain caseId="CASE-9001" messages={[{ ...newest, body: "<p>Different case email.</p>" }]} onComposeAction={vi.fn()} />);
    expect(screen.getByTestId("overview-email-chain")).not.toHaveTextContent("Newly received response.");
    expect(mocks.useQuery).toHaveBeenLastCalledWith(expect.objectContaining({ queryKey: ["email-body-html", "CASE-9001", "newest-email"] }));
  });
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
  useQuery: mocks.useQuery,
}));

vi.mock("@workspace/api-client-react", () => ({
  useGetCaseLatestUpdateSource: () => ({ data: null }),
  getGetCaseLatestUpdateSourceQueryKey: (id: string) => ["latest-update-source", id],
  useGetCaseNextStep: () => ({ isPending: true, data: undefined }),
  getGetCaseNextStepQueryKey: (id: string) => ["case-next-step", id],
  useSuggestCaseNextStep: () => ({ mutateAsync: vi.fn() }),
  useSaveCaseNextStep: () => ({ mutateAsync: vi.fn() }),
  useSendEmailMessage: () => ({ mutate: mocks.mutate }),
  getListEmailMessagesQueryKey: (caseId: string) => ["email", caseId],
  useListDirectoryUsers: () => ({ data: mocks.directoryUsers }),
  getListDirectoryUsersQueryKey: () => ["directory"],
}));

vi.mock("../hooks/use-session-key", () => ({ useSessionKey: () => "agent-1" }));
vi.mock("../hooks/use-email-workspace", async () => {
  const api = await import("../lib/email-workspace-api");
  return {
    useEmailWorkspace: () => ({
      workspace: undefined, preferences: api.DEFAULT_PREFERENCES, signatures: [], drafts: [], settled: true,
      isLoading: false, isError: false, data: undefined,
    }),
    useWorkspaceMutations: () => ({}),
    useMessageReadState: () => ({ mutate: vi.fn(), isPending: false }),
  };
});
vi.mock("../lib/email-workspace-api", async importOriginal => ({
  ...(await importOriginal<typeof import("../lib/email-workspace-api")>()),
  createDraft: vi.fn(async (_m: string, input: Record<string, unknown>) => ({ ...input, id: "draft-1", revision: 1, updatedAt: new Date().toISOString() })),
  saveDraft: vi.fn(async (_m: string, id: string, input: Record<string, unknown>) => ({ ...input, id, revision: 2, updatedAt: new Date().toISOString() })),
  deleteDraft: vi.fn(async () => undefined),
  getDraft: vi.fn(),
  fetchWorkspace: vi.fn(async () => ({ drafts: [] })),
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error },
}));

vi.mock("./TeamsChat", () => ({ TeamsChat: () => null }));
vi.mock("./TeamsConnectionControls", () => ({ TeamsConnectionControls: () => null }));

describe("right-pane email conversation", () => {
  it("shows earlier messages as rich quoted history, excluding messages later than the selected email", () => {
    const messages: EmailMessage[] = [
      { ...MESSAGES[0], body: "<p>Original request with <strong>important details</strong>.</p>" },
      { ...MESSAGES[1], body: "<p>First response with <em>advice</em>.</p>" },
      { ...MESSAGES[1], id: "later-1", body: "<p>A reply that arrived later.</p>" },
    ];
    mocks.useQuery.mockImplementation(({ queryKey }: { queryKey: readonly string[] }) => ({
      data: { body: messages.find(message => message.id === queryKey[2])?.body },
      isLoading: false,
    }));
    const onComposeAction = vi.fn();
    render(<CaseEmailRail caseId={CASE.id} messages={messages} onOpenThread={vi.fn()} onCompose={vi.fn()} onComposeAction={onComposeAction} />);
    fireEvent.click(screen.getByTestId("right-email-toggle-outbound-1"));
    const history = screen.getByTestId("right-email-history-outbound-1");
    expect(history).toHaveTextContent("Original request with important details.");
    expect(history.querySelector("strong")).toHaveTextContent("important details");
    expect(history).not.toHaveTextContent("A reply that arrived later.");
    fireEvent.click(screen.getByTestId("right-email-forward-outbound-1"));
    expect(onComposeAction).toHaveBeenCalledWith("forward", messages[1], messages.slice(0, 2));
    fireEvent.click(screen.getByTestId("right-email-toggle-inbound-1"));
    expect(screen.queryByTestId("right-email-history-inbound-1")).toBeNull();
  });

  it("does not repeat an earlier message already fully quoted in the native HTML body", () => {
    const priorBody = "<p>This is the complete earlier request with enough detail to recognize it.</p>";
    const currentBody = `<p>Our response.</p><blockquote>${priorBody}</blockquote>`;
    const messages = [{ ...MESSAGES[0], body: priorBody }, { ...MESSAGES[1], body: currentBody }];
    mocks.useQuery.mockImplementation(({ queryKey }: { queryKey: readonly string[] }) => ({
      data: { body: messages.find(message => message.id === queryKey[2])?.body },
      isLoading: false,
    }));
    render(<CaseEmailRail caseId={CASE.id} messages={messages} onOpenThread={vi.fn()} onCompose={vi.fn()} />);
    expect(screen.getByTestId("right-email-content-outbound-1")).toHaveTextContent("complete earlier request");
    expect(screen.queryByTestId("email-history-content-inbound-1")).toBeNull();
  });

  it("applies rich cumulative history to the middle Email view as well", () => {
    mocks.useQuery.mockImplementation(({ queryKey }: { queryKey: readonly string[] }) => ({
      data: { body: queryKey[2] === "inbound-1" ? "<p>Earlier <b>formatted</b> request.</p>" : "<p>Current response.</p>" },
      isLoading: false,
    }));
    render(<EmailThread caseData={CASE} crm={CRM_WITH_CONTACTS} messages={MESSAGES} onSendAndLog={vi.fn()} onMarkRead={vi.fn()} />);
    expect(screen.getByTestId("case-email-history").querySelector("b")).toHaveTextContent("formatted");
    fireEvent.click(screen.getByTestId("btn-toggle-email-inbound-1"));
    expect(screen.queryByTestId("case-email-history")).toBeNull();
    expect(screen.getByTestId("case-email-preview")).not.toHaveTextContent("Current response.");
  });

  it("shows all message headers, with independently expandable full bodies and attachments", () => {
    const onComposeAction = vi.fn();
    render(<CaseEmailRail caseId={CASE.id} messages={MESSAGES} onOpenThread={vi.fn()} onCompose={vi.fn()} onComposeAction={onComposeAction} />);
    expect(screen.getByTestId("right-email-toggle-outbound-1")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("right-email-toggle-inbound-1")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByTestId("right-email-toggle-inbound-1"));
    expect(screen.getByTestId("right-email-content-inbound-1")).toHaveTextContent("The machine is down.");
    expect(screen.getByTestId("right-email-content-outbound-1")).toHaveTextContent("We are investigating.");
    expect(screen.getByTestId("right-email-attachments-inbound-1")).toHaveTextContent("machine-logs.zip");
    fireEvent.click(screen.getByTestId("right-email-toggle-outbound-1"));
    expect(screen.queryByTestId("right-email-content-outbound-1")).toBeNull();
    expect(screen.getByTestId("right-email-content-inbound-1")).toBeInTheDocument();
    for (const action of ["reply", "replyAll", "forward"] as const) {
      fireEvent.click(screen.getByTestId(`right-email-${action}-inbound-1`));
      expect(onComposeAction).toHaveBeenLastCalledWith(action, MESSAGES[0], [MESSAGES[0]]);
    }
  });

  it("uses the fetched full body, rather than a preview, for per-message compose actions", () => {
    mocks.useQuery.mockReturnValue({ data: { body: "<p>Complete conversation content</p>" }, isLoading: false });
    const onComposeAction = vi.fn();
    render(<CaseEmailRail caseId={CASE.id} messages={MESSAGES} onOpenThread={vi.fn()} onCompose={vi.fn()} onComposeAction={onComposeAction} />);
    fireEvent.click(screen.getByTestId("right-email-forward-outbound-1"));
    expect(onComposeAction).toHaveBeenCalledWith("forward", expect.objectContaining({ id: "outbound-1", body: "<p>Complete conversation content</p>" }), expect.arrayContaining([expect.objectContaining({ id: "outbound-1", body: "<p>Complete conversation content</p>" })]));
  });

  it("shows a retryable body error without forwarding partial content", () => {
    const refetch = vi.fn();
    mocks.useQuery.mockReturnValue({ isError: true, isLoading: false, data: undefined, refetch });
    render(<CaseEmailRail caseId={CASE.id} messages={MESSAGES} onOpenThread={vi.fn()} onCompose={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load this email");
    expect(screen.getByTestId("right-email-forward-outbound-1")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("retains the thread when the right composer opens, and passes per-message reply actions to the existing draft handler", async () => {
    const onEmailComposeAction = vi.fn();
    const onStartEmailCompose = vi.fn();
    const props = { caseData: CASE, crm: CRM_WITH_CONTACTS, emailMessages: MESSAGES, onLoopInDept: vi.fn(), onSendAndLog: vi.fn(), onEmailComposeAction, onStartEmailCompose };
    const view = render(<ContextPanel {...props} emailOpenTrigger={0} />);
    view.rerender(<ContextPanel {...props} emailOpenTrigger={1} />);
    expect(screen.getByTestId("email-compose-pane")).toBeInTheDocument();
    expect(screen.getByTestId("case-email-conversation")).toBeInTheDocument();
    expect(screen.getByTestId("right-email-toggle-inbound-1")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("right-email-toggle-inbound-1"));
    await typeBody("compose-body", "Draft preserved while resizing.");
    fireEvent.keyDown(screen.getByTestId("email-thread-composer-divider"), { key: "ArrowDown" });
    expect(screen.getByTestId("compose-body")).toHaveTextContent("Draft preserved while resizing.");
    expect(screen.getByTestId("right-email-toggle-inbound-1")).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByTestId("right-email-replyAll-inbound-1"));
    expect(onEmailComposeAction).toHaveBeenCalledWith("replyAll", MESSAGES[0], [MESSAGES[0]]);
    expect(screen.getByTestId("email-compose-pane")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    // Dirty content: Escape asks to save/discard/keep editing before closing.
    fireEvent.click(await screen.findByTestId("draft-discard"));
    await flush();
    expect(screen.queryByTestId("email-compose-pane")).toBeNull();
    expect(screen.getByTestId("case-email-conversation")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-case-rail-compose"));
    expect(onStartEmailCompose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("email-compose-pane")).toBeInTheDocument();
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.directoryUsers = [];
  mocks.useQuery.mockReturnValue({ data: undefined, isLoading: false });
});

const CASE: Case = {
  id: "CASE-1042",
  title: "Machine not powering on",
  status: "In Progress",
  priority: "HIGH",
  customer: "Acme Corp",
  contact: "John Smith",
  phone: "",
  asset: "",
  serialNumber: "",
  accountId: "account-1",
  contactId: "contact-1",
  assetId: "asset-1",
  assignedTo: "Agent",
  owner: "Agent",
  nextActionBy: "Customer",
  createdAt: "2026-08-19",
  modifiedAt: "2026-08-19",
  slaSecondsRemaining: 3600,
  category: "Hardware",
  description: "Machine will not power on.",
  aiSummary: "",
  log: [],
};

const MESSAGES: EmailMessage[] = [
  {
    id: "inbound-1",
    from: "John Smith",
    fromEmail: "john@acme.example",
    direction: "inbound",
    timestamp: "Aug 19, 2026 09:00 AM",
    subject: "Machine not powering on",
    body: "The machine is down. Logs are attached.",
    isRead: true,
    toRecipients: [{ address: "support@techdesk.example", name: "TechDesk Support" }],
    ccRecipients: [{ address: "ops@acme.example", name: "Acme Operations" }],
    hasAttachment: true,
    attachments: [{
      id: "attachment-1",
      name: "machine-logs.zip",
      contentType: "application/zip",
      source: "email",
      emailId: "inbound-1",
    }],
  },
  {
    id: "outbound-1",
    from: "Agent",
    fromEmail: "support@techdesk.example",
    direction: "outbound",
    timestamp: "Aug 19, 2026 09:15 AM",
    subject: "RE: Machine not powering on",
    body: "We are investigating.",
    isRead: true,
  },
];

const CRM_WITH_CONTACTS = {
  accounts: [{ id: "account-1", name: "Acme Corp" }],
  contacts: [
    { id: "contact-1", accountId: "account-1", name: "John Smith", phone: "", email: "john@acme.example" },
    { id: "customer", accountId: "account-1", name: "Customer", phone: "", email: "customer@acme.example" },
    { id: "one", accountId: "account-1", name: "Contact One", phone: "", email: "one@acme.example" },
    { id: "two", accountId: "account-1", name: "Contact Two", phone: "", email: "two@acme.example" },
    { id: "colleague", accountId: "account-1", name: "Customer Colleague", phone: "", email: "colleague@techdesk.example" },
    { id: "reviewer", accountId: "account-1", name: "Private Reviewer", phone: "", email: "private-reviewer@techdesk.example" },
  ],
  assets: [],
  serviceLocations: [],
};

function draft(action: EmailComposeDraft["action"]): EmailComposeDraft {
  return {
    requestId: 1,
    caseId: CASE.id,
    action,
    message: MESSAGES[0],
    thread: MESSAGES,
  };
}

describe("case email reply workflows", () => {
  it("dismisses the in-thread recipient picker with Escape or an outside click without removing recipients", () => {
    render(
      <EmailThread
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onMarkRead={vi.fn()}
        openTrigger={1}
      />,
    );

    fireEvent.click(screen.getByTestId("btn-add-recipient-to"));
    expect(screen.getByTestId("recipient-picker-to")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("recipient-picker-to")).not.toBeInTheDocument();
    expect(screen.getByTestId("remove-recipient-to-john@acme.example")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-add-recipient-to"));
    fireEvent.pointerDown(screen.getByPlaceholderText("Type your reply…"));
    expect(screen.queryByTestId("recipient-picker-to")).not.toBeInTheDocument();
    expect(screen.getByTestId("remove-recipient-to-john@acme.example")).toBeInTheDocument();
  });

  it("dismisses the full compose recipient picker with Escape, body focus, and outside clicks", () => {
    const onClose = vi.fn();
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onClose={onClose}
      />,
    );

    const input = screen.getByTestId("compose-input-to");
    fireEvent.click(input);
    expect(screen.getByTestId("compose-picker-to")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("compose-picker-to")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(input);
    fireEvent.pointerDown(screen.getByTestId("compose-body"));
    expect(screen.queryByTestId("compose-picker-to")).not.toBeInTheDocument();

    fireEvent.click(input);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("compose-picker-to")).not.toBeInTheDocument();
    expect(screen.getByTestId("compose-remove-to-john@acme.example")).toBeInTheDocument();
  });

  it("closes the full compose pane on Escape when no recipient lookup is open", () => {
    const onClose = vi.fn();
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onClose={onClose}
      />,
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers Reply, Reply all, and Forward on an expanded message and passes the selected thread", () => {
    const onComposeAction = vi.fn();
    render(
      <EmailThread
        caseData={CASE}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onMarkRead={vi.fn()}
        onComposeAction={onComposeAction}
      />,
    );

    fireEvent.click(screen.getByTestId("btn-toggle-email-inbound-1"));
    expect(screen.getByTestId("email-action-reply-inbound-1")).toBeInTheDocument();
    expect(screen.getByTestId("email-action-reply-all-inbound-1")).toBeInTheDocument();
    expect(screen.getByTestId("email-action-forward-inbound-1")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("email-action-reply-all-inbound-1"));
    expect(onComposeAction).toHaveBeenCalledWith("replyAll", MESSAGES[0], [MESSAGES[0]]);
    expect(screen.queryByPlaceholderText("Type your reply…")).not.toBeInTheDocument();
  });

  it("keeps the attachment indicator in the case list and opens the Inbox-style attachment section in full view", () => {
    render(
      <EmailThread
        caseData={CASE}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onMarkRead={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Has attachment")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("btn-toggle-email-inbound-1"));

    expect(screen.getByTestId("case-email-attachments-inbound-1")).toBeInTheDocument();
    expect(screen.getByTestId("case-email-preview")).toHaveTextContent("The machine is down. Logs are attached.");
    expect(screen.getByTestId("case-email-preview")).not.toHaveTextContent("We are investigating.");
    expect(screen.getByTestId("case-email-preview")).toHaveStyle({
      fontFamily: 'Calibri, "Segoe UI", Arial, sans-serif',
      fontSize: "14px",
      lineHeight: "1.45",
    });
    expect(screen.queryByTestId("case-email-history")).toBeNull();
    expect(screen.queryByText("Previous conversation")).not.toBeInTheDocument();
    expect(screen.queryByTestId("case-email-conversation")).not.toBeInTheDocument();
    expect(screen.getByTestId("case-email-attachment-view-inbound-1-attachment-1")).toHaveAttribute(
      "href",
      "/api/email/CASE-1042/messages/inbound-1/attachments/attachment-1/view",
    );
  });

  it("marks a mounted case read once without looping when message props refresh", () => {
    const onMarkRead = vi.fn();
    const { rerender } = render(
      <EmailThread
        caseData={CASE}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onMarkRead={onMarkRead}
      />,
    );

    rerender(
      <EmailThread
        caseData={CASE}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        messages={[...MESSAGES]}
        onSendAndLog={vi.fn()}
        onMarkRead={vi.fn()}
      />,
    );

    expect(onMarkRead).toHaveBeenCalledTimes(1);
  });

  it("explains when a legacy case email has an attachment marker but no recoverable file metadata", () => {
    render(
      <EmailThread
        caseData={CASE}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        messages={[{ ...MESSAGES[0], attachments: undefined }]}
        onSendAndLog={vi.fn()}
        onMarkRead={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("btn-toggle-email-inbound-1"));
    expect(screen.getByText(/may have attachments, but their files are no longer available/i)).toBeInTheDocument();
    expect(screen.queryByText("attachment.pdf")).not.toBeInTheDocument();
  });

  it("includes original attachments by default in a Forward and quotes the full thread in the body", () => {
    render(
      <EmailComposePane
        caseData={{ ...CASE, assignedTo: "btait@tiniusolsen.com" }}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        messages={MESSAGES}
        draft={draft("forward")}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("compose-subject")).toHaveValue("Case - 1042 FW: Machine not powering on");
    expect(screen.getByTestId("forward-attachments-included")).toHaveTextContent("machine-logs.zip");
    const body = screen.getByTestId("compose-body");
    expect(body.textContent).toMatch(/From:\s*John Smith <john@acme.example>/);
    expect(body.textContent).toContain("Subject:");
    expect(body.textContent).toContain("The machine is down. Logs are attached.");
    expect(body.textContent).toMatch(/From:\s*Agent <support@techdesk.example>/);
    expect(body.textContent).toContain("We are investigating.");
    expect(screen.queryByTestId("compose-thread-context")).not.toBeInTheDocument();
  });

  it("sends the reply text together with the quoted conversation", async () => {
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        draft={draft("reply")}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await flush();
    const body = screen.getByTestId("compose-body");
    const quotedHtml = body.innerHTML;
    body.innerHTML = `<div>We are reviewing this now.</div>${quotedHtml}`;
    fireEvent.input(body);
    fireEvent.click(screen.getByTestId("compose-btn-send"));

    await flush();
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          body: expect.stringContaining("We are reviewing this now."),
        }),
      }),
      expect.anything(),
    );
    const sentBody = mocks.mutate.mock.calls[0][0].data.body as string;
    expect(sentBody).toContain("Subject:");
    expect(sentBody).toContain("The machine is down. Logs are attached.");
    expect(mocks.mutate.mock.calls[0][0].data.bodyHtml).toContain("data-techdesk-quote");
    expect(mocks.mutate.mock.calls[0][0].data.workspaceDraftId).toBe("draft-1");
  });

  it("lets an agent choose whether a Reply includes original attachments", () => {
    render(
      <EmailComposePane
        caseData={{ ...CASE, assignedTo: "btait@tiniusolsen.com" }}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        draft={draft("reply")}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const includeOriginalAttachments = screen.getByRole("checkbox");
    expect(includeOriginalAttachments).not.toBeChecked();
    fireEvent.click(includeOriginalAttachments);
    expect(includeOriginalAttachments).toBeChecked();
    expect(screen.getByTestId("compose-subject")).toHaveValue("Case - 1042 RE: Machine not powering on");
  });

  it("does not duplicate a case reference already present in a reply subject", () => {
    const caseReferencedDraft = {
      ...draft("reply"),
      message: { ...MESSAGES[0], subject: "[CASE-1042] Machine not powering on" },
    };
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        draft={caseReferencedDraft}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("compose-subject")).toHaveValue("RE: [CASE-1042] Machine not powering on");
  });

  it("treats any typed Tinius Olsen address as internal and leaves CC/BCC empty", async () => {
    const onAfterSend = vi.fn();
    const onSendAndLog = vi.fn();
    mocks.mutate.mockImplementation((_input, callbacks) => {
      callbacks.onSuccess({ id: "sent-email" } as EmailMessage);
      callbacks.onSettled();
    });
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        draft={draft("forward")}
        onSendAndLog={onSendAndLog}
        onClose={vi.fn()}
        onAfterSend={onAfterSend}
      />,
    );

    const toInput = screen.getByTestId("compose-input-to");
    fireEvent.change(toInput, { target: { value: "michael.millane@tiniusolsen.com" } });
    fireEvent.keyDown(toInput, { key: "Enter" });

    expect(screen.getByTestId("compose-remove-to-michael.millane@tiniusolsen.com")).toBeInTheDocument();
    expect(screen.queryByTestId("compose-remove-cc-michael.millane@tiniusolsen.com")).not.toBeInTheDocument();
    expect(screen.queryByTestId("compose-remove-bcc-michael.millane@tiniusolsen.com")).not.toBeInTheDocument();

    await typeBody("compose-body", "Testing hard code logging.");
    expect(screen.getByTestId("compose-btn-send")).toBeEnabled();
    fireEvent.click(screen.getByTestId("compose-btn-send"));

    await flush();
    expect(onAfterSend).toHaveBeenCalledWith({
      address: "michael.millane@tiniusolsen.com",
      label: "michael.millane@tiniusolsen.com",
      kind: "internal",
    });
    await flush();
    expect(onSendAndLog).toHaveBeenCalledWith(
      expect.objectContaining({ id: "sent-email" }),
      expect.objectContaining({
        description: "Internal email sent to michael.millane@tiniusolsen.com.",
      }),
    );
  });

  it("adds Brian Bushey to To when selected by name and never duplicates him into CC or BCC", () => {
    mocks.directoryUsers = [
      {
        id: "brian-bushey",
        displayName: "Brian Bushey",
        email: "bbushey@tiniusolsen.com",
        jobTitle: "Service Manager",
      },
      {
        id: "seed-user",
        displayName: "Seed User",
        email: "seed.user@techdesk.example",
        jobTitle: "Demo",
      },
    ];
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        draft={draft("forward")}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const toInput = screen.getByTestId("compose-input-to");
    fireEvent.change(toInput, { target: { value: "Brian Bushey" } });

    const brianOption = screen.getByTestId("compose-option-to-bbushey@tiniusolsen.com");
    fireEvent.mouseDown(brianOption);
    fireEvent.click(brianOption);

    expect(screen.getByTestId("compose-remove-to-bbushey@tiniusolsen.com")).toBeInTheDocument();
    expect(screen.queryByTestId("compose-remove-cc-bbushey@tiniusolsen.com")).not.toBeInTheDocument();
    expect(screen.queryByTestId("compose-remove-bcc-bbushey@tiniusolsen.com")).not.toBeInTheDocument();
    expect(toInput).toHaveValue("");

    fireEvent.click(screen.getByTestId("compose-input-cc"));
    expect(screen.queryByTestId("compose-option-cc-bbushey@tiniusolsen.com")).not.toBeInTheDocument();
    expect(screen.queryByTestId("compose-option-cc-seed.user@techdesk.example")).not.toBeInTheDocument();
  });

  it("does not manufacture a seed address when the case contact has no CRM email", () => {
    render(
      <EmailComposePane
        caseData={CASE}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        messages={[]}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("compose-remove-to-johnsmith@acmecorp.com")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("compose-input-to"));
    expect(screen.queryByTestId("compose-option-to-johnsmith@acmecorp.com")).not.toBeInTheDocument();
  });

  it("accepts a complete external address even when it is not already in a directory", () => {
    render(
      <EmailComposePane
        caseData={CASE}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        messages={MESSAGES}
        draft={draft("forward")}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const toInput = screen.getByTestId("compose-input-to");
    fireEvent.change(toInput, { target: { value: "unknown@outside.example" } });
    fireEvent.keyDown(toInput, { key: "Enter" });

    expect(screen.getByTestId("compose-remove-to-unknown@outside.example")).toBeInTheDocument();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("keeps To, Cc, and Bcc separate in the final case-email payload", async () => {
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        draft={draft("forward")}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    for (const [field, address] of [
      ["to", "customer@acme.example"],
      ["cc", "colleague@techdesk.example"],
      ["bcc", "private-reviewer@techdesk.example"],
    ] as const) {
      const input = screen.getByTestId(`compose-input-${field}`);
      fireEvent.change(input, { target: { value: address } });
      fireEvent.keyDown(input, { key: "Enter" });
    }
    await typeBody("compose-body", "Separated recipients.");
    fireEvent.click(screen.getByTestId("compose-btn-send"));
    fireEvent.click(screen.getByTestId("recipient-assignment-option-customer@acme.example"));
    fireEvent.click(screen.getByTestId("button-confirm-recipient-assignment"));

    await flush();
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          toEmail: "customer@acme.example",
          cc: "colleague@techdesk.example",
          bcc: "private-reviewer@techdesk.example",
        }),
      }),
      expect.anything(),
    );
  });

  it("sends immediately for one recipient and assigns only after delivery succeeds", async () => {
    const onAfterSend = vi.fn();
    mocks.mutate.mockImplementation((_input, callbacks) => {
      callbacks.onSuccess({ id: "sent-email" } as EmailMessage);
      callbacks.onSettled();
    });
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
        onAfterSend={onAfterSend}
      />,
    );

    await typeBody("compose-body", "We are reviewing the logs.");
    fireEvent.click(screen.getByTestId("compose-btn-send"));

    expect(screen.queryByTestId("recipient-assignment-dialog")).not.toBeInTheDocument();
    await flush();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    await flush();
    expect(onAfterSend).toHaveBeenCalledWith({
      address: "john@acme.example",
      label: "John Smith",
      kind: "external",
    });
  });

  it("requires an explicit multi-recipient choice, supports cancellation, and uses the selected internal recipient", async () => {
    const onAfterSend = vi.fn();
    mocks.directoryUsers = [{
      id: "bobby",
      displayName: "Bobby Tait",
      email: "btait@tiniusolsen.com",
      jobTitle: "Support Engineer",
    }];
    mocks.mutate.mockImplementation((_input, callbacks) => {
      callbacks.onSuccess({ id: "sent-email" } as EmailMessage);
      callbacks.onSettled();
    });
    render(
      <EmailComposePane
        caseData={{ ...CASE, assignedTo: "btait@tiniusolsen.com" }}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        draft={draft("forward")}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
        onAfterSend={onAfterSend}
      />,
    );

    fireEvent.change(screen.getByTestId("compose-input-to"), {
      target: { value: "customer@acme.example;btait@tiniusolsen.com" },
    });
    fireEvent.keyDown(screen.getByTestId("compose-input-to"), { key: "Enter" });
    await typeBody("compose-body", "Please review this issue.");
    fireEvent.click(screen.getByTestId("compose-btn-send"));

    expect(screen.getByTestId("recipient-assignment-dialog")).toBeInTheDocument();
    expect(screen.getByText("Internal")).toBeInTheDocument();
    expect(screen.getByText("External")).toBeInTheDocument();
    expect(screen.getByTestId("recipient-assignment-option-btait@tiniusolsen.com").querySelector("input")).toBeChecked();
    expect(mocks.mutate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("button-cancel-recipient-assignment"));
    expect(screen.queryByTestId("recipient-assignment-dialog")).not.toBeInTheDocument();
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId("compose-body")).toHaveTextContent("Please review this issue.");

    fireEvent.click(screen.getByTestId("compose-btn-send"));
    fireEvent.click(screen.getByTestId("recipient-assignment-option-btait@tiniusolsen.com"));
    fireEvent.click(screen.getByTestId("button-confirm-recipient-assignment"));

    await flush();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    await flush();
    expect(onAfterSend).toHaveBeenCalledWith({
      address: "btait@tiniusolsen.com",
      label: "Bobby Tait",
      kind: "internal",
    });
  });

  it("does not assign or log a selected recipient when multi-recipient delivery fails", async () => {
    const onAfterSend = vi.fn();
    const onSendAndLog = vi.fn();
    mocks.mutate.mockImplementation((_input, callbacks) => {
      callbacks.onError(new Error("Microsoft Graph unavailable"));
      callbacks.onSettled();
    });
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        draft={draft("forward")}
        onSendAndLog={onSendAndLog}
        onClose={vi.fn()}
        onAfterSend={onAfterSend}
      />,
    );

    fireEvent.change(screen.getByTestId("compose-input-to"), {
      target: { value: "one@acme.example;two@acme.example" },
    });
    fireEvent.keyDown(screen.getByTestId("compose-input-to"), { key: "Enter" });
    await typeBody("compose-body", "Please review.");
    fireEvent.click(screen.getByTestId("compose-btn-send"));
    fireEvent.click(screen.getByTestId("recipient-assignment-option-one@acme.example"));
    fireEvent.click(screen.getByTestId("button-confirm-recipient-assignment"));

    await flush();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(onAfterSend).not.toHaveBeenCalled();
    expect(onSendAndLog).not.toHaveBeenCalled();
    expect(screen.getByTestId("compose-body")).toHaveTextContent("Please review.");
  });

  it("requires a choice when one To recipient and one CC recipient will receive the email", async () => {
    const onAfterSend = vi.fn();
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
        onAfterSend={onAfterSend}
      />,
    );

    fireEvent.change(screen.getByTestId("compose-input-cc"), {
      target: { value: "colleague@techdesk.example" },
    });
    fireEvent.keyDown(screen.getByTestId("compose-input-cc"), { key: "Enter" });
    await typeBody("compose-body", "Please review together.");
    fireEvent.click(screen.getByTestId("compose-btn-send"));

    expect(screen.getByTestId("recipient-assignment-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-cancel-recipient-assignment"));

    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(onAfterSend).not.toHaveBeenCalled();
    expect(screen.getByTestId("compose-body")).toHaveTextContent("Please review together.");
  });

  it("requires a choice when one To recipient and one BCC recipient will receive the email, without assigning after failure", async () => {
    const onAfterSend = vi.fn();
    mocks.mutate.mockImplementation((_input, callbacks) => {
      callbacks.onError(new Error("Delivery failed"));
      callbacks.onSettled();
    });
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
        onAfterSend={onAfterSend}
      />,
    );

    fireEvent.change(screen.getByTestId("compose-input-bcc"), {
      target: { value: "private-reviewer@techdesk.example" },
    });
    fireEvent.keyDown(screen.getByTestId("compose-input-bcc"), { key: "Enter" });
    await typeBody("compose-body", "Please review privately.");
    fireEvent.click(screen.getByTestId("compose-btn-send"));

    expect(screen.getByTestId("recipient-assignment-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("recipient-assignment-option-private-reviewer@techdesk.example"));
    fireEvent.click(screen.getByTestId("button-confirm-recipient-assignment"));

    await flush();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(onAfterSend).not.toHaveBeenCalled();
    expect(screen.getByTestId("compose-body")).toHaveTextContent("Please review privately.");
  });

  it("sends selected Knowledge Base documents as attachments", async () => {
    render(
      <EmailComposePane
        caseData={CASE}
        crm={CRM_WITH_CONTACTS}
        messages={MESSAGES}
        knowledgeBaseAttachments={[{ documentId: "doc-guide", name: "Calibration guide.pdf" }]}
        onSendAndLog={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("compose-kb-attachments")).toHaveTextContent("Calibration guide.pdf");
    await typeBody("compose-body", "Please see the guide.");
    fireEvent.click(screen.getByTestId("compose-btn-send"));

    await flush();
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          knowledgeBaseAttachments: [{ documentId: "doc-guide", name: "Calibration guide.pdf" }],
        }),
      }),
      expect.any(Object),
    );
  });
});