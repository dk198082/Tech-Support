/**
 * CaseWorkspace — pinned-article integration tests
 *
 * Pinned-article state now lives in App (pinning happens in the right-hand
 * KB pane); CaseWorkspace renders the strip from the `pinnedArticles` prop.
 *
 * Covers:
 *  - The strip renders when pinnedArticles is non-empty
 *  - The collapse/expand toggle hides and shows the article body (steps)
 *  - Dismiss calls onDismissPinnedArticle and removes the strip (via harness)
 *  - Confirming a resolution calls onClearPinnedArticles and clears the strip
 *  - Closing the resolution panel without confirming keeps the strip
 */

import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CaseWorkspace } from "./CaseWorkspace";
import type { Case, LogEntry, EmailMessage, ResolutionData, KBEntry } from "../lib/types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("./CaseHeader", () => ({
  CaseHeader: () => <div data-testid="mock-case-header" />,
}));

vi.mock("./InternalDependencyBanner", () => ({
  InternalDependencyBanner: () => null,
}));

// ResolutionPanel — exposes a "Confirm Resolution" button that calls onConfirm
// with a minimal ResolutionData payload so we can test the strip-clearing path.
vi.mock("./ResolutionPanel", () => ({
  ResolutionPanel: ({
    onConfirm,
    onClose,
  }: {
    onConfirm: (d: ResolutionData) => void;
    onClose: () => void;
  }) => (
    <div data-testid="mock-resolution-panel">
      <button
        data-testid="btn-confirm-resolution"
        onClick={() =>
          onConfirm({
            type: "confirmed",
            rootCause: "Software",
            summary: "Fixed",
            steps: [],
            saveToKB: false,
            sendEmail: false,
            confirmedAt: "Today 3:00 PM",
          })
        }
      >
        Confirm
      </button>
      <button data-testid="btn-close-resolution" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

vi.mock("./CaseClosedView", () => ({ CaseClosedView: () => null }));
vi.mock("./SummaryTab", () => ({
  SummaryTab: () => <div data-testid="mock-summary-tab" />,
}));
vi.mock("./LogTab", () => ({ LogTab: () => null }));
vi.mock("./EmailTab", () => ({ EmailTab: () => null }));
vi.mock("./AttachmentsTab", () => ({ AttachmentsTab: () => <div data-testid="mock-attachments-tab" /> }));
vi.mock("./RelatedTab", () => ({ RelatedTab: () => null }));
vi.mock("./TeamsChat", () => ({ TeamsChat: () => null }));

// PinnedArticleStrip — render the real component so we can test its behaviour
// (collapse/expand, dismiss). framer-motion is stubbed out below.

vi.mock("@workspace/api-client-react", () => ({
  useGetServerConfig:         () => ({ data: { sharedMailboxConfigured: false }, isLoading: false }),
  getGetServerConfigQueryKey: () => ["server-config"],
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
  AnimatePresence: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SAMPLE_CASE: Case = {
  id: "C-001",
  title: "Printer not responding after Windows update",
  status: "In Progress",
  priority: "HIGH",
  customer: "Acme Corp",
  contact: "Jane Doe",
  phone: "+1 (555) 000-0001",
  asset: "HP LaserJet Pro",
  serialNumber: "SN-12345",
  accountId: "acc-1",
  contactId: "con-1",
  assetId: "ast-1",
  assignedTo: "J. Martinez",
  owner: "J. Martinez",
  nextActionBy: "Agent",
  createdAt: "2026-07-01",
  modifiedAt: "2026-07-01",
  slaSecondsRemaining: 3600,
  category: "Hardware",
  description: "Printer stopped working after a recent Windows update.",
  aiSummary: "",
  log: [],
};

const SAMPLE_ENTRY: KBEntry = {
  id: "art-1",
  caseId: "case-1",
  caseTitle: "Printer not responding after Windows update",
  rootCause: "Software",
  category: "Hardware",
  summary: "Driver rollback resolves the issue.",
  steps: [
    { id: "s1", text: "Open Device Manager" },
    { id: "s2", text: "Rollback the driver" },
  ],
  createdAt: "2026-01-10",
};

const EMAIL_RESOLUTION: ResolutionData = {
  type: "confirmed",
  rootCause: "Software",
  summary: "Agent-reviewed resolution summary.",
  steps: [],
  saveToKB: false,
  sendEmail: true,
  confirmedAt: "Today",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const noop = () => {};
const noopRef = { current: null };

function workspaceProps(caseData: Case | null = SAMPLE_CASE) {
  const emailMessages: EmailMessage[] = [];
  const logEntries: LogEntry[] = [];
  return {
    caseData,
    crm: { accounts: [], contacts: [], assets: [], serviceLocations: [] },
    status: caseData?.status ?? ("In Progress" as const),
    priority: caseData?.priority ?? ("HIGH" as const),
    onStatusChange: noop,
    onPriorityChange: noop,
    internalDependency: null,
    onMarkDependencyResolved: noop,
    logEntries,
    onAddLogEntry: noop,
    emailMessages,
    onSendAndLog: noop,
    onMarkEmailRead: noop,
    centerEmailComposerRef: noopRef,
    onOwnerChange: noop,
    owner: caseData?.owner ?? "",
    assignedTo: caseData?.assignedTo ?? "Unassigned",
    onAssignedToChange: noop,
    resolutionData: null,
    resolutionPrefill: null,
    onConfirmResolution: noop,
    onClearPrefill: noop,
    onReopenCase: noop,
    onMarkClosed: noop,
    onCrmChange: noop,
    fieldEdits: {},
    onFieldChange: noop,
    onFindInKb: noop,
  };
}

const emptyPinned = {
  pinnedArticles: [] as KBEntry[],
  onDismissPinnedArticle: noop,
  onClearPinnedArticles: noop,
};

describe("CaseWorkspace — Attachments navigation", () => {
  it("places Attachments after Case Log and opens the existing attachments view", async () => {
    const user = userEvent.setup();
    render(<CaseWorkspace {...workspaceProps()} {...emptyPinned} />);
    const log = screen.getByTestId("tab-log");
    const files = screen.getByTestId("tab-attachments");
    expect(log.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(files).toHaveTextContent("Attachments");
    await user.click(files);
    expect(await screen.findByTestId("mock-attachments-tab")).toBeInTheDocument();
    expect(screen.queryByText("More")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Attachments" })).not.toBeInTheDocument();
  });
});

describe("CaseWorkspace — durable resolution email status", () => {
  function renderStatus(status: "sent" | "failed" | "claimed" | "unknown" | null, requested = true) {
    const caseData = {
      ...SAMPLE_CASE,
      resolutionData: { ...EMAIL_RESOLUTION, sendEmail: requested },
      resolutionEmailStatus: status,
      resolutionEmailError: "Sensitive provider details must not be shown",
    };
    return render(<CaseWorkspace {...workspaceProps(caseData)} {...emptyPinned} resolutionData={caseData.resolutionData} />);
  }

  it("does not show the banner when customer email was not requested", () => {
    renderStatus("sent", false);
    expect(screen.queryByTestId("resolution-email-status")).not.toBeInTheDocument();
  });

  it("shows persisted sent status from Case after reload without exposing provider details", () => {
    renderStatus("sent");
    expect(screen.getByTestId("resolution-email-status")).toHaveTextContent("Customer email sent");
    expect(screen.getByTestId("resolution-email-status")).not.toHaveTextContent("Sensitive provider details");
  });

  it("offers an explicit re-review for a failed delivery without auto-opening Resolve", () => {
    renderStatus("failed");
    const banner = screen.getByTestId("resolution-email-status");
    expect(banner).toHaveTextContent("Resolution saved; customer email not sent");
    expect(screen.queryByTestId("mock-resolution-panel")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("btn-review-resolution-email-retry"));
    expect(screen.getByTestId("mock-resolution-panel")).toBeInTheDocument();
  });

  it.each(["claimed", "unknown"] as const)("%s instructs verification before any resend", status => {
    renderStatus(status);
    expect(screen.getByTestId("resolution-email-status")).toHaveTextContent("Check shared Sent Items or support before any resend");
    expect(screen.queryByTestId("btn-review-resolution-email-retry")).not.toBeInTheDocument();
  });

  it("shows the immediate resolve response before the case list refetches", () => {
    render(<CaseWorkspace {...workspaceProps({ ...SAMPLE_CASE, resolutionData: EMAIL_RESOLUTION })} {...emptyPinned}
      resolutionData={EMAIL_RESOLUTION} resolutionEmailOutcome={{ status: "failed" }} />);
    expect(screen.getByTestId("resolution-email-status")).toHaveAttribute("data-status", "failed");
  });
});

/**
 * Harness that owns pinnedArticles state the way App does, so we can test the
 * full pin → dismiss / clear-on-resolve lifecycle against the real strip.
 * It also owns resolveClickTrigger so tests can open the resolution panel
 * the same way the NavBar Resolve button does in production.
 */
function Harness({
  initialPinned = [],
  onConfirmResolution = noop,
}: {
  initialPinned?: KBEntry[];
  onConfirmResolution?: (d: ResolutionData) => void;
}) {
  const [pinned, setPinned] = useState<KBEntry[]>(initialPinned);
  const [resolveClickTrigger, setResolveClickTrigger] = useState(0);
  return (
    <>
      <button data-testid="harness-pin" onClick={() => setPinned(prev => (prev.some(a => a.id === SAMPLE_ENTRY.id) ? prev : [...prev, SAMPLE_ENTRY]))}>
        pin
      </button>
      {/* Simulate the NavBar Resolve button */}
      <button data-testid="btn-resolve" onClick={() => setResolveClickTrigger(t => t + 1)}>
        Resolve
      </button>
      <CaseWorkspace
        {...workspaceProps()}
        onConfirmResolution={onConfirmResolution}
        pinnedArticles={pinned}
        onDismissPinnedArticle={id => setPinned(prev => prev.filter(a => a.id !== id))}
        onClearPinnedArticles={() => setPinned([])}
        resolveClickTrigger={resolveClickTrigger}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("CaseWorkspace — pinned strip rendering", () => {
  it("does not show the pinned strip when pinnedArticles is empty", () => {
    render(<Harness />);
    expect(screen.queryByTestId("pinned-article-strip")).not.toBeInTheDocument();
  });

  it("renders the pinned strip when an article is pinned", () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);
    expect(screen.getByTestId("pinned-article-strip")).toBeInTheDocument();
  });

  it("displays the pinned article's title in the strip", () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);
    expect(
      screen.getByText("Printer not responding after Windows update"),
    ).toBeInTheDocument();
  });
});

describe("CaseWorkspace — pinned strip collapse / expand", () => {
  it("shows article steps in the expanded (default) state", () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);
    expect(screen.getByTestId("pinned-step-1")).toBeInTheDocument();
    expect(screen.getByTestId("pinned-step-2")).toBeInTheDocument();
  });

  it("hides the article body when the collapse toggle is clicked", () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);

    fireEvent.click(screen.getByTestId("btn-toggle-pinned-article"));

    expect(screen.queryByTestId("pinned-step-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pinned-step-2")).not.toBeInTheDocument();
  });

  it("shows the article body again when the toggle is clicked a second time", () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);

    fireEvent.click(screen.getByTestId("btn-toggle-pinned-article"));
    expect(screen.queryByTestId("pinned-step-1")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-toggle-pinned-article"));
    expect(screen.getByTestId("pinned-step-1")).toBeInTheDocument();
  });
});

describe("CaseWorkspace — dismiss pinned strip", () => {
  it("removes the strip when the dismiss button is clicked", () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);
    expect(screen.getByTestId("pinned-article-strip")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`btn-dismiss-pinned-${SAMPLE_ENTRY.id}`));

    expect(screen.queryByTestId("pinned-article-strip")).not.toBeInTheDocument();
  });

  it("allows re-pinning after a dismiss", () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);
    fireEvent.click(screen.getByTestId(`btn-dismiss-pinned-${SAMPLE_ENTRY.id}`));
    expect(screen.queryByTestId("pinned-article-strip")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("harness-pin"));
    expect(screen.getByTestId("pinned-article-strip")).toBeInTheDocument();
  });
});

