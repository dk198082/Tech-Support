import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@workspace/case-companion-ui", async importOriginal => ({ ...await importOriginal<object>(), LEGACY_COMMUNICATION_UI: true }));
import type { Case } from "../lib/types";
import { CaseHeader } from "./CaseHeader";
import { CASE_RESPONSIBILITY_PEOPLE } from "../lib/caseResponsibilityPeople";

const mocks = vi.hoisted(() => ({
  directoryUsers: [
    {
      id: "user-1",
      displayName: "Bobby Tait",
      email: "btait@tiniusolsen.com",
      jobTitle: "Support Engineer",
      department: "Support",
    },
  ],
}));

vi.mock("@workspace/api-client-react", () => ({
  getListDirectoryUsersQueryKey: () => ["directory"],
  useListDirectoryUsers: () => ({
    data: mocks.directoryUsers,
    isLoading: false,
    isError: false,
  }),
}));

beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});

const caseData = {
  id: "CASE-1042",
  title: "Machine not powering on",
  status: "In Progress",
  priority: "HIGH",
  customer: "Acme Corp",
  contact: "John Smith",
  assignedTo: "spathak@tiniusolsen.com",
  owner: "michaelmillane@tiniusolsen.com",
  nextActionBy: "2026-08-28T15:30",
  createdAt: "2026-08-19",
  modifiedAt: "2026-08-19",
  slaSecondsRemaining: 3600,
  category: "Hardware",
} as Case;

function renderHeader(overrides: Partial<React.ComponentProps<typeof CaseHeader>> = {}) {
  const props: React.ComponentProps<typeof CaseHeader> = {
    caseData,
    logEntries: [],
    priority: "HIGH",
    status: "In Progress",
    slaSeconds: 3600,
    onPriorityChange: vi.fn(),
    onStatusChange: vi.fn(),
    category: "Hardware",
    onCategoryChange: vi.fn(),
    nextActionBy: "2026-08-28T15:30",
    onNextActionByChange: vi.fn(),
    onResetNextActionBy: vi.fn(),
    onOwnerChange: vi.fn(),
    owner: "michaelmillane@tiniusolsen.com",
    assignedTo: "spathak@tiniusolsen.com",
    onAssignedToChange: vi.fn(),
    externalContacts: [{ name: "John Smith" }],
    crm: { accounts: [], contacts: [], assets: [], serviceLocations: [] },
    onCrmChange: vi.fn(),
    ...overrides,
  };

  render(<CaseHeader {...props} />);
  return props;
}

