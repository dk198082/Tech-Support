/**
 * App — triage case creation cache invalidation tests
 *
 * Verifies that handleTriageCaseCreated scopes cache invalidation
 * correctly:
 *  - /api/cases (getListCasesQueryKey) IS invalidated
 *  - ["email-triage"] IS invalidated
 *  - /api/crm/accounts, /api/crm/contacts, /api/crm/assets are NOT invalidated
 *
 * Uses a queryClient spy rather than real network requests.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
vi.mock("@workspace/case-companion-ui", async importOriginal => ({ ...await importOriginal<object>(), LEGACY_COMMUNICATION_UI: true }));
import { render, act, fireEvent, screen } from "@testing-library/react";
import App from "./App";
import type { Case } from "./lib/types";
import type { CrmSourceInfo } from "@workspace/api-client-react";

/* ─────────────────────────────────────────────────────────────
   Query-client spy
   ───────────────────────────────────────────────────────────── */

const { mockQueryInvalidate, mockUseQuery } = vi.hoisted(() => ({
  mockQueryInvalidate: vi.fn(),
  mockUseQuery: vi.fn(() => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() })),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockQueryInvalidate }),
  useQuery: mockUseQuery,
  QueryClient: vi.fn(),
}));

/* ─────────────────────────────────────────────────────────────
   API client mock — stable query key values
   ───────────────────────────────────────────────────────────── */

const CASES_KEY           = ["cases"];
const EMAIL_TRIAGE_KEY    = ["email-triage"];
const CRM_ACCOUNTS_KEY    = ["crm-accounts"];
const CRM_CONTACTS_KEY    = ["crm-contacts"];
const CRM_ASSETS_KEY      = ["crm-assets"];

vi.mock("@workspace/api-client-react", () => ({
  useGetCase: () => ({ data: undefined }),
  getGetCaseQueryKey: (id: string) => ["case", id],
  useSaveKbArticle:                    () => ({ mutate: vi.fn(), isPending: false }),
  useRefreshCrmData:                   () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateCase:                       () => ({ mutate: vi.fn(), isPending: false }),
  useRecordCaseResolution:             () => ({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false }),
  useCreateCaseLog:                   () => ({ mutate: vi.fn(), isPending: false }),
  useListEmailMessages:                () => ({ data: [] }),
  useMarkEmailMessagesRead:            () => ({ mutate: vi.fn() }),
  useGetGraphStatus:                   () => ({ data: null }),
  useGetCaseLog:                       () => ({ data: [], isLoading: false }),
  getListEmailMessagesQueryKey:        () => ["emails"],
  getGetGraphStatusQueryKey:           () => ["graph-status"],
  getListCrmAccountsQueryKey:          () => CRM_ACCOUNTS_KEY,
  getListCrmContactsQueryKey:          () => CRM_CONTACTS_KEY,
  getListCrmAssetsQueryKey:            () => CRM_ASSETS_KEY,
  getListCrmServiceLocationsQueryKey:  () => ["crm-service-locations"],
  getGetCrmSourceQueryKey:             () => ["crm-source"],
  getListKbArticlesQueryKey:           () => ["kb-articles"],
  useListQuickSteps: () => ({ data: [] }),
  getGetCaseLogQueryKey:               (_id: string) => ["case-log", _id],
  getListCasesQueryKey:                () => CASES_KEY,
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
    div: ({ children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
      <div {...rest}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

/* ─────────────────────────────────────────────────────────────
   Capture callbacks from child components
   ───────────────────────────────────────────────────────────── */

/** Prop bag passed to HomeScreen — captures onCaseCreated. */
type HomeScreenProps = {
  onCaseCreated?: (caseId: string) => void;
  onSelectCase?: (caseId: string) => void;
};

let capturedOnCaseCreated: ((caseId: string) => void) | undefined;
let capturedOnSelectCase:  ((caseId: string) => void) | undefined;

vi.mock("./components/HomeScreen", () => ({
  HomeScreen: (props: HomeScreenProps) => {
    capturedOnCaseCreated = props.onCaseCreated;
    capturedOnSelectCase  = props.onSelectCase;
    return <div data-testid="mock-home-screen" />;
  },
}));

vi.mock("./components/NavBar",              () => ({
  NavBar: (props: {
    onToggleDashboard?: () => void;
    onSelectCase?: (caseId: string) => void;
    onOpenTriage?: () => void;
    onOpenPersonalInbox?: () => void;
  }) => (
    <div>
      <button data-testid="open-dashboard" onClick={props.onToggleDashboard}>Open dashboard</button>
      <button data-testid="open-notification-case" onClick={() => props.onSelectCase?.("C-001")}>Open notification case</button>
      <button data-testid="open-support-inbox" onClick={props.onOpenTriage}>Open support inbox</button>
      <button data-testid="open-personal-inbox" onClick={props.onOpenPersonalInbox}>Open personal inbox</button>
    </div>
  ),
}));
vi.mock("./components/TriageInboxPanel", () => ({
  TriageInboxPanel: ({ mode = "support" }: { mode?: "support" | "personal" }) => (
    <div data-testid={`mock-${mode}-inbox`} />
  ),
  fetchSupportTriage: async () => ({ mailboxEmail: "technicalsupport@tiniusolsen.com", items: [] }),
  fetchPersonalTriage: async () => ({ mailboxEmail: "agent@example.com", items: [] }),
  fetchPersonalTriageChanges: async () => ({ changedAt: 0 }),
}));
vi.mock("./components/CaseQueue",           () => ({ CaseQueue:           () => null }));
vi.mock("./components/ContextPanel",        () => ({ ContextPanel:        () => null }));
vi.mock("./components/SupervisorDashboard", () => ({ SupervisorDashboard: () => null }));
vi.mock("./components/CrmBrowserPanel",     () => ({ CrmBrowserPanel:     () => null }));
vi.mock("./pages/Dashboard",                () => ({
  Dashboard: () => <div data-testid="mock-metrics-dashboard" />,
}));
vi.mock("./components/CaseWorkspace",       () => ({
  CaseWorkspace: () => <div data-testid="mock-case-workspace" />,
}));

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
  source:          "live",
  importedAt:      null,
  accountCount:    1,
  contactCount:    1,
  assetCount:      1,
  liveProvider:    "d365db",
  liveFetchedAt:   "2026-07-01T00:00:00Z",
  liveError:       null,
};

function renderApp(path = "/") {
  window.history.replaceState({}, "", path);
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

/* ─────────────────────────────────────────────────────────────
   Tests
   ───────────────────────────────────────────────────────────── */

describe("handleTriageCaseCreated — cache invalidation scope", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    mockQueryInvalidate.mockClear();
    mockUseQuery.mockClear();
    capturedOnCaseCreated = undefined;
    capturedOnSelectCase  = undefined;
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("invalidates the case list query when a triage case is created", () => {
    renderApp();

    act(() => {
      capturedOnCaseCreated?.("C-NEW");
    });

    const invalidatedKeys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown[] }]) => call[0].queryKey,
    );

    expect(invalidatedKeys).toContainEqual(CASES_KEY);
  });

  it("invalidates the email-triage query when a triage case is created", () => {
    renderApp();

    act(() => {
      capturedOnCaseCreated?.("C-NEW");
    });

    const invalidatedKeys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown[] }]) => call[0].queryKey,
    );

    expect(invalidatedKeys).toContainEqual(EMAIL_TRIAGE_KEY);
  });

  it("does NOT invalidate the CRM accounts query when a triage case is created", () => {
    renderApp();

    act(() => {
      capturedOnCaseCreated?.("C-NEW");
    });

    const invalidatedKeys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown[] }]) => call[0].queryKey,
    );

    expect(invalidatedKeys).not.toContainEqual(CRM_ACCOUNTS_KEY);
  });

  it("does NOT invalidate the CRM contacts query when a triage case is created", () => {
    renderApp();

    act(() => {
      capturedOnCaseCreated?.("C-NEW");
    });

    const invalidatedKeys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown[] }]) => call[0].queryKey,
    );

    expect(invalidatedKeys).not.toContainEqual(CRM_CONTACTS_KEY);
  });

  it("does NOT invalidate the CRM assets query when a triage case is created", () => {
    renderApp();

    act(() => {
      capturedOnCaseCreated?.("C-NEW");
    });

    const invalidatedKeys = mockQueryInvalidate.mock.calls.map(
      (call: [{ queryKey: unknown[] }]) => call[0].queryKey,
    );

    expect(invalidatedKeys).not.toContainEqual(CRM_ASSETS_KEY);
  });

  it("fires exactly two invalidations — cases and email-triage — no more", () => {
    renderApp();

    act(() => {
      capturedOnCaseCreated?.("C-NEW");
    });

    // Only two targeted invalidations should fire
    expect(mockQueryInvalidate).toHaveBeenCalledTimes(2);
  });
});

