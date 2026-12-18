/**
 * App — status / priority / resolution cache invalidation tests
 *
 * Verifies that handleStatusChange, handleSetPriority, and
 * handleConfirmResolution do NOT broaden cache invalidation scope to include
 * the large CRM datasets (accounts / contacts / assets).
 *
 * Pattern mirrors App.triage-invalidation.test.tsx.
 *
 * Assertion strategy
 * ──────────────────
 * handleStatusChange and handleSetPriority perform no cache invalidation at
 * all (they update local state and fire mutations). Tests assert
 * `invalidateQueries` was NEVER called — the strongest possible guarantee
 * that no CRM reload can occur, broad or targeted.
 *
 * handleConfirmResolution with saveToKB:true calls saveKbMutation.mutate,
 * which triggers a global onSuccess that invalidates the KB articles query.
 * The useSaveKbArticle mock captures those options and invokes the success
 * callback synchronously so the real invalidation path executes in tests.
 * Tests then assert KB articles IS invalidated and CRM keys are NOT.
 *
 * Callback-capture guards
 * ───────────────────────
 * Each test explicitly asserts that the callback captured from the child
 * component mock is defined. If navigation fails to mount CaseWorkspace the
 * test fails loudly rather than silently passing with no-op optional calls.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, screen } from "@testing-library/react";
import App from "./App";
import * as outlookWorkspace from "./lib/outlook-workspace";
import type { Case, ResolutionData } from "./lib/types";
import type { CrmSourceInfo } from "@workspace/api-client-react";
import { toast } from "sonner";
import type { ConfirmedResolutionData } from "./components/ResolutionPanel";

const resolutionMutation = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const liveCase = vi.hoisted(() => ({ data: undefined as { id: string; assignedTo: string; nextActionBy: string; status?: Case["status"] } | undefined }));

/* ─────────────────────────────────────────────────────────────
   Query-client spy
   ───────────────────────────────────────────────────────────── */

const mockQueryInvalidate = vi.fn();

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockQueryInvalidate }),
  useQuery: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
  QueryClient: vi.fn(),
}));

/* ─────────────────────────────────────────────────────────────
   API client mock — stable query key values
   useSaveKbArticle captures the global mutation onSuccess and invokes it
   synchronously from mutate() so the real KB-invalidation path executes.
   ───────────────────────────────────────────────────────────── */

const CASES_KEY        = ["cases"];
const CRM_ACCOUNTS_KEY = ["crm-accounts"];
const CRM_CONTACTS_KEY = ["crm-contacts"];
const CRM_ASSETS_KEY   = ["crm-assets"];
const KB_ARTICLES_KEY  = ["kb-articles"];