describe("CaseHeader combined Next Action By control", () => {
  it.each([
    ["btn-reassign", "popover-reassign"],
    ["btn-next-action-assignee", "popover-assigned"],
  ])("keeps %s within a narrow, short viewport and follows page scrolling", (triggerId, panelId) => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 280 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 360 });
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(500);
    let bottom = 340;
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
      x: 220, y: bottom - 24, top: bottom - 24, bottom, left: 220, right: 300,
      width: 80, height: 24, toJSON: () => ({}),
    }));
    try {
      renderHeader();
      fireEvent.click(screen.getByTestId(triggerId));
      const panel = screen.getByTestId(panelId);
      expect(panel.style.width).toBe("264px");
      expect(panel.style.left).toBe("8px");
      expect(panel.style.top).toBe("8px");
      expect(panel.style.maxHeight).toBe("344px");
      expect(panel.className).toContain("overflow-y-auto");
      expect(panel.className).toContain("overscroll-contain");
      expect(within(panel).getAllByRole("textbox")[0]).toHaveFocus();
      // Once there is room, the popup follows its trigger after container scroll.
      height.mockReturnValue(150);
      bottom = 80;
      fireEvent.scroll(window);
      expect(panel.style.top).toBe("88px");
      bottom = 120;
      fireEvent.scroll(within(panel).getAllByRole("textbox")[0]);
      expect(panel.style.top).toBe("88px");
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByTestId(panelId)).not.toBeInTheDocument();
      expect(screen.getByTestId(triggerId)).toHaveFocus();
    } finally {
      height.mockRestore();
      rect.mockRestore();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    }
  });

  it("keeps only one assignment picker open at a time", () => {
    renderHeader();
    fireEvent.click(screen.getByTestId("btn-reassign"));
    expect(screen.getByTestId("popover-reassign")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("btn-next-action-assignee"));
    expect(screen.queryByTestId("popover-reassign")).not.toBeInTheDocument();
    expect(screen.getByTestId("popover-assigned")).toBeInTheDocument();
  });

  it("displays the New stage title while preserving its stored status identifier", () => {
    const props = renderHeader();
    fireEvent.click(within(screen.getByTestId("card-stage")).getByRole("button"));
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(props.onStatusChange).toHaveBeenCalledWith("New/Unassigned");
    expect(screen.queryByText("New/Unassigned")).not.toBeInTheDocument();
  });

  it("labels Stage and Assigned To and keeps Target last in the controls row", () => {
    renderHeader();

    expect(screen.getByTestId("card-stage")).toHaveTextContent("Stage");
    expect(screen.getByTestId("card-assigned-to")).toHaveTextContent("Assigned To");
    expect(screen.queryByText("Lifecycle")).not.toBeInTheDocument();
    expect(screen.queryByText("Owner / Assigned To")).not.toBeInTheDocument();
    const cards = Array.from(screen.getByTestId("card-target").parentElement!.children);
    expect(cards.map(card => card.getAttribute("data-testid")).filter(Boolean)).toEqual([
      "card-stage", "card-category", "card-assigned-to", "card-next-action", "card-target",
    ]);
    expect(cards.at(-1)).toBe(screen.getByTestId("card-target"));
  });

  it("renders a compact read-only journey without duplicate SLA or placeholder text", () => {
    renderHeader();

    expect(screen.queryByText("Case Journey/Stage")).not.toBeInTheDocument();
    const newLabel = screen.getByText("New");
    const newBar = screen.getByTestId("stepper-step-new-unassigned");
    const newTimestamp = screen.getByTestId("stepper-time-new-unassigned");
    expect(newBar.compareDocumentPosition(newLabel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(newBar.compareDocumentPosition(newTimestamp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(newBar.tagName).toBe("DIV");
    expect(newBar).toHaveAttribute("aria-label", "New, completed");
    expect(screen.queryByText(/^Target /)).not.toBeInTheDocument();
    expect(screen.queryByText("Not started")).not.toBeInTheDocument();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
  });

  it("shows a formatted timestamp for every completed stage with recorded history", () => {
    renderHeader({
      caseData: {
        ...caseData,
        status: "Pending Resolution",
        createdAt: "2026-08-13T20:43:00.000Z",
        solutionIdentifiedAt: "2026-08-16T14:10:00.000Z",
        resolvedAt: "2026-08-17T09:25:00.000Z",
      },
      status: "Pending Resolution",
      logEntries: [
        {
          type: "status_change",
          timestamp: "2026-08-15T11:30:00.000Z",
          description: "Status changed to In Progress.",
        },
      ],
    });

    expect(screen.getByTestId("stepper-time-new-unassigned")).toHaveTextContent(/Aug 13/);
    expect(screen.getByTestId("stepper-time-in-progress")).toHaveTextContent(/Aug 15/);
    expect(screen.getByTestId("stepper-time-solution-identified")).toHaveTextContent(/Aug 16/);
    expect(screen.getByTestId("stepper-time-pending-resolution")).toHaveTextContent(/Aug 17/);
  });

  it("uses the current record timestamp when the current stage has no history entry", () => {
    renderHeader({
      caseData: {
        ...caseData,
        status: "In Progress",
        modifiedAt: "Aug 19, 2026 04:12 PM",
      },
      status: "In Progress",
    });

    expect(screen.getByTestId("stepper-time-in-progress")).toHaveTextContent("Aug 19 · 4:12 PM");
  });

  it("shows Case Details directly below the case title instead of the customer/updated subtitle", () => {
    renderHeader();

    expect(screen.getByTestId("text-case-id")).toHaveClass("text-[14px]");
    const title = screen.getByTestId("text-case-title");
    const details = screen.getByTestId("case-header-details");
    const stage = screen.getByTestId("card-stage");
    expect(title.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(details.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("btn-toggle-case-details")).not.toBeInTheDocument();
    expect(screen.queryByText(/updated Aug 19/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Case details", { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Customer" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Equipment" })).not.toBeInTheDocument();
    expect(screen.getByTestId("text-crm-account")).toBeInTheDocument();
    expect(screen.getByTestId("text-crm-contact")).toBeInTheDocument();
    expect(screen.getByTestId("text-crm-asset")).toBeInTheDocument();
    expect(screen.queryByText("Create Date")).not.toBeInTheDocument();
  });

  it("puts the editable Category between Priority and Target, with Target as the only SLA box title", () => {
    const props = renderHeader();
    const priority = screen.getByTestId("btn-priority");
    const category = screen.getByTestId("card-category");
    const target = screen.getByTestId("card-target");
    expect(priority.compareDocumentPosition(category) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(category.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByTestId("case-header-details")).queryByTestId("select-category")).not.toBeInTheDocument();
    expect(within(category).getByTestId("select-category")).toHaveTextContent("Hardware");
    expect(within(target).getByText("Target")).toBeInTheDocument();
    expect(screen.getAllByText("Target")).toHaveLength(1);
    expect(screen.queryByText("SLA remaining")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("select-category"));
    fireEvent.click(screen.getByTestId("select-category-option-software"));
    expect(props.onCategoryChange).toHaveBeenCalledWith("Software");
  });

  it("opens the current CRM account from the Customer field", () => {
    const onOpenCustomerRecord = vi.fn();
    renderHeader({
      caseData: { ...caseData, accountId: "account-1" },
      crm: {
        accounts: [{ id: "account-1", name: "Acme Corp" }],
        contacts: [],
        assets: [],
        serviceLocations: [],
      },
      onOpenCustomerRecord,
    });

    const openCustomerRecordButton = screen.getByTestId("button-open-customer-record");
    expect(openCustomerRecordButton).toHaveTextContent("View record");
    fireEvent.click(openCustomerRecordButton);
    expect(onOpenCustomerRecord).toHaveBeenCalledWith("account-1");
  });

  it("keeps the four case action buttons connected to their existing handlers without a Files button", () => {
    const onOpenEmailPane = vi.fn();
    const onOpenTeamsPane = vi.fn();
    const onFindInKb = vi.fn();
    const onOpenResolution = vi.fn();
    renderHeader({ onOpenEmailPane, onOpenTeamsPane, onFindInKb, onOpenResolution });
    fireEvent.click(screen.getByTestId("case-action-email"));
    fireEvent.click(screen.getByTestId("case-action-teams"));
    fireEvent.click(screen.getByTestId("case-action-kb"));
    fireEvent.click(screen.getByTestId("case-action-resolve"));
    expect(screen.queryByTestId("case-action-files")).not.toBeInTheDocument();
    expect(onOpenEmailPane).toHaveBeenCalledOnce();
    expect(onOpenTeamsPane).toHaveBeenCalledOnce();
    expect(onFindInKb).toHaveBeenCalledOnce();
    expect(onOpenResolution).toHaveBeenCalledOnce();
  });

  it("shows one combined person/date control without the old Case Owner or Who/What labels", () => {
    renderHeader();

    const nextActionLabel = screen.getByText("Next Action By");
    const targetGroup = screen.getByTestId("sla-pill-group");
    expect(nextActionLabel.compareDocumentPosition(targetGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const assignee = screen.getByTestId("btn-next-action-assignee");
    const dueDate = screen.getByTestId("input-next-action");
    expect(assignee).toHaveTextContent("Sanjay Pathak");
    expect(dueDate).toHaveValue("2026-08-28T15:30");
    expect(dueDate).toHaveClass("w-[160px]");
    expect(dueDate).not.toHaveClass("flex-1");
    expect(assignee.parentElement).toBe(screen.getByTestId("next-action-controls"));
    expect(dueDate.parentElement).toBe(assignee.parentElement);
    expect(screen.getByText("Assigned To")).toBeInTheDocument();
    expect(screen.queryByText("Case Owner")).not.toBeInTheDocument();
    expect(screen.queryByText("Who:")).not.toBeInTheDocument();
    expect(screen.queryByText("What:")).not.toBeInTheDocument();
  });

  it("persists the selected internal person using their directory email", () => {
    const props = renderHeader();

    fireEvent.click(screen.getByTestId("btn-next-action-assignee"));
    fireEvent.click(screen.getByRole("button", { name: /Bushey, Brian/ }));
    fireEvent.click(screen.getByTestId("btn-confirm-assigned"));

    expect(props.onAssignedToChange).toHaveBeenCalledWith("bbushey@tiniusolsen.com");
  });

  it("limits both internal responsibility lists to the nine approved people", () => {
    const props = renderHeader();
    fireEvent.click(screen.getByTestId("btn-reassign"));
    expect(screen.getAllByTestId(/^agent-option-/)).toHaveLength(9);
    for (const person of CASE_RESPONSIBILITY_PEOPLE) {
      expect(within(screen.getByTestId("popover-reassign")).getByRole("button", { name: `${person.name} ${person.email}` })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /Bobby Tait/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Neale Apsey/ }));
    fireEvent.click(screen.getByTestId("btn-confirm-reassign"));
    expect(props.onOwnerChange).toHaveBeenCalledWith("neale.apsey@tiniusolsen.co.uk");

    fireEvent.click(screen.getByTestId("btn-next-action-assignee"));
    expect(screen.getAllByTestId(/^next-action-internal-/)).toHaveLength(9);
    expect(screen.queryByRole("button", { name: /Bobby Tait/ })).not.toBeInTheDocument();
  });

  it("searches the approved users by name or email without adding directory users", () => {
    renderHeader();
    fireEvent.click(screen.getByTestId("btn-next-action-assignee"));
    fireEvent.change(screen.getByTestId("input-assigned-search"), { target: { value: "Paul.Codd@" } });
    expect(screen.getAllByTestId(/^next-action-internal-/)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Paul Codd/ })).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-assigned-search"), { target: { value: "Bobby" } });
    expect(screen.queryAllByTestId(/^next-action-internal-/)).toHaveLength(0);
  });

  it("places an editable Customer section first, followed by Internal and other External contacts", () => {
    const props = renderHeader({ externalContacts: [{ name: "John Smith" }, { name: "Other Customer Contact" }] });
    fireEvent.click(screen.getByTestId("btn-next-action-assignee"));
    const popover = screen.getByTestId("popover-assigned");
    const customer = within(popover).getByText("Customer");
    const internal = within(popover).getByText("Internal");
    const external = within(popover).getByText("External");
    expect(customer.compareDocumentPosition(internal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(internal.compareDocumentPosition(external) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(popover).getAllByRole("button", { name: "John Smith" })).toHaveLength(1);
    expect(screen.getByLabelText("Customer contact name")).toHaveValue("John Smith");
    fireEvent.change(screen.getByLabelText("Customer contact name"), { target: { value: "  Updated Contact  " } });
    fireEvent.click(screen.getByTestId("btn-confirm-assigned"));
    expect(props.onAssignedToChange).toHaveBeenCalledWith("Updated Contact");
    expect(props.onCrmChange).not.toHaveBeenCalled();
    expect(props.onOwnerChange).not.toHaveBeenCalled();
  });

  it("uses the linked CRM contact for the Customer option and prevents an empty selection", () => {
    const props = renderHeader({
      caseData: { ...caseData, contactId: "contact-1" },
      crm: { accounts: [], assets: [], serviceLocations: [], contacts: [{ id: "contact-1", name: "Linked Contact", accountId: "account-1", phone: "" }] },
    });
    fireEvent.click(screen.getByTestId("btn-next-action-assignee"));
    expect(screen.getByLabelText("Customer contact name")).toHaveValue("Linked Contact");
    fireEvent.click(screen.getByTestId("next-action-customer-option"));
    fireEvent.click(screen.getByTestId("btn-confirm-assigned"));
    expect(props.onAssignedToChange).toHaveBeenCalledWith("Linked Contact");
    fireEvent.click(screen.getByTestId("btn-next-action-assignee"));
    fireEvent.change(screen.getByLabelText("Customer contact name"), { target: { value: "   " } });
    expect(screen.getByTestId("btn-confirm-assigned")).toBeDisabled();
  });

  it("restores a previously edited customer next-action name without changing the CRM contact", () => {
    renderHeader({ assignedTo: "Updated Contact" });
    fireEvent.click(screen.getByTestId("btn-next-action-assignee"));
    expect(screen.getByLabelText("Customer contact name")).toHaveValue("Updated Contact");
  });

  it("keeps manual date editing and reset behavior", () => {
    const props = renderHeader({ nextActionByIsManual: true });

    fireEvent.change(screen.getByTestId("input-next-action"), {
      target: { value: "2026-08-29T09:45" },
    });
    fireEvent.click(screen.getByRole("button", { name: /reset/i }));

    expect(props.onNextActionByChange).toHaveBeenCalledWith("2026-08-29T09:45");
    expect(props.onResetNextActionBy).toHaveBeenCalledTimes(1);
  });

  it("keeps the case journey visible without a collapse control", () => {
    renderHeader();

    expect(screen.getByRole("region", { name: "Case Journey" })).toBeInTheDocument();
    expect(screen.getByTestId("stepper-step-new-unassigned")).toBeInTheDocument();
    expect(screen.queryByTestId("btn-toggle-journey")).not.toBeInTheDocument();
  });
});