/**
 * NavBar compact-navigation tests
 *
 * The Live badge buttons (Email LIVE, Teams LIVE, KB LIVE, CRM LIVE/DEMO)
 * have been removed. On smaller screens, case actions remain in compact navigation.
 *
 * These tests verify:
 *  - Each button is rendered unconditionally (no caseData guard)
 *  - Clicking Email/Teams/KB/Resolve fires the correct callback
 *  - The Resolve button carries its green styling
 *  - The removed LIVE/DEMO indicators are no longer present
 */

import { describe, it, expect, vi } from "vitest";
vi.mock("@workspace/case-companion-ui", async importOriginal => ({ ...await importOriginal<object>(), LEGACY_COMMUNICATION_UI: true }));
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NavBar } from "./NavBar";

function openCaseActions() {
  fireEvent.click(screen.getByTestId("button-compact-navigation"));
}

// ---------------------------------------------------------------------------
// Presence — buttons are always rendered
// ---------------------------------------------------------------------------

describe("NavBar action bar — buttons always present", () => {
  it("renders the Email action button", () => {
    render(<NavBar hasOpenCase />);
    openCaseActions();
    expect(screen.getByTestId("button-compact-nav-email")).toBeInTheDocument();
  });

  it("renders the Teams action button", () => {
    render(<NavBar hasOpenCase />);
    openCaseActions();
    expect(screen.getByTestId("button-compact-nav-teams")).toBeInTheDocument();
  });

  it("renders the Call action button", () => {
    render(<NavBar hasOpenCase />);
    openCaseActions();
    expect(screen.getByTestId("button-compact-nav-call")).toBeInTheDocument();
  });

  it("renders the Knowledge Base action button", () => {
    render(<NavBar hasOpenCase />);
    openCaseActions();
    expect(screen.getByTestId("button-compact-nav-knowledge-base")).toBeInTheDocument();
  });

  it("renders the Resolve action button", () => {
    render(<NavBar hasOpenCase />);
    openCaseActions();
    expect(screen.getByTestId("button-compact-nav-resolve")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Callback wiring
// ---------------------------------------------------------------------------

describe("NavBar action bar — callback wiring", () => {
  it("calls onReplyEmail when the Email button is clicked", () => {
    const onReplyEmail = vi.fn();
    render(<NavBar hasOpenCase onReplyEmail={onReplyEmail} />);
    openCaseActions();
    fireEvent.click(screen.getByTestId("button-compact-nav-email"));
    expect(onReplyEmail).toHaveBeenCalledTimes(1);
  });

  it("calls onTeamsChat when the Teams button is clicked", () => {
    const onTeamsChat = vi.fn();
    render(<NavBar hasOpenCase onTeamsChat={onTeamsChat} />);
    openCaseActions();
    fireEvent.click(screen.getByTestId("button-compact-nav-teams"));
    expect(onTeamsChat).toHaveBeenCalledTimes(1);
  });

  it("calls onFindInKb when the Knowledge Base button is clicked", () => {
    const onFindInKb = vi.fn();
    render(<NavBar hasOpenCase onFindInKb={onFindInKb} />);
    openCaseActions();
    fireEvent.click(screen.getByTestId("button-compact-nav-knowledge-base"));
    expect(onFindInKb).toHaveBeenCalledTimes(1);
  });

  it("calls onResolveClick when the Resolve button is clicked", () => {
    const onResolveClick = vi.fn();
    render(<NavBar hasOpenCase onResolveClick={onResolveClick} />);
    openCaseActions();
    fireEvent.click(screen.getByTestId("button-compact-nav-resolve"));
    expect(onResolveClick).toHaveBeenCalledTimes(1);
  });

  it("does not throw when callbacks are not provided and buttons are clicked", () => {
    render(<NavBar hasOpenCase />);
    expect(() => {
      openCaseActions();
      fireEvent.click(screen.getByTestId("button-compact-nav-email"));
      openCaseActions();
      fireEvent.click(screen.getByTestId("button-compact-nav-teams"));
      openCaseActions();
      fireEvent.click(screen.getByTestId("button-compact-nav-knowledge-base"));
      openCaseActions();
      fireEvent.click(screen.getByTestId("button-compact-nav-resolve"));
    }).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Styling
// ---------------------------------------------------------------------------

describe("NavBar action bar — Resolve button styling", () => {
  it("Resolve button carries green background class", () => {
    render(<NavBar hasOpenCase />);
    openCaseActions();
    const btn = screen.getByTestId("button-compact-nav-resolve");
    expect(btn.className).toMatch(/34C759|28a745|green/);
  });

  it("Email button does not carry the green resolve class", () => {
    render(<NavBar hasOpenCase />);
    openCaseActions();
    const btn = screen.getByTestId("button-compact-nav-email");
    expect(btn.className).not.toMatch(/34C759/);
  });
});

// ---------------------------------------------------------------------------
// Removed indicators — LIVE/DEMO badges must no longer appear
// ---------------------------------------------------------------------------

describe("NavBar — removed Live badge indicators", () => {
  it("does not render a badge-crm-source element", () => {
    render(<NavBar />);
    expect(screen.queryByTestId("badge-crm-source")).toBeNull();
  });

  it("does not render a crm-status-indicator element", () => {
    render(<NavBar />);
    expect(screen.queryByTestId("crm-status-indicator")).toBeNull();
  });

  it("does not render a badge-graph-email-status element", () => {
    render(<NavBar />);
    expect(screen.queryByTestId("badge-graph-email-status")).toBeNull();
  });

  it("does not render a badge-graph-teams-status element", () => {
    render(<NavBar />);
    expect(screen.queryByTestId("badge-graph-teams-status")).toBeNull();
  });

  it("does not render a badge-graph-sharepoint-status element", () => {
    render(<NavBar />);
    expect(screen.queryByTestId("badge-graph-sharepoint-status")).toBeNull();
  });

  it("does not display any LIVE text in the banner", () => {
    render(<NavBar />);
    // "LIVE" should not appear anywhere as a badge label
    const nav = document.querySelector("nav");
    // Buttons have text (Email, Teams, etc.) but none should have " LIVE" suffix
    const allText = nav?.textContent ?? "";
    expect(allText).not.toMatch(/\bLIVE\b/);
  });

  it("does not display any DEMO text in the banner", () => {
    render(<NavBar />);
    const nav = document.querySelector("nav");
    expect(nav?.textContent).not.toMatch(/\bDEMO\b/);
  });
});

describe("NavBar — top-level tab state", () => {
  it("renders the TechDesk brand as a non-clickable icon area", () => {
    render(<NavBar />);
    const brand = screen.getByLabelText("TechDesk");
    expect(brand.tagName).toBe("DIV");
    expect(brand.closest("a")).toBeNull();
  });

  it("highlights the active support inbox tab", () => {
    render(
      <NavBar
        onOpenTriage={vi.fn()}
        onOpenPersonalInbox={vi.fn()}
        isTriageInbox
        triagePendingCount={8}
        personalInboxUnreadCount={6}
      />,
    );

    expect(screen.getByTestId("button-nav-tech-support-inbox").className).toContain("bg-white/20");
    expect(screen.getByTestId("button-nav-personal-email-inbox").className).not.toContain("bg-white/20");
    expect(screen.getByTestId("button-nav-tech-support-inbox").className).toContain("whitespace-nowrap");
    expect(screen.getByTestId("button-nav-tech-support-inbox").className).toContain("shrink-0");
  });

  it("highlights the active personal inbox tab", () => {
    render(
      <NavBar
        onOpenTriage={vi.fn()}
        onOpenPersonalInbox={vi.fn()}
        isPersonalInbox
        triagePendingCount={8}
        personalInboxUnreadCount={6}
      />,
    );

    expect(screen.getByTestId("button-nav-personal-email-inbox").className).toContain("bg-white/20");
    expect(screen.getByTestId("button-nav-tech-support-inbox").className).not.toContain("bg-white/20");
    expect(screen.getByTestId("button-nav-personal-email-inbox").className).toContain("whitespace-nowrap");
    expect(screen.getByTestId("button-nav-personal-email-inbox").className).toContain("shrink-0");
  });

  it("distinguishes support pending triage from personal Outlook unread mail", () => {
    render(
      <NavBar
        onOpenTriage={vi.fn()}
        onOpenPersonalInbox={vi.fn()}
        triagePendingCount={8}
        personalInboxUnreadCount={6}
      />,
    );

    expect(screen.getByTestId("badge-support-pending-triage")).toHaveTextContent("8 pending");
    expect(screen.getByTestId("badge-support-pending-triage")).toHaveAttribute(
      "title",
      "8 emails awaiting a Create Case or Reject decision",
    );
    expect(screen.getByTestId("badge-personal-inbox-unread")).toHaveTextContent("6");
    expect(screen.getByTestId("badge-personal-inbox-unread")).toHaveAttribute(
      "aria-label",
      "6 unread messages in Outlook Inbox",
    );
  });

  it("hides the personal Outlook unread badge when there are no unread messages", () => {
    render(
      <NavBar
        onOpenPersonalInbox={vi.fn()}
        personalInboxUnreadCount={0}
      />,
    );

    expect(screen.queryByTestId("badge-personal-inbox-unread")).not.toBeInTheDocument();
  });

  it("places Customer Lookup after the inboxes and highlights it when active", () => {
    const onOpenAccountsReport = vi.fn();
    render(
      <NavBar
        onOpenTriage={vi.fn()}
        onOpenPersonalInbox={vi.fn()}
        onOpenAccountsReport={onOpenAccountsReport}
        isAccountsReport
      />,
    );

    const supportInbox = screen.getByTestId("button-nav-tech-support-inbox");
    const personalInbox = screen.getByTestId("button-nav-personal-email-inbox");
    const accounts = screen.getByTestId("button-nav-customer-accounts");
    expect(supportInbox.compareDocumentPosition(personalInbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(personalInbox.compareDocumentPosition(accounts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(accounts.className).toContain("bg-white/20");
    expect(accounts).toHaveTextContent("Customer Lookup");

    fireEvent.click(accounts);
    expect(onOpenAccountsReport).toHaveBeenCalledOnce();
  });

  it("keeps navigation clipped while allowing overlay panels to extend below the top bar", () => {
    render(<NavBar isHome />);

    const nav = document.querySelector("nav");
    expect(nav?.className).toContain("h-[56px]");
    expect(nav?.className).toContain("overflow-visible");
    expect(nav?.className).toContain("z-[10000]");
    expect(nav?.className).not.toContain("overflow-x-auto");
    expect(nav?.firstElementChild?.className).toContain("overflow-hidden");
    expect(screen.queryByTestId("button-compact-actions")).not.toBeInTheDocument();
  });

  it("keeps the account menu above full-page inbox panes so logout stays reachable", () => {
    const onLogout = vi.fn();
    render(<NavBar onLogout={onLogout} onOpenQuickStepsSettings={vi.fn()} />);

    fireEvent.click(screen.getByTestId("button-user-profile"));
    const menu = screen.getByTestId("user-profile-menu");
    expect(menu.className).toContain("z-[10010]");
    expect(screen.getByTestId("button-logout")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("button-logout"));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("keeps the profile menu open after clicking the user name until an action is selected", () => {
    const onQuickSteps = vi.fn();
    render(<NavBar onLogout={vi.fn()} onOpenQuickStepsSettings={onQuickSteps} />);

    fireEvent.click(screen.getByTestId("button-user-profile"));
    expect(screen.getByTestId("user-profile-menu")).toBeInTheDocument();
    expect(screen.getByText("Quick Steps Settings")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Quick Steps Settings"));
    expect(onQuickSteps).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("user-profile-menu")).not.toBeInTheDocument();
  });

  it("closes the profile menu on Escape and outside click", async () => {
    const user = userEvent.setup();
    render(<NavBar onLogout={vi.fn()} />);

    await user.click(screen.getByTestId("button-user-profile"));
    expect(screen.getByTestId("user-profile-menu")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("user-profile-menu")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("button-user-profile"));
    expect(screen.getByTestId("user-profile-menu")).toBeInTheDocument();
    await user.click(document.body);
    expect(screen.queryByTestId("user-profile-menu")).not.toBeInTheDocument();
  });

  it("does not duplicate case actions in the desktop top bar", () => {
    render(<NavBar hasOpenCase />);
    expect(screen.queryByTestId("button-compact-actions")).not.toBeInTheDocument();
    expect(screen.queryByTestId("compact-actions-menu")).not.toBeInTheDocument();
  });

  it("uses the same larger font size for every desktop top-bar selection", () => {
    render(
      <NavBar
        onGoHome={vi.fn()}
        onOpenTriage={vi.fn()}
        onOpenPersonalInbox={vi.fn()}
        onToggleDashboard={vi.fn()}
        hasOpenCase
      />,
    );

    expect(screen.getByTestId("button-nav-home").className).toContain("text-sm");
    expect(screen.getByTestId("button-nav-tech-support-inbox").className).toContain("text-sm");
    expect(screen.getByTestId("button-nav-personal-email-inbox").className).toContain("text-sm");
    expect(screen.getByTestId("link-dashboard").className).toContain("text-sm");
  });

  it("provides every navigation destination through the compact tab menu", () => {
    const onOpenTriage = vi.fn();
    const onOpenPersonalInbox = vi.fn();
    const onToggleDashboard = vi.fn();
    render(
      <NavBar
        onGoHome={vi.fn()}
        onOpenTriage={onOpenTriage}
        onOpenPersonalInbox={onOpenPersonalInbox}
        onToggleDashboard={onToggleDashboard}
        isTriageInbox
        hasOpenCase
      />,
    );

    const compactNav = screen.getByTestId("button-compact-navigation");
    expect(compactNav.className).toContain("xl:hidden");
    expect(compactNav).toHaveAttribute("aria-label", expect.stringContaining("Tech Support Inbox"));

    fireEvent.click(compactNav);
    fireEvent.click(screen.getByTestId("button-compact-nav-personal-email-inbox"));
    expect(onOpenPersonalInbox).toHaveBeenCalledTimes(1);

    fireEvent.click(compactNav);
    fireEvent.click(screen.getByTestId("button-compact-nav-dashboard"));
    expect(onToggleDashboard).toHaveBeenCalledTimes(1);
    expect(onOpenTriage).not.toHaveBeenCalled();

    fireEvent.click(compactNav);
    fireEvent.click(screen.getByTestId("button-compact-nav-email"));
  });
});
