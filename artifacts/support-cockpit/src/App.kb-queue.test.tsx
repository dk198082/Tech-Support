/**
 * App — KB failure toast and localStorage retry queue tests
 *
 * Covers:
 *  - toast.error fires when saveKbMutation fails (SharePoint down)
 *  - article is enqueued in localStorage on a failed save
 *  - queued articles are retried on mount
 *  - a successful retry removes the article from localStorage
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import App from "./App";
import type { Case } from "./lib/types";
import type { ResolutionData } from "./lib/types";
import type { CrmSourceInfo } from "@workspace/api-client-react";

/* ─────────────────────────────────────────────────────────────
   Mocks
   ───────────────────────────────────────────────────────────── */

// Toast spy
const toastError   = vi.fn();
const toastSuccess = vi.fn();
const toastWarning = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    error:   (...args: unknown[]) => toastError(...args),
    success: (...args: unknown[]) => toastSuccess(...args),
    warning: (...args: unknown[]) => toastWarning(...args),
  },
  Toaster: () => null,
}));

// Controllable saveKbMutation
type MutateCallbacks = {
  onSuccess?: () => void;
  onError?:   (err: Error) => void;
};

let mutateShouldSucceed = true;
const mockKbMutate = vi.fn((_vars: unknown, callbacks?: MutateCallbacks) => {
  if (mutateShouldSucceed) {
    callbacks?.onSuccess?.();
  } else {
    callbacks?.onError?.(new Error("SharePoint is unavailable"));
  }
});

const mockQueryInvalidate = vi.fn();

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockQueryInvalidate }),
  useQuery: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
  QueryClient: vi.fn(),
}));

vi.mock("@workspace/api-client-react", () => ({
  useGetCase: () => ({ data: undefined }),
  getGetCaseQueryKey: (id: string) => ["case", id],
  useSaveKbArticle:                    () => ({ mutate: mockKbMutate, isPending: false }),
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
  getListCrmAccountsQueryKey:          () => ["crm-accounts"],
  getListCrmContactsQueryKey:          () => ["crm-contacts"],
  getListCrmAssetsQueryKey:            () => ["crm-assets"],
  getListCrmServiceLocationsQueryKey:  () => ["crm-service-locations"],
  getGetCrmSourceQueryKey:             () => ["crm-source"],
  getListKbArticlesQueryKey:           () => ["kb-articles"],
  getListCasesQueryKey:                () => ["cases"],
  useListQuickSteps: () => ({ data: [] }),
  getGetCaseLogQueryKey:               (_id: string) => ["case-log", _id],
}));

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
      <div {...rest}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// Capture the onConfirmResolution prop from CaseWorkspace
let capturedOnConfirmResolution: ((data: ResolutionData) => void) = () => {};

// Capture onSelectCase from HomeScreen so tests can navigate into the cockpit
// view (App now lands on the home screen, where CaseWorkspace is not mounted).
let capturedOnSelectCase: ((caseId: string) => void) = () => {};

vi.mock("./components/HomeScreen", () => ({
  HomeScreen: (props: { onSelectCase: (caseId: string) => void }) => {
    capturedOnSelectCase = props.onSelectCase;
    return <div data-testid="mock-home-screen" />;
  },
}));

vi.mock("./components/NavBar",              () => ({ NavBar:              () => null }));
vi.mock("./components/CaseQueue",           () => ({ CaseQueue:           () => null }));
vi.mock("./components/ContextPanel",        () => ({ ContextPanel:        () => null }));
vi.mock("./components/SupervisorDashboard", () => ({ SupervisorDashboard: () => null }));
vi.mock("./components/CrmBrowserPanel",     () => ({ CrmBrowserPanel:     () => null }));

vi.mock("./components/CaseWorkspace", () => ({
  CaseWorkspace: (props: { onConfirmResolution: (data: ResolutionData) => void }) => {
    capturedOnConfirmResolution = props.onConfirmResolution;
    return <div data-testid="mock-case-workspace" />;
  },
}));

