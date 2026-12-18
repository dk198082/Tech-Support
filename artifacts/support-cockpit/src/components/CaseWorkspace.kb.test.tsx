/**
 * CaseWorkspace — Knowledge Base entry-point tests
 *
 * The KB search UI lives in the right-hand ContextPanel (see
 * ContextPanel.kbMode.test.tsx). The "Knowledge Base" action button was moved
 * to NavBar (task 189). CaseWorkspace now exposes KB only via:
 *  - Cmd+K / Ctrl+K keyboard shortcut (fires onFindInKb, only when a case is loaded)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("@workspace/case-companion-ui", async importOriginal => ({ ...await importOriginal<object>(), LEGACY_COMMUNICATION_UI: true }));
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CaseWorkspace } from "./CaseWorkspace";
import type { Case, LogEntry, EmailMessage } from "../lib/types";
const host = vi.hoisted(() => ({ embedded: false }));
vi.mock("../lib/outlook-workspace", () => ({ isOutlookWorkspace: () => host.embedded }));

// ---------------------------------------------------------------------------
// Mock heavy child components so we only exercise CaseWorkspace logic
// ---------------------------------------------------------------------------

vi.mock("./CaseHeader", () => ({
  CaseHeader: () => <div data-testid="mock-case-header" />,
}));
vi.mock("./InternalDependencyBanner", () => ({ InternalDependencyBanner: () => null }));
vi.mock("./ResolutionPanel",         () => ({ ResolutionPanel:         () => <div data-testid="mock-resolution-panel" /> }));
vi.mock("./CaseClosedView",          () => ({ CaseClosedView:          () => null }));
vi.mock("./SummaryTab",              () => ({ SummaryTab:              () => <div data-testid="mock-summary-tab" /> }));
vi.mock("./LogTab", () => ({
  LogTab: ({ onEmailLinkClick }: { onEmailLinkClick: (emailId: string) => void }) =>
    <button type="button" onClick={() => onEmailLinkClick("email-1")}>Open linked email</button>,
}));
vi.mock("./EmailTab", () => ({ EmailTab: () => <div data-testid="mock-email-tab" /> }));
vi.mock("./AttachmentsTab",          () => ({ AttachmentsTab:          () => null }));
vi.mock("./RelatedTab",              () => ({ RelatedTab:              () => null }));

vi.mock("@workspace/api-client-react", () => ({
  useGetCaseLatestUpdateSource: () => ({ data: null }),
  getGetCaseLatestUpdateSourceQueryKey: (id: string) => ["/api/cases", id, "latest-update-source"],
  useGetServerConfig:        () => ({ data: { sharedMailboxConfigured: false }, isLoading: false }),
  getGetServerConfigQueryKey: () => ["server-config"],
}));

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
      <div {...rest}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const noop = () => {};
const noopRef = { current: null };

function renderWorkspace(
  caseData: Case | null = SAMPLE_CASE,
  onFindInKb = vi.fn(),
  onReturnToCustomerLookup?: () => void,
) {
  const emailMessages: EmailMessage[] = [];
  const logEntries:    LogEntry[]     = [];

  return {
    onFindInKb,
    ...render(
      <CaseWorkspace
        caseData={caseData}
        onReturnToCustomerLookup={onReturnToCustomerLookup}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        status={caseData?.status ?? "In Progress"}
        priority={caseData?.priority ?? "HIGH"}
        onStatusChange={noop}
        onPriorityChange={noop}
        internalDependency={null}
        onMarkDependencyResolved={noop}
        logEntries={logEntries}
        onAddLogEntry={noop}
        emailMessages={emailMessages}
        onSendAndLog={noop}
        onMarkEmailRead={noop}
        centerEmailComposerRef={noopRef}
        onOwnerChange={noop}
        owner={caseData?.owner ?? ""}
        assignedTo={caseData?.assignedTo ?? "Unassigned"}
        onAssignedToChange={noop}
        resolutionData={null}
        resolutionPrefill={null}
        onConfirmResolution={noop}
        onClearPrefill={noop}
        onReopenCase={noop}
        onMarkClosed={noop}
        onCrmChange={noop}
        fieldEdits={{}}
        onFieldChange={noop}
        onFindInKb={onFindInKb}
        pinnedArticles={[]}
        onDismissPinnedArticle={noop}
        onClearPinnedArticles={noop}
      />,
    ),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("CaseWorkspace — Cmd+K / Ctrl+K shortcut", () => {
  it("calls onFindInKb on Cmd+K when a case is loaded", async () => {
    const { onFindInKb } = renderWorkspace();

    await userEvent.keyboard("{Meta>}k{/Meta}");

    expect(onFindInKb).toHaveBeenCalledTimes(1);
  });

  it("calls onFindInKb on Ctrl+K when a case is loaded", async () => {
    const { onFindInKb } = renderWorkspace();

    await userEvent.keyboard("{Control>}k{/Control}");

    expect(onFindInKb).toHaveBeenCalledTimes(1);
  });

  it("does NOT call onFindInKb when no case is loaded", async () => {
    const { onFindInKb } = renderWorkspace(null);

    await userEvent.keyboard("{Meta>}k{/Meta}");

    expect(onFindInKb).not.toHaveBeenCalled();
  });

  it("does NOT call onFindInKb on a plain 'k' keypress", async () => {
    const { onFindInKb } = renderWorkspace();

    await userEvent.keyboard("k");

    expect(onFindInKb).not.toHaveBeenCalled();
  });
});

describe("CaseWorkspace — Customer Lookup return", () => {
  it("shows and runs the return action when the case came from Customer Lookup", async () => {
    const onReturn = vi.fn();
    renderWorkspace(SAMPLE_CASE, vi.fn(), onReturn);

    await userEvent.click(screen.getByTestId("button-return-customer-lookup"));

    expect(onReturn).toHaveBeenCalledOnce();
  });

  it("does not show the return action for cases opened elsewhere", () => {
    renderWorkspace();

    expect(screen.queryByTestId("button-return-customer-lookup")).not.toBeInTheDocument();
  });
});

describe("CaseWorkspace — resolveClickTrigger prop", () => {
  it("opens the resolution panel when resolveClickTrigger increments", () => {
    const { rerender } = renderWorkspace();
    // Panel is not shown initially
    expect(screen.queryByTestId("mock-resolution-panel")).toBeNull();

    rerender(
      <CaseWorkspace
        caseData={SAMPLE_CASE}
        crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }}
        status="In Progress"
        priority="HIGH"
        onStatusChange={noop}
        onPriorityChange={noop}
        internalDependency={null}
        onMarkDependencyResolved={noop}
        logEntries={[]}
        onAddLogEntry={noop}
        emailMessages={[]}
        onSendAndLog={noop}
        onMarkEmailRead={noop}
        centerEmailComposerRef={noopRef}
        onOwnerChange={noop}
        owner="J. Martinez"
        assignedTo="J. Martinez"
        onAssignedToChange={noop}
        resolutionData={null}
        resolutionPrefill={null}
        onConfirmResolution={noop}
        onClearPrefill={noop}
        onReopenCase={noop}
        onMarkClosed={noop}
        onCrmChange={noop}
        fieldEdits={{}}
        onFieldChange={noop}
        onFindInKb={noop}
        pinnedArticles={[]}
        onDismissPinnedArticle={noop}
        onClearPinnedArticles={noop}
        resolveClickTrigger={1}
      />,
    );

    expect(screen.getByTestId("mock-resolution-panel")).toBeInTheDocument();
  });
});

describe("CaseWorkspace — center navigation", () => {
  it("lets the entire Outlook case column scroll rather than clipping content below a tall header", () => {
    host.embedded = true;
    try {
      renderWorkspace();
      expect(screen.getByTestId("case-details-scroll")).toHaveStyle({ height: "100%", display: "block", overflowY: "auto", minHeight: "0" });
      expect(screen.getByRole("tablist").parentElement!.parentElement).toHaveStyle({ overflow: "visible", flex: "none" });
    } finally { host.embedded = false; }
  });
  it("preserves the standalone desktop layout", () => {
    renderWorkspace();
    expect(screen.getByTestId("case-details-scroll").getAttribute("style")).toBeNull();
  });
  it("shows only Overview, Case Log and Attachments, without the More menu", () => {
    renderWorkspace();

    const tabList = screen.getByRole("tablist");
    const tabs = Array.from(tabList.querySelectorAll('[role="tab"]')).map(tab => tab.textContent?.trim());
    expect(tabs).toEqual(["Overview", "Case Log / ActivityCase Activity", "Attachments"]);
    expect(screen.queryByText("More")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tab-email")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tab-teams")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tab-related")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tab-resolution")).not.toBeInTheDocument();
    expect(screen.queryByText("Evidence & related cases")).not.toBeInTheDocument();
  });

  it("still opens the full email view from a case-log link", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByTestId("tab-log"));
    await user.click(screen.getByRole("button", { name: "Open linked email" }));
    expect(await screen.findByTestId("mock-email-tab")).toBeInTheDocument();
  });
});

describe("CaseWorkspace — mobile Tools button", () => {
  it("keeps Tools (the case tools pane opener) on desktop", () => {
    host.embedded = false;
    renderWorkspace();
    expect(screen.getByTestId("button-open-case-tools")).toBeTruthy();
  });
  it("hides the redundant Tools button in the Outlook workspace, where the header menu offers KB and Resolve", () => {
    host.embedded = true;
    try {
      renderWorkspace();
      expect(screen.queryByTestId("button-open-case-tools")).toBeNull();
    } finally { host.embedded = false; }
  });
});
