/**
 * App — loop-in-department and post-send cache invalidation tests
 *
 * Verifies that handleLoopInDept and handleEmailAfterSend do NOT trigger any
 * cache invalidation — specifically they must never call invalidateQueries with
 * getListCrmAccountsQueryKey, getListCrmContactsQueryKey, or
 * getListCrmAssetsQueryKey (which would cause a costly reload of 11K accounts,
 * 36K contacts, and 44K assets).
 *
 * Both handlers only update local state and call updateCaseMutation.mutate.
 * Zero invalidateQueries calls is the correct invariant for both paths.
 *
 * Callback-capture guards
 * ───────────────────────
 * Each test asserts that the callback captured from the ContextPanel mock is
 * defined. If navigation fails to mount ContextPanel the test fails loudly
 * rather than silently passing with no-op optional calls.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// Retained communication workflows must remain safe if the release is rolled back.
vi.mock("@workspace/case-companion-ui", async importOriginal => ({ ...await importOriginal<object>(), LEGACY_COMMUNICATION_UI: true }));
import { render, act, screen, fireEvent } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";
import { registerComposeGuard } from "./lib/compose-guard";
import App from "./App";
import type { Case } from "./lib/types";
import type { EmailComposeAction, EmailComposeDraft, EmailMessage } from "./lib/types";
import type { LogEntry, InternalDependency, Status } from "./lib/types";
import type { CrmSourceInfo } from "@workspace/api-client-react";

/* ─────────────────────────────────────────────────────────────
   Query-client spy
   ───────────────────────────────────────────────────────────── */

const mockQueryInvalidate = vi.fn();
const mockUpdateCaseMutate = vi.fn();

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockQueryInvalidate }),
  useQuery: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
  QueryClient: vi.fn(),
}));

/* ─────────────────────────────────────────────────────────────
   API client mock — stable query key values
   ───────────────────────────────────────────────────────────── */

const CASES_KEY        = ["cases"];
const CRM_ACCOUNTS_KEY = ["crm-accounts"];
const CRM_CONTACTS_KEY = ["crm-contacts"];
const CRM_ASSETS_KEY   = ["crm-assets"];

vi.mock("@workspace/api-client-react", () => ({
  useGetCase: () => ({ data: undefined }),
  getGetCaseQueryKey: (id: string) => ["case", id],
  useSaveKbArticle:                   () => ({ mutate: vi.fn(), isPending: false }),
  useRefreshCrmData:                  () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateCase:                      () => ({ mutate: mockUpdateCaseMutate, mutateAsync: vi.fn(), isPending: false }),
  useRecordCaseResolution:            () => ({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false }),
  useCreateCaseLog:                   () => ({ mutate: vi.fn(), isPending: false }),
  useListEmailMessages:               () => ({ data: [] }),
  useMarkEmailMessagesRead:           () => ({ mutate: vi.fn() }),
  useGetGraphStatus:                  () => ({ data: null }),
  useGetCaseLog:                      () => ({ data: [], isLoading: false }),
  getListEmailMessagesQueryKey:       () => ["emails"],
  getGetGraphStatusQueryKey:          () => ["graph-status"],
  getListCrmAccountsQueryKey:         () => CRM_ACCOUNTS_KEY,
  getListCrmContactsQueryKey:         () => CRM_CONTACTS_KEY,
  getListCrmAssetsQueryKey:           () => CRM_ASSETS_KEY,
  getListCrmServiceLocationsQueryKey: () => ["crm-service-locations"],
  getGetCrmSourceQueryKey:            () => ["crm-source"],
  getListKbArticlesQueryKey:          () => ["kb-articles"],
  useListQuickSteps: () => ({ data: [] }),
  getGetCaseLogQueryKey:              (_id: string) => ["case-log", _id],
  getListCasesQueryKey:               () => CASES_KEY,
}));