describe("CaseWorkspace — resolution clears the pinned strip", () => {
  it("clears the pinned strip when a resolution is confirmed", async () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);
    expect(screen.getByTestId("pinned-article-strip")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-resolve"));
    expect(screen.getByTestId("mock-resolution-panel")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-confirm-resolution"));

    await waitFor(() => expect(screen.queryByTestId("pinned-article-strip")).not.toBeInTheDocument());
  });

  it("forwards the resolution data to onConfirmResolution before clearing the strip", () => {
    const onConfirmResolution = vi.fn();
    render(<Harness initialPinned={[SAMPLE_ENTRY]} onConfirmResolution={onConfirmResolution} />);

    fireEvent.click(screen.getByTestId("btn-resolve"));
    fireEvent.click(screen.getByTestId("btn-confirm-resolution"));

    expect(onConfirmResolution).toHaveBeenCalledTimes(1);
    expect(onConfirmResolution.mock.calls[0][0].rootCause).toBe("Software");
  });

  it("does NOT clear the strip when the resolution panel is closed without confirming", () => {
    render(<Harness initialPinned={[SAMPLE_ENTRY]} />);
    expect(screen.getByTestId("pinned-article-strip")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-resolve"));
    fireEvent.click(screen.getByTestId("btn-close-resolution"));

    expect(screen.getByTestId("pinned-article-strip")).toBeInTheDocument();
  });
});