describe("Metrics Dashboard navigation", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("opens the selected notification case instead of leaving the dashboard in front", () => {
    renderApp();

    fireEvent.click(screen.getByTestId("open-dashboard"));
    expect(screen.getByTestId("mock-metrics-dashboard")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("open-notification-case"));
    expect(screen.queryByTestId("mock-metrics-dashboard")).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-case-workspace")).toBeInTheDocument();
  });

  it("renders Metrics Dashboard from a direct /dashboard route", () => {
    renderApp("/dashboard");

    expect(screen.getByTestId("mock-metrics-dashboard")).toBeInTheDocument();
  });
});

describe("Top navigation inbox switching", () => {
  it("replaces the active inbox instead of leaving the previous inbox in front", () => {
    renderApp();

    fireEvent.click(screen.getByTestId("open-support-inbox"));
    expect(screen.getByTestId("mock-support-inbox")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("open-personal-inbox"));
    expect(screen.queryByTestId("mock-support-inbox")).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-personal-inbox")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("open-support-inbox"));
    expect(screen.queryByTestId("mock-personal-inbox")).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-support-inbox")).toBeInTheDocument();
  });
});

describe("Personal inbox unread badge query", () => {
  it("loads Outlook folder metadata before its tab is opened", () => {
    renderApp();

    const personalInboxQuery = (mockUseQuery.mock.calls as unknown as Array<[{ queryKey?: string[]; refetchInterval?: number }]>)
      .map(([options]) => options)
      .find(options => options.queryKey?.join("/") === "mailbox/personal/folders");

    expect(personalInboxQuery).toMatchObject({
      queryKey: ["mailbox", "personal", "folders"],
      refetchInterval: 30_000,
    });
  });
});