/* ─────────────────────────────────────────────────────────────
   Misc mocks
   ───────────────────────────────────────────────────────────── */

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
  Toaster: () => null,
}));

vi.mock("framer-motion", () => ({
  motion: {
    div: ({
      children,
      ...rest
    }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
      <div {...rest}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

/* ─────────────────────────────────────────────────────────────
   Capture callbacks from child components
   ───────────────────────────────────────────────────────────── */

/** HomeScreen — captures onSelectCase to drive navigation to cockpit view. */
type HomeScreenProps = {
  onSelectCase?: (caseId: string) => void;
  onCaseCreated?: (caseId: string) => void;
};

let capturedOnSelectCase: ((caseId: string) => void) | undefined;
let capturedOnReplyEmail: (() => void) | undefined;
let capturedWorkspaceProps: {
  onEmailComposeAction: (action: EmailComposeAction, message: EmailMessage, thread: EmailMessage[]) => void;
  caseData: Case | null;
  fieldEdits: Record<string, unknown>;
  onCrmChange: (refs: { accountId: string; contactId: string | null; assetId: string | null }) => void;
  onFieldChange: (edits: Record<string, unknown>) => void;
} | undefined;
let capturedQueueCases: Case[] | undefined;

vi.mock("./components/HomeScreen", () => ({
  HomeScreen: (props: HomeScreenProps) => {
    capturedOnSelectCase = props.onSelectCase;
    return <div data-testid="mock-home-screen" />;
  },
}));

/**
 * ContextPanel — captures onLoopInDept and onEmailAfterSend, the two handlers
 * under test. Rendered only after navigating to "cockpit" view via onSelectCase.
 */
type ContextPanelProps = {
  emailDraft?: EmailComposeDraft | null;
  onLoopInDept?: (
    dept: string,
    note: string,
    logEntry: LogEntry,
    dep: InternalDependency,
  ) => void;
  onEmailAfterSend?: (recipient: { address: string; label: string; kind: "internal" | "external" }) => void;
  collapseSignal?: number;
  emailOpenTrigger?: number;
};

let capturedOnLoopInDept:    ContextPanelProps["onLoopInDept"]    | undefined;
let capturedOnEmailAfterSend: ContextPanelProps["onEmailAfterSend"] | undefined;
let capturedCollapseSignal: ContextPanelProps["collapseSignal"];
let capturedEmailOpenTrigger: ContextPanelProps["emailOpenTrigger"];
let renderGuardedComposer = false;

// Model the production keyed editor while exercising App's real navigation
// callbacks and guard registry. Rich editor/dialog behavior has separate tests.
function GuardedTestEditor() {
  const [text, setText] = useState("");
  const [intent, setIntent] = useState<(() => void) | null>(null);
  const current = useRef(text);
  current.current = text;
  useEffect(() => registerComposeGuard({
    isDirty: () => current.current.length > 0,
    confirm: go => setIntent(() => go),
  }), []);
  return <>
    <textarea aria-label="Current reply" value={text} onChange={event => setText(event.target.value)} />
    {intent && <div role="dialog" aria-label="Unsaved reply">
      <button onClick={() => setIntent(null)}>Keep editing</button>
      <button onClick={() => { current.current = ""; intent(); }}>Discard edits</button>
    </div>}
  </>;
}

vi.mock("./components/ContextPanel", () => ({
  ContextPanel: (props: ContextPanelProps) => {
    capturedOnLoopInDept     = props.onLoopInDept;
    capturedOnEmailAfterSend = props.onEmailAfterSend;
    capturedCollapseSignal   = props.collapseSignal;
    capturedEmailOpenTrigger  = props.emailOpenTrigger;
    return renderGuardedComposer
      ? <GuardedTestEditor key={props.emailDraft?.requestId ?? "new"} />
      : <div data-testid="mock-context-panel" />;
  },
}));

vi.mock("./components/CaseWorkspace", () => ({
  CaseWorkspace: (props: typeof capturedWorkspaceProps) => {
    capturedWorkspaceProps = props;
    if (renderGuardedComposer) return <>
      {["first", "second"].map(id => <button key={id} onClick={() => {
        const message = { id, subject: id } as EmailMessage;
        props!.onEmailComposeAction("reply", message, [message]);
      }}>Reply to {id} email</button>)}
    </>;
    return null;
  },
}));
vi.mock("./components/NavBar",             () => ({
  NavBar: ({ onReplyEmail }: { onReplyEmail?: () => void }) => {
    capturedOnReplyEmail = onReplyEmail;
    return null;
  },
}));
vi.mock("./components/CaseQueue",          () => ({ CaseQueue:           () => null }));
vi.mock("./components/MyCasesList", () => ({
  MyCasesList: ({ cases }: { cases: Case[] }) => {
    capturedQueueCases = cases;
    return null;
  },
}));
vi.mock("./components/SupervisorDashboard",() => ({ SupervisorDashboard: () => null }));
vi.mock("./components/CrmBrowserPanel",    () => ({ CrmBrowserPanel:     () => null }));

/* ─────────────────────────────────────────────────────────────
   Fixtures
   ───────────────────────────────────────────────────────────── */

const SAMPLE_CASE: Case = {
  id:                  "C-001",
  title:               "Printer offline after update",
  status:              "In Progress",
  priority:            "HIGH",
  customer:            "Acme Corp",
  contact:             "Jane Doe",
  phone:               "+1 (555) 000-0001",
  asset:               "HP LaserJet Pro",
  serialNumber:        "SN-12345",
  accountId:           "acc-1",
  contactId:           "con-1",
  assetId:             "ast-1",
  assignedTo:          "J. Martinez",
  owner:               "J. Martinez",
  nextActionBy:        "Agent",
  createdAt:           "2026-07-01",
  modifiedAt:          "2026-07-01",
  slaSecondsRemaining: 3600,
  category:            "Hardware",
  description:         "Printer stopped working.",
  aiSummary:           "",
  log:                 [],
};

const SAMPLE_CRM_SOURCE: CrmSourceInfo = {
  source:        "live",
  importedAt:    null,
  accountCount:  1,
  contactCount:  1,
  assetCount:    1,
  liveProvider:  "d365db",
  liveFetchedAt: "2026-07-01T00:00:00Z",
  liveError:     null,
};

const SAMPLE_LOG_ENTRY: LogEntry = {
  id:          "log-loop-1",
  type:        "status_change",
  actor:       "Test Agent",
  timestamp:   "Today 10:00",
  description: "Looped in IT Department.",
};

const SAMPLE_INTERNAL_DEP: InternalDependency = {
  dept:     "IT Department",
  loggedAt: "2026-07-01T10:00:00Z",
};

/* ─────────────────────────────────────────────────────────────
   Test helpers
   ───────────────────────────────────────────────────────────── */

function renderApp() {
  return render(
    <App
      cases={[SAMPLE_CASE]}
      crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
      crmSource={SAMPLE_CRM_SOURCE}
      agentId="u1"
      agentName="Test Agent"
      onLogout={() => {}}
    />,
  );
}

const SYNC_CRM = {
  accounts: [
    { id: "acc-1", name: "Acme Corp" },
    { id: "acc-2", name: "Beta Industries" },
  ],
  contacts: [
    { id: "con-1", accountId: "acc-1", name: "Jane Doe", phone: "+1 555 000 0001" },
    { id: "con-2", accountId: "acc-2", name: "Sam Lee", phone: "+1 555 000 0002" },
  ],
  assets: [
    { id: "ast-1", accountId: "acc-1", name: "HP LaserJet Pro", serialNumber: "SN-12345" },
    { id: "ast-2", accountId: "acc-2", name: "Edge Gateway", serialNumber: "SN-67890" },
  ],
  serviceLocations: [],
};

function renderSyncApp() {
  return render(
    <App
      cases={[SAMPLE_CASE]}
      crm={SYNC_CRM}
      crmSource={SAMPLE_CRM_SOURCE}
      agentId="u1"
      agentName="Test Agent"
      onLogout={() => {}}
    />,
  );
}

/**
 * Navigate from the default "home" view to "cockpit" so ContextPanel mounts
 * and its handler callbacks are captured.
 *
 * Asserts that HomeScreen's onSelectCase was wired up — if navigation is
 * broken this fails loudly rather than silently.
 *
 * Clears the mock after navigation so assertions cover only the action under
 * test.
 */
function navigateToCockpit() {
  expect(
    capturedOnSelectCase,
    "HomeScreen must receive onSelectCase — navigation to cockpit is broken",
  ).toBeDefined();
  act(() => { capturedOnSelectCase!("C-001"); });
  mockQueryInvalidate.mockClear();
}

/* ─────────────────────────────────────────────────────────────
   Tests — handleLoopInDept
   ───────────────────────────────────────────────────────────── */

describe("handleLoopInDept — cache invalidation scope", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    mockQueryInvalidate.mockClear();
    mockUpdateCaseMutate.mockReset();
    capturedOnSelectCase  = undefined;
    capturedOnLoopInDept  = undefined;
    capturedCollapseSignal = undefined;
    capturedEmailOpenTrigger = undefined;
    capturedOnReplyEmail = undefined;
    capturedWorkspaceProps = undefined;
    capturedQueueCases = undefined;
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  /**
   * handleLoopInDept updates local state and fires updateCaseMutation.mutate.
   * It performs no cache invalidation. Zero calls is the correct invariant —
   * it catches both direct CRM invalidations and any future broad invalidations.
   */
  it("fires no cache invalidations at all when a department is looped in", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnLoopInDept, "ContextPanel must receive onLoopInDept").toBeDefined();
    act(() => {
      capturedOnLoopInDept!(
        "IT Department",
        "Please investigate the network issue.",
        SAMPLE_LOG_ENTRY,
        SAMPLE_INTERNAL_DEP,
      );
    });

    expect(mockQueryInvalidate).not.toHaveBeenCalled();
  });

  it("signals both side panes to collapse when Home opens a case", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedCollapseSignal).toBe(1);
  });

  it("clears a stale Email open command when Home opens a case", () => {
    renderApp();
    expect(capturedOnReplyEmail, "NavBar must receive onReplyEmail").toBeDefined();

    act(() => { capturedOnReplyEmail!(); });
    navigateToCockpit();

    expect(capturedEmailOpenTrigger).toBe(0);
  });

  it("does not invalidate CRM accounts when looping in a department", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnLoopInDept, "ContextPanel must receive onLoopInDept").toBeDefined();
    act(() => {
      capturedOnLoopInDept!(
        "Facilities",
        "Check the hardware.",
        SAMPLE_LOG_ENTRY,
        SAMPLE_INTERNAL_DEP,
      );
    });

    const keys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown }]) => call[0]?.queryKey,
    );
    expect(keys).not.toContainEqual(CRM_ACCOUNTS_KEY);
  });

  it("does not invalidate CRM contacts when looping in a department", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnLoopInDept, "ContextPanel must receive onLoopInDept").toBeDefined();
    act(() => {
      capturedOnLoopInDept!(
        "HR",
        "Needs HR involvement.",
        SAMPLE_LOG_ENTRY,
        SAMPLE_INTERNAL_DEP,
      );
    });

    const keys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown }]) => call[0]?.queryKey,
    );
    expect(keys).not.toContainEqual(CRM_CONTACTS_KEY);
  });

  it("does not invalidate CRM assets when looping in a department", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnLoopInDept, "ContextPanel must receive onLoopInDept").toBeDefined();
    act(() => {
      capturedOnLoopInDept!(
        "Engineering",
        "Asset inspection needed.",
        SAMPLE_LOG_ENTRY,
        SAMPLE_INTERNAL_DEP,
      );
    });

    const keys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown }]) => call[0]?.queryKey,
    );
    expect(keys).not.toContainEqual(CRM_ASSETS_KEY);
  });

  it("fires no cache invalidations for multiple loop-in calls in sequence", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnLoopInDept, "ContextPanel must receive onLoopInDept").toBeDefined();

    const depts = ["IT Department", "Facilities", "Legal", "HR"];
    for (const dept of depts) {
      act(() => {
        capturedOnLoopInDept!(
          dept,
          `Note for ${dept}`,
          { ...SAMPLE_LOG_ENTRY, id: `log-${dept}` },
          { dept, loggedAt: "2026-07-01T10:00:00Z" },
        );
      });
    }

    expect(mockQueryInvalidate).not.toHaveBeenCalled();
  });
});