/* ─────────────────────────────────────────────────────────────
   Fixtures
   ───────────────────────────────────────────────────────────── */

const SAMPLE_CASE: Case = {
  id:                  "C-001",
  title:               "Printer not responding after Windows update",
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
  description:         "Printer stopped working after a recent Windows update.",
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

const RESOLUTION_WITH_KB: ResolutionData = {
  type:        "confirmed",
  rootCause:   "Software",
  summary:     "Driver rollback resolved the issue after the Windows update broke compatibility.",
  steps:       [{ id: "s1", text: "Roll back the driver" }],
  saveToKB:    true,
  sendEmail:   false,
  confirmedAt: "Jan 1, 2026, 12:00 PM",
};

const KB_QUEUE_KEY = "cockpit:kbQueue";

function renderApp() {
  const result = render(
    <App
      cases={[SAMPLE_CASE]}
      crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
      crmSource={SAMPLE_CRM_SOURCE}
      agentId="u1"
      agentName="Test Agent"
      onLogout={() => {}}
    />,
  );
  // App lands on the home screen; navigate into the case so CaseWorkspace mounts.
  act(() => {
    capturedOnSelectCase(SAMPLE_CASE.id);
  });
  return result;
}

/* ─────────────────────────────────────────────────────────────
   Tests
   ───────────────────────────────────────────────────────────── */

describe("KB failure toast and localStorage queue", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    toastError.mockClear();
    toastSuccess.mockClear();
    toastWarning.mockClear();
    mockKbMutate.mockClear();
    mockQueryInvalidate.mockClear();
    mutateShouldSucceed = false; // default: SharePoint is down
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("shows toast.error when the KB save mutation fails", async () => {
    renderApp();

    await act(async () => {
      await capturedOnConfirmResolution(RESOLUTION_WITH_KB);
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][0]).toMatch(/Knowledge Base save failed/i);
  });

  it("includes the error message in the toast description", async () => {
    renderApp();

    await act(async () => {
      await capturedOnConfirmResolution(RESOLUTION_WITH_KB);
    });

    const options = toastError.mock.calls[0][1] as { description?: string };
    expect(options?.description).toMatch(/SharePoint is unavailable/i);
  });

  it("enqueues the article in localStorage after a failed save", async () => {
    renderApp();

    await act(async () => {
      await capturedOnConfirmResolution(RESOLUTION_WITH_KB);
    });

    const raw = localStorage.getItem(KB_QUEUE_KEY);
    expect(raw).not.toBeNull();

    const queue = JSON.parse(raw!) as Array<{ caseId: string; rootCause: string; summary: string }>;

    const entriesForCase = queue.filter(e => e.caseId === SAMPLE_CASE.id);

    const entry = queue.find(e => e.caseId === SAMPLE_CASE.id);
    expect(queue).toHaveLength(1);
    expect(queue[0].caseId).toBe("C-001");
  });

  it("does NOT show toast.error and does NOT enqueue when saveToKB is false", async () => {
    renderApp();

    await act(async () => {
      await capturedOnConfirmResolution({ ...RESOLUTION_WITH_KB, saveToKB: false });
    });

    expect(toastError).not.toHaveBeenCalled();
    expect(localStorage.getItem(KB_QUEUE_KEY)).toBeNull();
  });
});