vi.mock("@workspace/api-client-react", () => {
  // Captured inside the factory closure so it survives across re-renders.
  // Updated each time the hook is called (i.e. on each App mount/render).
  let capturedSaveKbOnSuccess: (() => void) | undefined;

  type MutatePerCallOpts = {
    onSuccess?: () => void;
    onError?: (err: unknown) => void;
  };

  return {
    /**
     * Retains the global onSuccess from hook options and invokes it when
     * mutate() is called, simulating a synchronous success response.
     * This lets the real queryClient.invalidateQueries call inside onSuccess
     * execute so tests can assert on the real invalidation scope.
     */
    useSaveKbArticle: (opts?: { mutation?: { onSuccess?: () => void } }) => {
      capturedSaveKbOnSuccess = opts?.mutation?.onSuccess;
      return {
        mutate: (_data: unknown, perCallOpts?: MutatePerCallOpts) => {
          capturedSaveKbOnSuccess?.();
          perCallOpts?.onSuccess?.();
        },
        isPending: false,
      };
    },

    useRefreshCrmData:                  () => ({ mutate: vi.fn(), isPending: false }),
    useUpdateCase:                      () => ({ mutate: vi.fn(), isPending: false }),
    useRecordCaseResolution:            () => ({ mutateAsync: resolutionMutation, isPending: false }),
    useCreateCaseLog:                   () => ({ mutate: vi.fn(), isPending: false }),
    useListEmailMessages:               () => ({ data: [] }),
    useMarkEmailMessagesRead:           () => ({ mutate: vi.fn() }),
    useGetGraphStatus:                  () => ({ data: null }),
    useGetCaseLog:                      () => ({ data: [], isLoading: false }),
    useGetCase:                         () => ({ data: liveCase.data }),
    getGetCaseQueryKey:                 (id: string) => ["case", id],
    getListEmailMessagesQueryKey:       () => ["emails"],
    getGetGraphStatusQueryKey:          () => ["graph-status"],
    getListCrmAccountsQueryKey:         () => CRM_ACCOUNTS_KEY,
    getListCrmContactsQueryKey:         () => CRM_CONTACTS_KEY,
    getListCrmAssetsQueryKey:           () => CRM_ASSETS_KEY,
    getListCrmServiceLocationsQueryKey: () => ["crm-service-locations"],
    getGetCrmSourceQueryKey:            () => ["crm-source"],
    getListKbArticlesQueryKey:          () => KB_ARTICLES_KEY,
    useListQuickSteps: () => ({ data: [] }),
  getGetCaseLogQueryKey:              (_id: string) => ["case-log", _id],
    getListCasesQueryKey:               () => CASES_KEY,
  };
});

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

let capturedOnSelectCase:  ((caseId: string) => void) | undefined;
let capturedOnCaseCreated: ((caseId: string) => void) | undefined;

vi.mock("./components/HomeScreen", () => ({
  HomeScreen: (props: HomeScreenProps) => {
    capturedOnSelectCase  = props.onSelectCase;
    capturedOnCaseCreated = props.onCaseCreated;
    return <div data-testid="mock-home-screen" />;
  },
}));

/**
 * CaseWorkspace — captures the three handlers under test.
 * Rendered only in "cockpit" view after navigating via onSelectCase.
 */
type CaseWorkspaceProps = {
  status?: string;
  assignedTo?: string;
  fieldEdits?: { nextActionBy?: string; nextActionByIsManual?: boolean };
  onStatusChange?:      (status: string) => void;
  onPriorityChange?:    (priority: string) => void;
  onConfirmResolution?: (data: ResolutionData) => void;
};

let capturedOnStatusChange:      ((status: string) => void)       | undefined;
let capturedOnPriorityChange:    ((priority: string) => void)     | undefined;
let capturedOnConfirmResolution: ((data: ConfirmedResolutionData) => void | Promise<void>) | undefined;

vi.mock("./components/CaseWorkspace", () => ({
  CaseWorkspace: (props: CaseWorkspaceProps) => {
    capturedOnStatusChange      = props.onStatusChange;
    capturedOnPriorityChange    = props.onPriorityChange;
    capturedOnConfirmResolution = props.onConfirmResolution;
    return <div data-testid="mock-case-workspace" data-status={props.status}
      data-assigned-to={props.assignedTo} data-next-action={props.fieldEdits?.nextActionBy} />;
  },
}));

let capturedNavigation: {
  onGoHome: () => void;
  onToggleDashboard: () => void;
  onOpenAccountsReport: () => void;
};
let capturedCloseDirectory: () => void;
vi.mock("./components/NavBar", () => ({ NavBar: (props: typeof capturedNavigation) => {
  capturedNavigation = props;
  return null;
} }));
vi.mock("./pages/Dashboard", () => ({ Dashboard: () => <div data-testid="mock-metrics" /> }));
vi.mock("./components/AccountsReport", () => ({ AccountsReport: (props: { onClose: () => void }) => {
  capturedCloseDirectory = props.onClose;
  return <div data-testid="mock-directory" />;
} }));
vi.mock("./components/CaseQueue",           () => ({ CaseQueue:           () => null }));
vi.mock("./components/ContextPanel",        () => ({ ContextPanel:        () => null }));
vi.mock("./components/SupervisorDashboard", () => ({ SupervisorDashboard: () => null }));
vi.mock("./components/CrmBrowserPanel",     () => ({ CrmBrowserPanel:     () => null }));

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