describe("case composer target-change protection", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    renderGuardedComposer = true;
    let clock = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => ++clock);
  });
  afterEach(() => {
    renderGuardedComposer = false;
    vi.restoreAllMocks();
  });
  it("keeps the original reply text when another message's Reply is declined", async () => {
    const app = renderApp();
    navigateToCockpit();
    fireEvent.click(screen.getByRole("button", { name: "Reply to first email" }));
    fireEvent.change(screen.getByLabelText("Current reply"), { target: { value: "Unsaved reply to first message" } });
    fireEvent.click(screen.getByRole("button", { name: "Reply to second email" }));
    expect(screen.getByRole("dialog", { name: "Unsaved reply" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Current reply")).toHaveValue("Unsaved reply to first message");
    fireEvent.click(screen.getByRole("button", { name: "Reply to second email" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard edits" }));
    expect(screen.getByLabelText("Current reply")).toHaveValue("");
    app.unmount();
  });
  it("guards starting a new composition while an existing reply is dirty", async () => {
    const app = renderApp();
    navigateToCockpit();
    fireEvent.click(screen.getByRole("button", { name: "Reply to first email" }));
    fireEvent.change(screen.getByLabelText("Current reply"), { target: { value: "Keep my original reply" } });
    act(() => capturedOnReplyEmail!());
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Current reply")).toHaveValue("Keep my original reply");
    app.unmount();
  });
});

describe("case field synchronization", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    mockQueryInvalidate.mockClear();
    mockUpdateCaseMutate.mockReset();
    capturedOnSelectCase = undefined;
    capturedWorkspaceProps = undefined;
    capturedQueueCases = undefined;
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("persists CRM references and immediately updates workspace and queue surfaces", () => {
    renderSyncApp();
    navigateToCockpit();
    expect(capturedWorkspaceProps).toBeDefined();

    const refs = { accountId: "acc-2", contactId: "con-2", assetId: "ast-2" };
    act(() => capturedWorkspaceProps!.onCrmChange(refs));

    expect(mockUpdateCaseMutate).toHaveBeenCalledWith(
      { caseId: "C-001", data: refs },
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
    expect(capturedWorkspaceProps!.caseData).toMatchObject({
      accountId: "acc-2",
      contactId: "con-2",
      assetId: "ast-2",
      customer: "Beta Industries",
      contact: "Sam Lee",
      asset: "Edge Gateway",
    });
    expect(capturedQueueCases?.[0]).toMatchObject({
      accountId: "acc-2",
      contactId: "con-2",
      assetId: "ast-2",
      customer: "Beta Industries",
    });

    const options = mockUpdateCaseMutate.mock.calls.at(-1)?.[1];
    act(() => options.onSuccess());
    expect(mockQueryInvalidate).toHaveBeenCalledWith({ queryKey: CASES_KEY });
  });

  it("rolls CRM references back on save failure", () => {
    renderSyncApp();
    navigateToCockpit();
    const refs = { accountId: "acc-2", contactId: "con-2", assetId: "ast-2" };

    act(() => capturedWorkspaceProps!.onCrmChange(refs));
    const options = mockUpdateCaseMutate.mock.calls.at(-1)?.[1];
    act(() => options.onError());

    expect(capturedWorkspaceProps!.caseData).toMatchObject({
      accountId: "acc-1",
      contactId: "con-1",
      assetId: "ast-1",
      customer: "Acme Corp",
    });
  });

  it("persists category, updates the header overlay, and rolls it back on failure", () => {
    renderSyncApp();
    navigateToCockpit();

    act(() => capturedWorkspaceProps!.onFieldChange({ category: "Software" }));
    expect(mockUpdateCaseMutate).toHaveBeenCalledWith(
      { caseId: "C-001", data: { category: "Software" } },
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
    expect(capturedWorkspaceProps!.fieldEdits).toMatchObject({ category: "Software" });

    const options = mockUpdateCaseMutate.mock.calls.at(-1)?.[1];
    act(() => options.onError());
    expect(capturedWorkspaceProps!.fieldEdits).not.toHaveProperty("category");
  });
});

/* ─────────────────────────────────────────────────────────────
   Tests — handleEmailAfterSend
   ───────────────────────────────────────────────────────────── */

describe("handleEmailAfterSend — cache invalidation scope", () => {
  afterEach(() => vi.useRealTimers());

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    mockQueryInvalidate.mockClear();
    mockUpdateCaseMutate.mockReset();
    capturedOnSelectCase     = undefined;
    capturedOnEmailAfterSend = undefined;
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  /**
   * handleEmailAfterSend updates local state and persists assignedTo without
   * changing the case status. It performs no cache invalidation.
   * Zero calls is the correct invariant.
   */
  it("fires no cache invalidations at all when an email is sent to an internal recipient", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnEmailAfterSend, "ContextPanel must receive onEmailAfterSend").toBeDefined();
    act(() => {
      capturedOnEmailAfterSend!({ address: "blee@example.com", label: "B. Lee", kind: "internal" });
    });

    expect(mockUpdateCaseMutate).toHaveBeenCalledTimes(1);
    expect(mockUpdateCaseMutate).toHaveBeenCalledWith({
      caseId: "C-001",
      data: { assignedTo: "blee@example.com" },
    });
    expect(mockQueryInvalidate).not.toHaveBeenCalled();
  });

  it("fires no cache invalidations at all when an email is sent to an external recipient", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // A Friday send is due on Sunday, not two business days later.
    vi.setSystemTime(new Date("2026-10-09T15:30:00"));
    renderApp();
    navigateToCockpit();

    expect(capturedOnEmailAfterSend, "ContextPanel must receive onEmailAfterSend").toBeDefined();
    act(() => {
      capturedOnEmailAfterSend!({ address: "jane@example.com", label: "Jane Doe", kind: "external" });
    });

    expect(mockUpdateCaseMutate).toHaveBeenCalledTimes(1);
    expect(mockUpdateCaseMutate).toHaveBeenCalledWith({
      caseId: "C-001",
      data: { assignedTo: "Customer", nextActionBy: "2026-10-11T15:30" },
    });
    expect(capturedWorkspaceProps!.fieldEdits).toMatchObject({
      nextActionBy: "2026-10-11T15:30",
      nextActionByIsManual: false,
    });
    expect(mockQueryInvalidate).not.toHaveBeenCalled();
  });

  it("replaces a manual deadline after a customer handoff and restarts the 48-hour window on another send", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-09T15:30:00"));
    renderApp();
    navigateToCockpit();
    act(() => {
      capturedWorkspaceProps!.onFieldChange({ nextActionBy: "2026-12-01T09:00" });
    });
    expect(capturedWorkspaceProps!.fieldEdits.nextActionByIsManual).toBe(true);
    mockUpdateCaseMutate.mockClear();

    act(() => capturedOnEmailAfterSend!({ address: "jane@example.com", label: "Jane Doe", kind: "external" }));
    expect(mockUpdateCaseMutate).toHaveBeenLastCalledWith({
      caseId: "C-001",
      data: { assignedTo: "Customer", nextActionBy: "2026-10-11T15:30" },
    });
    expect(capturedWorkspaceProps!.fieldEdits).toMatchObject({
      nextActionBy: "2026-10-11T15:30", nextActionByIsManual: false,
    });
    vi.setSystemTime(new Date("2026-10-10T16:45:00"));
    act(() => capturedOnEmailAfterSend!({ address: "jane@example.com", label: "Jane Doe", kind: "external" }));
    expect(mockUpdateCaseMutate).toHaveBeenLastCalledWith({
      caseId: "C-001",
      data: { assignedTo: "Customer", nextActionBy: "2026-10-12T16:45" },
    });
    expect(capturedWorkspaceProps!.fieldEdits.nextActionBy).toBe("2026-10-12T16:45");
  });

  it("leaves an existing manual deadline intact when handing off to an internal recipient", () => {
    renderApp();
    navigateToCockpit();
    act(() => capturedWorkspaceProps!.onFieldChange({ nextActionBy: "2026-12-01T09:00" }));
    mockUpdateCaseMutate.mockClear();
    act(() => capturedOnEmailAfterSend!({ address: "BBushey@tiniusolsen.com", label: "Brian Bushey", kind: "internal" }));
    expect(mockUpdateCaseMutate).toHaveBeenLastCalledWith({
      caseId: "C-001", data: { assignedTo: "bbushey@tiniusolsen.com" },
    });
    expect(capturedWorkspaceProps!.fieldEdits).toMatchObject({
      nextActionBy: "2026-12-01T09:00", nextActionByIsManual: true,
    });
  });

  it("does not invalidate CRM accounts when an email is sent", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnEmailAfterSend, "ContextPanel must receive onEmailAfterSend").toBeDefined();
    act(() => {
      capturedOnEmailAfterSend!({ address: "jane@example.com", label: "Jane Doe", kind: "external" });
    });

    const keys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown }]) => call[0]?.queryKey,
    );
    expect(keys).not.toContainEqual(CRM_ACCOUNTS_KEY);
  });

  it("does not invalidate CRM contacts when an email is sent", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnEmailAfterSend, "ContextPanel must receive onEmailAfterSend").toBeDefined();
    act(() => {
      capturedOnEmailAfterSend!({ address: "blee@example.com", label: "B. Lee", kind: "internal" });
    });

    const keys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown }]) => call[0]?.queryKey,
    );
    expect(keys).not.toContainEqual(CRM_CONTACTS_KEY);
  });

  it("does not invalidate CRM assets when an email is sent", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnEmailAfterSend, "ContextPanel must receive onEmailAfterSend").toBeDefined();
    act(() => {
      capturedOnEmailAfterSend!({ address: "jane@example.com", label: "Jane Doe", kind: "external" });
    });

    const keys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown }]) => call[0]?.queryKey,
    );
    expect(keys).not.toContainEqual(CRM_ASSETS_KEY);
  });

  it("fires no cache invalidations for both internal and external recipients", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnEmailAfterSend, "ContextPanel must receive onEmailAfterSend").toBeDefined();

    act(() => { capturedOnEmailAfterSend!({ address: "blee@example.com", label: "B. Lee", kind: "internal" }); });
    act(() => { capturedOnEmailAfterSend!({ address: "jane@example.com", label: "Jane Doe", kind: "external" }); });
    act(() => { capturedOnEmailAfterSend!({ address: "csmith@example.com", label: "C. Smith", kind: "internal" }); });

    expect(mockQueryInvalidate).not.toHaveBeenCalled();
  });
});