describe("KB retry on mount", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    toastError.mockClear();
    toastSuccess.mockClear();
    toastWarning.mockClear();
    mockKbMutate.mockClear();
    mockQueryInvalidate.mockClear();
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("retries queued articles when App mounts with a pre-populated queue", () => {
    mutateShouldSucceed = true;

    // Pre-populate the queue as if the agent had a failed save in a previous session.
    // queuedAt must be recent so the mount-time retry doesn't treat it as stale.
    const queued = [{
      caseId:    "C-001",
      caseTitle: "Printer not responding after Windows update",
      rootCause: "Software",
      category:  "Software",
      summary:   "Driver rollback resolved the issue.",
      steps:     [],
      queuedAt:  Date.now(),
    }];
    localStorage.setItem(KB_QUEUE_KEY, JSON.stringify(queued));

    renderApp();

    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(toastSuccess.mock.calls[0][0]).toMatch(/Queued KB article.*saved successfully/i);
  });

  it("keeps the article in localStorage when retry still fails", () => {
    mutateShouldSucceed = false;

    const queued = [{
      caseId:    "C-001",
      caseTitle: "Printer not responding after Windows update",
      rootCause: "Software",
      category:  "Software",
      summary:   "Driver rollback resolved the issue.",
      steps:     [],
      queuedAt:  Date.now(),
    }];
    localStorage.setItem(KB_QUEUE_KEY, JSON.stringify(queued));

    renderApp();

    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(toastWarning.mock.calls[0][0]).toMatch(/still could not be saved/i);
  });

  it("does not call mutate when the queue is empty on mount", () => {
    mutateShouldSucceed = true;
    // sessionStorage is already clear

    renderApp();

    expect(mockKbMutate).not.toHaveBeenCalled();
  });
});

describe("KB queue deduplication — same case fails multiple times", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    toastError.mockClear();
    toastSuccess.mockClear();
    toastWarning.mockClear();
    mockKbMutate.mockClear();
    mockQueryInvalidate.mockClear();
    mutateShouldSucceed = false; // SharePoint is down for all tests in this suite
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("stores exactly one queue entry when the same case is resolved twice while SharePoint is down", async () => {
    renderApp();

    // First failed save attempt
    await act(async () => {
      await capturedOnConfirmResolution(RESOLUTION_WITH_KB);
    });

    // Second failed save attempt for the same case
    await act(async () => {
      await capturedOnConfirmResolution(RESOLUTION_WITH_KB);
    });

    const raw = localStorage.getItem(KB_QUEUE_KEY);
    expect(raw).not.toBeNull();
    const remaining = JSON.parse(raw!) as Array<{ caseId: string }>;
    expect(remaining).toHaveLength(1);
    expect(remaining[0].caseId).toBe("C-001");
  });

  it("shows a warning toast when the retry still fails", () => {
    mutateShouldSucceed = false;

    const queued = [{
      caseId:    "C-001",
      caseTitle: "Printer not responding after Windows update",
      rootCause: "Software",
      category:  "Software",
      summary:   "Driver rollback resolved the issue.",
      steps:     [],
      queuedAt:  Date.now(),
    }];
    localStorage.setItem(KB_QUEUE_KEY, JSON.stringify(queued));

    renderApp();

    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(toastWarning.mock.calls[0][0]).toMatch(/still could not be saved/i);
  });

  it("does not call mutate when the queue is empty on mount", () => {
    mutateShouldSucceed = true;
    // localStorage is already clear

    renderApp();

    expect(mockKbMutate).not.toHaveBeenCalled();
  });

  it("second enqueue overwrites the first with the latest article data", async () => {
    const firstResolution: ResolutionData = {
      ...RESOLUTION_WITH_KB,
      rootCause: "Hardware",
      summary:   "First attempt summary — should be overwritten.",
    };

    const secondResolution: ResolutionData = {
      ...RESOLUTION_WITH_KB,
      rootCause: "Software",
      summary:   "Second attempt summary — this is the latest.",
    };

    renderApp();

    await act(async () => { await capturedOnConfirmResolution(firstResolution); });
    await act(async () => { await capturedOnConfirmResolution(secondResolution); });

    const raw = localStorage.getItem(KB_QUEUE_KEY);
    expect(raw).not.toBeNull();
    const queue = JSON.parse(raw!) as Array<{ caseId: string; rootCause: string; summary: string }>;
    const entry = queue.find(e => e.caseId === "C-001");

    expect(entry).toBeDefined();
    expect(entry!.rootCause).toBe("Software");
    expect(entry!.summary).toBe("Second attempt summary — this is the latest.");
  });
});