const SAMPLE_RESOLUTION: ResolutionData = {
  type:        "confirmed",
  rootCause:   "Hardware",
  summary:     "Rolled back the driver.",
  steps:       [],
  saveToKB:    false,
  sendEmail:   false,
  confirmedAt: "2026-07-01T12:00:00Z",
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

/**
 * Navigate from the default "home" view to "cockpit" so CaseWorkspace mounts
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

/** Returns all queryKey values passed to invalidateQueries in the current test. */
function invalidatedKeys() {
  return mockQueryInvalidate.mock.calls.map(
    (call: [{ queryKey: unknown }]) => call[0]?.queryKey,
  );
}

describe("menu return navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(outlookWorkspace, "isOutlookWorkspace").mockReturnValue(true);
    localStorage.clear();
    liveCase.data = undefined;
    act(() => {
      history.replaceState({}, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    act(() => {
      history.replaceState({}, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
  });

  it("returns Metrics to the selected Outlook email's linked case", () => {
    renderApp();
    navigateToCockpit();
    vi.spyOn(outlookWorkspace, "getOutlookSelection").mockReturnValue("C-001");
    expect(screen.getByTestId("mock-case-workspace")).toBeInTheDocument();
    act(() => capturedNavigation.onToggleDashboard());
    expect(screen.getByTestId("mock-metrics")).toBeInTheDocument();
    act(() => capturedNavigation.onToggleDashboard());
    expect(screen.getByTestId("mock-case-workspace")).toBeInTheDocument();
    expect(screen.queryByTestId("mock-metrics")).not.toBeInTheDocument();
    expect(location.pathname).toBe("/");
  });

  it("returns menu Customer Lookup to the selected Outlook email's linked case", () => {
    renderApp();
    navigateToCockpit();
    vi.spyOn(outlookWorkspace, "getOutlookSelection").mockReturnValue("C-001");
    act(() => capturedNavigation.onOpenAccountsReport());
    expect(screen.getByTestId("mock-directory")).toBeInTheDocument();
    act(() => capturedCloseDirectory());
    expect(screen.queryByTestId("mock-directory")).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-case-workspace")).toBeInTheDocument();
    expect(location.pathname).toBe("/");
  });

  it("uses the current email link for Home rather than the dashboard", () => {
    renderApp();
    vi.spyOn(outlookWorkspace, "getOutlookSelection").mockReturnValue("C-001");
    act(() => capturedNavigation.onGoHome());
    expect(screen.getByTestId("mock-case-workspace")).toBeInTheDocument();
    expect(screen.getByTestId("button-open-larger-view")).toBeInTheDocument();
  });

  it("does not reopen a previous case after the selected email becomes unlinked", () => {
    renderApp();
    navigateToCockpit();
    const selection = vi.spyOn(outlookWorkspace, "getOutlookSelection").mockReturnValue("C-001");
    act(() => capturedNavigation.onOpenAccountsReport());
    selection.mockReturnValue(null);
    act(() => capturedCloseDirectory());
    expect(screen.queryByTestId("mock-case-workspace")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mock-directory")).not.toBeInTheDocument();
  });

  it("keeps desktop Home behavior independent of Outlook's case selection", () => {
    vi.mocked(outlookWorkspace.isOutlookWorkspace).mockReturnValue(false);
    vi.spyOn(outlookWorkspace, "getOutlookSelection").mockReturnValue("C-001");
    renderApp();
    navigateToCockpit();
    act(() => capturedNavigation.onGoHome());
    expect(screen.queryByTestId("mock-case-workspace")).not.toBeInTheDocument();
  });
});

/* ─────────────────────────────────────────────────────────────
   Tests — handleStatusChange
   ───────────────────────────────────────────────────────────── */

describe("handleStatusChange — cache invalidation scope", () => {
  beforeEach(() => {
    liveCase.data = undefined;
    sessionStorage.clear();
    localStorage.clear();
    mockQueryInvalidate.mockClear();
    capturedOnSelectCase   = undefined;
    capturedOnStatusChange = undefined;
  });

  afterEach(() => {
    liveCase.data = undefined;
    sessionStorage.clear();
    localStorage.clear();
  });

  it("shows a server-discovered Outlook handoff and deadline, then the customer's reply handoff", () => {
    const { rerender } = renderApp();
    navigateToCockpit();
    liveCase.data = { id: "C-001", assignedTo: "Customer", nextActionBy: "2026-10-15T12:00:00Z" };
    const app = () => <App cases={[SAMPLE_CASE]}
      crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
      crmSource={SAMPLE_CRM_SOURCE} agentId="u1" agentName="Test Agent" onLogout={() => {}} />;
    rerender(app());
    expect(screen.getByTestId("mock-case-workspace")).toHaveAttribute("data-assigned-to", "Customer");
    expect(screen.getByTestId("mock-case-workspace").getAttribute("data-next-action")).toMatch(/^2026-10-15T\d\d:\d\d$/);
    liveCase.data = { ...liveCase.data, assignedTo: "agent@tiniusolsen.com" };
    rerender(app());
    expect(screen.getByTestId("mock-case-workspace")).toHaveAttribute("data-assigned-to", "agent@tiniusolsen.com");
  });

  it("updates the visible stage when Outlook tracking advances the server case", () => {
    const { rerender } = renderApp();
    navigateToCockpit();
    liveCase.data = { id: "C-001", assignedTo: "Customer", nextActionBy: "", status: "Solution Identified" };
    const app = () => <App cases={[SAMPLE_CASE]}
      crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
      crmSource={SAMPLE_CRM_SOURCE} agentId="u1" agentName="Test Agent" onLogout={() => {}} />;
    rerender(app());
    expect(screen.getByTestId("mock-case-workspace")).toHaveAttribute("data-status", "Solution Identified");
    liveCase.data = { ...liveCase.data, status: "In Progress" };
    rerender(app());
    expect(screen.getByTestId("mock-case-workspace")).toHaveAttribute("data-status", "In Progress");
    expect(mockQueryInvalidate.mock.calls.flat()).not.toContainEqual(CRM_ACCOUNTS_KEY);
  });

  /**
   * handleStatusChange calls setStatus (→ updateCaseMutation.mutate) and
   * applyStageNextAction. Neither path calls queryClient.invalidateQueries.
   * Asserting zero calls is the strongest guard — it catches both direct CRM
   * invalidations and any future broad/undefined-key invalidations.
   */
  it("fires no cache invalidations at all when status changes to Closed", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnStatusChange, "CaseWorkspace must receive onStatusChange").toBeDefined();
    act(() => { capturedOnStatusChange!("Closed"); });

    expect(mockQueryInvalidate).not.toHaveBeenCalled();
  });

  it("fires no cache invalidations at all when status changes to In Progress", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnStatusChange, "CaseWorkspace must receive onStatusChange").toBeDefined();
    act(() => { capturedOnStatusChange!("In Progress"); });

    expect(mockQueryInvalidate).not.toHaveBeenCalled();
  });

  it("fires no cache invalidations for any status value", () => {
    const statuses = [
      "New/Unassigned",
      "In Progress",
      "Solution Identified",
      "Pending Resolution",
      "Closed",
    ] as const;

    for (const status of statuses) {
      mockQueryInvalidate.mockClear();
      renderApp();
      navigateToCockpit();

      expect(
        capturedOnStatusChange,
        `CaseWorkspace must receive onStatusChange for ${status}`,
      ).toBeDefined();
      act(() => { capturedOnStatusChange!(status); });

      expect(mockQueryInvalidate).not.toHaveBeenCalled();
    }
  });
});

/* ─────────────────────────────────────────────────────────────
   Tests — handleSetPriority
   ───────────────────────────────────────────────────────────── */

describe("handleSetPriority — cache invalidation scope", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    mockQueryInvalidate.mockClear();
    capturedOnSelectCase     = undefined;
    capturedOnPriorityChange = undefined;
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  /**
   * handleSetPriority only updates local React state (setPriorities).
   * Zero calls is the correct invariant.
   */
  it("fires no cache invalidations at all when priority changes to CRITICAL", () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnPriorityChange, "CaseWorkspace must receive onPriorityChange").toBeDefined();
    act(() => { capturedOnPriorityChange!("CRITICAL"); });

    expect(mockQueryInvalidate).not.toHaveBeenCalled();
  });

  it("fires no cache invalidations for any priority value", () => {
    const priorities = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;

    for (const priority of priorities) {
      mockQueryInvalidate.mockClear();
      renderApp();
      navigateToCockpit();

      expect(
        capturedOnPriorityChange,
        `CaseWorkspace must receive onPriorityChange for ${priority}`,
      ).toBeDefined();
      act(() => { capturedOnPriorityChange!(priority); });

      expect(mockQueryInvalidate).not.toHaveBeenCalled();
    }
  });
});

