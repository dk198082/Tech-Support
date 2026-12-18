/**
 * ContextPanel — Knowledge Base mode tests
 *
 * The right-hand pane now switches between Teams chat and KB search:
 *  - kbOpenTrigger opens the pane in KB mode (panel-kb-search visible)
 *  - openTrigger switches back to Teams mode
 *  - A second kbOpenTrigger while KB is open collapses the pane (toggle)
 *  - Escape collapses the pane in KB mode
 *  - The KB search is pre-filled from kbInitialQuery (or the case title)
 *  - Pin / Use This Solution callbacks are forwarded
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("@workspace/case-companion-ui", async importOriginal => ({ ...await importOriginal<object>(), LEGACY_COMMUNICATION_UI: true }));
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ContextPanel } from "./ContextPanel";
import { CaseEmailRail } from "./CaseEmailRail";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Case } from "../lib/types";
import type { KBArticle } from "@workspace/api-client-react";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("./TeamsChat", () => ({
  TeamsChat: () => <div data-testid="mock-teams-chat" />,
}));

vi.mock("../lib/mailbox-api", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/mailbox-api")>(),
  fetchCaseEmailBody: vi.fn(async () => ({ body: "<p>The printer stopped responding.</p>" })),
}));

vi.mock("./TeamsConnectionControls", () => ({
  TeamsConnectionControls: () => <div data-testid="teams-connection-controls" />,
}));

vi.mock("./ResolutionTab", () => ({
  default: ({ caseData }: { caseData: Case }) => <div data-testid="mock-resolution-suggestions">{caseData.id}</div>,
}));

const mockUseSearchKbArticles = vi.fn();
const mockUseListKbArticles   = vi.fn();

vi.mock("@workspace/api-client-react", () => ({
  useSearchKbArticles: (...args: unknown[]) => mockUseSearchKbArticles(...args),
  useListKbArticles:   (...args: unknown[]) => mockUseListKbArticles(...args),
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

const SAMPLE_ARTICLE: KBArticle = {
  id: "art-1",
  caseId: "case-1",
  caseTitle: "Printer not responding after Windows update",
  rootCause: "Software",
  category: "Hardware",
  summary: "Driver rollback resolves the issue.",
  steps: [{ id: "s1", text: "Rollback driver" }],
  createdAt: "2026-01-10",
};

function idleList(articles: KBArticle[] = []) {
  return { data: articles, isLoading: false, isError: false };
}

const noop = () => {};

function panelJsx(overrides: Partial<React.ComponentProps<typeof ContextPanel>> = {}) {
  return (
    <ContextPanel
      caseData={SAMPLE_CASE}
      onLoopInDept={noop}
      openTrigger={0}
      kbOpenTrigger={0}
      kbInitialQuery=""
      onUseSolution={noop}
      onPinArticle={noop}
      {...overrides}
    />
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ContextPanel — KB mode", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockUseSearchKbArticles.mockReturnValue(idleList());
    mockUseListKbArticles.mockReturnValue(idleList());
  });

  it("starts collapsed until an option is chosen, then opens at 640px", () => {
    render(panelJsx());
    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
    expect(screen.queryByTestId("teams-pane-label")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-expand-teams-pane"));
    expect(screen.getByTestId("teams-pane-label")).toHaveTextContent("Email thread");
    expect(screen.getByText("Context for C-001")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Case tools" })).not.toBeInTheDocument();
    expect(screen.getByTestId("button-case-rail-full-thread")).toBeInTheDocument();
    expect(screen.queryByTestId("panel-kb-search")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mock-teams-chat")).not.toBeInTheDocument();
    expect(screen.getByTestId("teams-pane-resize-handle").parentElement).toHaveStyle({ flex: "0 0 640px" });
    expect(screen.getByTestId("teams-pane-resize-handle")).toHaveAttribute("aria-valuemax", "640");
  });

  it("shows real message content with sender initials and opens the real reply flow", async () => {
    const onCompose = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CaseEmailRail
        caseId="CASE-1042"
        messages={[{
          id: "email-1",
          from: "Jane Doe",
          fromEmail: "jane@example.com",
          direction: "inbound",
          timestamp: "Today 9:15 AM",
          subject: "Printer is offline",
          body: "<p>The printer stopped responding.</p>",
          isRead: true,
        }]}
        onOpenThread={noop}
        onCompose={onCompose}
      />
      </QueryClientProvider>,
    );

    expect(screen.getByText("JD")).toBeInTheDocument();
    expect(await screen.findByText("The printer stopped responding.")).toBeInTheDocument();
    expect(screen.getAllByText(/jane@example.com/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId("button-case-rail-compose"));
    expect(onCompose).toHaveBeenCalledTimes(1);
  });

  it("opens the full email thread from the right pane without a duplicate resolve button", () => {
    const onOpenEmailThread = vi.fn();
    render(panelJsx({ onOpenEmailThread }));
    fireEvent.click(screen.getByTestId("button-expand-teams-pane"));
    fireEvent.click(screen.getByTestId("button-case-rail-full-thread"));
    expect(onOpenEmailThread).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("case-pane-resolve")).not.toBeInTheDocument();
  });

  it("reopens the email tools after the pane was collapsed", () => {
    const { rerender } = render(panelJsx());
    fireEvent.click(screen.getByTestId("button-expand-teams-pane"));
    fireEvent.click(screen.getByTestId("button-collapse-teams-pane"));
    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
    rerender(panelJsx({ toolsOpenTrigger: 1 }));
    expect(screen.getByTestId("teams-pane-label")).toHaveTextContent("Email thread");
    expect(screen.getByTestId("button-case-rail-compose")).toBeInTheDocument();
  });

  it("opens the KB panel when kbOpenTrigger fires", () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1 }));

    expect(screen.getByTestId("panel-kb-search")).not.toBeVisible();
    expect(screen.getByTestId("teams-pane-label")).toHaveTextContent("Knowledge Base");
    expect(screen.queryByTestId("mock-teams-chat")).not.toBeInTheDocument();
    expect(screen.getByTestId("kb-tab-related")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("related-cases-panel")).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map(tab => tab.textContent?.trim())).toEqual([
      "Related Cases",
      "Articles",
      "Suggested Resolution",
    ]);
    expect(screen.getByTestId("teams-pane-resize-handle").parentElement).toHaveStyle({ flex: "0 0 640px" });
  });

  it("opens Teams at the same 640px width", () => {
    render(panelJsx({ openTrigger: 1 }));

    expect(screen.getByTestId("mock-teams-chat")).toBeInTheDocument();
    expect(screen.getByTestId("teams-pane-resize-handle").parentElement).toHaveStyle({ flex: "0 0 640px" });
  });

  it("shows related cases and suggestions in the KB pane and navigates to a selected case", () => {
    const onSelectRelatedCase = vi.fn();
    const relatedCase = { ...SAMPLE_CASE, id: "C-002", title: "Printer driver trouble" };
    const { rerender } = render(panelJsx({ cases: [SAMPLE_CASE, relatedCase], onSelectRelatedCase }));
    rerender(panelJsx({ cases: [SAMPLE_CASE, relatedCase], onSelectRelatedCase, kbOpenTrigger: 1 }));

    expect(screen.getByTestId("related-cases-panel")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("toggle-related-section-customer"));
    fireEvent.click(screen.getByTestId("related-case-C-002"));
    expect(onSelectRelatedCase).toHaveBeenCalledWith("C-002");

    fireEvent.click(screen.getByTestId("kb-tab-resolution"));
    expect(screen.getByTestId("mock-resolution-suggestions")).toHaveTextContent(SAMPLE_CASE.id);
    expect(screen.getByTestId("kb-tab-resolution")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("related-cases-panel")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-expand-teams-pane"));
    fireEvent.click(screen.getByTestId("kb-tab-articles"));
    expect(screen.getByTestId("panel-kb-search")).toBeVisible();
  });

  it("resets the KB subsection on a case switch", () => {
    const { rerender } = render(panelJsx({ kbOpenTrigger: 1 }));
    fireEvent.click(screen.getByTestId("kb-tab-resolution"));
    rerender(panelJsx({ kbOpenTrigger: 1, caseData: { ...SAMPLE_CASE, id: "C-003" } }));
    expect(screen.queryByTestId("mock-resolution-suggestions")).not.toBeInTheDocument();
    rerender(panelJsx({ kbOpenTrigger: 2, caseData: { ...SAMPLE_CASE, id: "C-003" } }));
    expect(screen.getByTestId("kb-tab-related")).toHaveAttribute("aria-selected", "true");
  });

  it("pre-fills the search input with the case title when no explicit query is given", () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1 }));

    fireEvent.click(screen.getByTestId("kb-tab-articles"));
    const input = screen.getByTestId("input-kb-inline-search") as HTMLInputElement;
    expect(input.value).toBe(SAMPLE_CASE.title);
  });

  it("pre-fills the search input with kbInitialQuery when provided", () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1, kbInitialQuery: "vpn drops" }));

    fireEvent.click(screen.getByTestId("kb-tab-articles"));
    const input = screen.getByTestId("input-kb-inline-search") as HTMLInputElement;
    expect(input.value).toBe("vpn drops");
  });

  it("switches back to Teams mode when openTrigger fires", () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1 }));
    expect(screen.getByTestId("panel-kb-search")).toBeInTheDocument();

    rerender(panelJsx({ kbOpenTrigger: 1, openTrigger: 1 }));

    expect(screen.queryByTestId("panel-kb-search")).not.toBeInTheDocument();
    expect(screen.getByTestId("teams-pane-label")).toHaveTextContent("Teams discussion");
    expect(screen.getByTestId("mock-teams-chat")).toBeInTheDocument();
  });

  it("collapses the pane on a second kbOpenTrigger while KB is open (toggle)", () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1 }));
    expect(screen.getByTestId("panel-kb-search")).toBeInTheDocument();

    rerender(panelJsx({ kbOpenTrigger: 2 }));

    expect(screen.queryByTestId("panel-kb-search")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
  });

  it("collapses and resets to Email context when a Home case-open signal is received", () => {
    const { rerender } = render(panelJsx({ kbOpenTrigger: 1, collapseSignal: 0 }));
    expect(screen.getByTestId("panel-kb-search")).toBeInTheDocument();

    rerender(panelJsx({ kbOpenTrigger: 1, collapseSignal: 1 }));

    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-expand-teams-pane"));
    expect(screen.getByTestId("teams-pane-label")).toHaveTextContent("Email thread");
    expect(screen.getByTestId("button-case-rail-full-thread")).toBeInTheDocument();
  });

  it("opens the email composer when the Email action is chosen", () => {
    const { rerender } = render(panelJsx());
    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
    rerender(panelJsx({ emailOpenTrigger: 1 }));
    expect(screen.getByTestId("teams-pane-label")).toHaveTextContent("Compose email");
  });

  it("re-opens in KB mode from the collapsed rail after a KB toggle-close", () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1 }));
    rerender(panelJsx({ kbOpenTrigger: 2 })); // collapsed
    rerender(panelJsx({ kbOpenTrigger: 3 })); // re-open

    expect(screen.getByTestId("panel-kb-search")).toBeInTheDocument();
  });

  it("Escape collapses the pane while in KB mode", async () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1 }));
    expect(screen.getByTestId("panel-kb-search")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByTestId("panel-kb-search")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
  });

  it("forwards Pin Article clicks to onPinArticle", async () => {
    mockUseSearchKbArticles.mockReturnValue(idleList([SAMPLE_ARTICLE]));
    mockUseListKbArticles.mockReturnValue(idleList([SAMPLE_ARTICLE]));
    const onPinArticle = vi.fn();

    const { rerender } = render(panelJsx({ onPinArticle }));
    rerender(panelJsx({ onPinArticle, kbOpenTrigger: 1 }));

    const pinBtn = await screen.findByTestId("btn-kb-inline-pin-art-1");
    fireEvent.click(pinBtn);

    expect(onPinArticle).toHaveBeenCalledTimes(1);
    expect(onPinArticle.mock.calls[0][0].id).toBe("art-1");
  });

  it("forwards Use This Solution clicks to onUseSolution", async () => {
    mockUseSearchKbArticles.mockReturnValue(idleList([SAMPLE_ARTICLE]));
    mockUseListKbArticles.mockReturnValue(idleList([SAMPLE_ARTICLE]));
    const onUseSolution = vi.fn();

    const { rerender } = render(panelJsx({ onUseSolution }));
    rerender(panelJsx({ onUseSolution, kbOpenTrigger: 1 }));

    const useBtn = await screen.findByTestId("btn-kb-inline-use-art-1");
    fireEvent.click(useBtn);

    expect(onUseSolution).toHaveBeenCalledTimes(1);
    expect(onUseSolution.mock.calls[0][0].id).toBe("art-1");
  });

  it("collapses and resets to the new case's Email context when the agent switches cases", () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1 }));
    expect(screen.getByTestId("panel-kb-search")).toBeInTheDocument();

    // Switch to a different case — the KB context must not carry over
    rerender(panelJsx({ kbOpenTrigger: 1, caseData: { ...SAMPLE_CASE, id: "C-002", title: "VPN drops every 30 minutes" } }));

    expect(screen.queryByTestId("panel-kb-search")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-expand-teams-pane"));
    expect(screen.getByTestId("teams-pane-label")).toHaveTextContent("Email thread");
    expect(screen.getByTestId("button-case-rail-full-thread")).toBeInTheDocument();
  });

  it("shows the KB label on the collapsed rail when collapsed from KB mode", () => {
    const { rerender } = render(panelJsx());
    rerender(panelJsx({ kbOpenTrigger: 1 }));

    fireEvent.click(screen.getByTestId("button-collapse-teams-pane"));

    expect(screen.getByText("Knowledge Base")).toBeInTheDocument();
    expect(screen.getByTestId("button-expand-teams-pane")).toBeInTheDocument();
  });
});