/* ─────────────────────────────────────────────────────────────
   Tests — handleConfirmResolution
   ───────────────────────────────────────────────────────────── */

describe("handleConfirmResolution — cache invalidation scope", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    mockQueryInvalidate.mockClear();
    resolutionMutation.mockReset().mockResolvedValue({});
    capturedOnSelectCase        = undefined;
    capturedOnConfirmResolution = undefined;
  });

  it.each(["confirmed", "no_response"] as const)("shows the correct stage after %s resolution", async type => {
    renderApp();
    navigateToCockpit();
    await act(async () => {
      await capturedOnConfirmResolution!({ ...SAMPLE_RESOLUTION, type, sendEmail: false });
    });
    navigateToCockpit();
    expect(screen.getByTestId("mock-case-workspace").getAttribute("data-status"))
      .toBe(type === "confirmed" ? "Closed" : "Pending Resolution");
  });

  it.each(["sent", "already_sent"])("passes the acknowledged token and refreshes emails on %s", async delivery => {
    resolutionMutation.mockResolvedValue({ delivery });
    renderApp();
    navigateToCockpit();
    await act(async () => {
      await capturedOnConfirmResolution!({
        ...SAMPLE_RESOLUTION, sendEmail: true,
        resolutionEmailAcknowledgment: { previewToken: "server-token", acknowledged: true },
      });
    });
    expect(resolutionMutation).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        resolutionEmailAcknowledgment: { previewToken: "server-token", acknowledged: true },
        confirmedResolution: expect.not.objectContaining({ resolutionEmailAcknowledgment: expect.anything() }),
      }),
    }));
    expect(invalidatedKeys()).toContainEqual(["emails"]);
    expect(toast.success).toHaveBeenCalled();
  });

  it.each(["failed", "unknown"])("keeps a %s delivery distinct from a failed resolution save and never retries", async delivery => {
    resolutionMutation.mockResolvedValue({ delivery });
    renderApp();
    navigateToCockpit();
    await act(async () => {
      await capturedOnConfirmResolution!({
        ...SAMPLE_RESOLUTION, sendEmail: true,
        resolutionEmailAcknowledgment: { previewToken: "server-token", acknowledged: true },
      });
    });
    expect(resolutionMutation).toHaveBeenCalledTimes(1);
    expect(toast.warning).toHaveBeenCalledWith(
      delivery === "failed" ? "Resolution saved, but the customer email was not sent" : "Resolution saved, but email delivery is not confirmed",
      expect.objectContaining({ description: expect.stringContaining(delivery === "failed" ? "explicitly retry" : "Do not retry automatically") }),
    );
    expect(invalidatedKeys()).not.toContainEqual(["emails"]);
    expect(invalidatedKeys()).toContainEqual(CASES_KEY);
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  /**
   * saveToKB:false — no KB mutation fires, zero invalidations expected.
   */
  it("refreshes cases but not KB or CRM when resolution is confirmed without KB save", async () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnConfirmResolution, "CaseWorkspace must receive onConfirmResolution").toBeDefined();
    await act(async () => { await capturedOnConfirmResolution!({ ...SAMPLE_RESOLUTION, saveToKB: false }); });

    expect(invalidatedKeys()).toContainEqual(CASES_KEY);
    expect(invalidatedKeys()).not.toContainEqual(KB_ARTICLES_KEY);
    expect(invalidatedKeys()).not.toContainEqual(CRM_ACCOUNTS_KEY);
  });

  /**
   * saveToKB:true — saveKbMutation fires and its global onSuccess runs (the
   * mock invokes it synchronously). The only expected invalidation is KB
   * articles. CRM keys must not appear.
   *
   * The mock's synchronous success invocation ensures the test exercises the
   * real invalidation path rather than asserting on an empty call list.
   */
  it("invalidates KB articles (not CRM) when resolution is confirmed with KB save", async () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnConfirmResolution, "CaseWorkspace must receive onConfirmResolution").toBeDefined();
    await act(async () => { await capturedOnConfirmResolution!({ ...SAMPLE_RESOLUTION, saveToKB: true }); });

    const keys = invalidatedKeys();

    // The KB articles query must be refreshed after a successful KB save
    expect(keys).toContainEqual(KB_ARTICLES_KEY);

    // CRM datasets must not be touched — they are unaffected by a resolution
    expect(keys).not.toContainEqual(CRM_ACCOUNTS_KEY);
    expect(keys).not.toContainEqual(CRM_CONTACTS_KEY);
    expect(keys).not.toContainEqual(CRM_ASSETS_KEY);
  });

  it("does not invalidate CRM accounts when resolution is confirmed with KB save", async () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnConfirmResolution, "CaseWorkspace must receive onConfirmResolution").toBeDefined();
    await act(async () => { await capturedOnConfirmResolution!({ ...SAMPLE_RESOLUTION, saveToKB: true }); });

    expect(invalidatedKeys()).not.toContainEqual(CRM_ACCOUNTS_KEY);
  });

  it("does not invalidate CRM contacts when resolution is confirmed with KB save", async () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnConfirmResolution, "CaseWorkspace must receive onConfirmResolution").toBeDefined();
    await act(async () => { await capturedOnConfirmResolution!({ ...SAMPLE_RESOLUTION, saveToKB: true }); });

    expect(invalidatedKeys()).not.toContainEqual(CRM_CONTACTS_KEY);
  });

  it("does not invalidate CRM assets when resolution is confirmed with KB save", async () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnConfirmResolution, "CaseWorkspace must receive onConfirmResolution").toBeDefined();
    await act(async () => { await capturedOnConfirmResolution!({ ...SAMPLE_RESOLUTION, saveToKB: true }); });

    expect(invalidatedKeys()).not.toContainEqual(CRM_ASSETS_KEY);
  });

  /**
   * Every synchronous invalidation call must carry an explicit, non-empty
   * queryKey — no broad invalidateQueries({}) call that would flush all caches.
   */
  it("every invalidation call carries an explicit non-empty queryKey", async () => {
    renderApp();
    navigateToCockpit();

    expect(capturedOnConfirmResolution, "CaseWorkspace must receive onConfirmResolution").toBeDefined();
    await act(async () => { await capturedOnConfirmResolution!({ ...SAMPLE_RESOLUTION, saveToKB: true }); });

    for (const key of invalidatedKeys()) {
      expect(key, "invalidateQueries must always receive an explicit queryKey").toBeDefined();
      expect(Array.isArray(key) && (key as unknown[]).length > 0, "queryKey must be a non-empty array").toBe(true);
    }
  });
});
