import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Case } from "../lib/types";
import { HomeScreen } from "./HomeScreen";
import { MyCasesList } from "./MyCasesList";

vi.mock("./HomeCaseTable", () => ({
  HomeCaseTable: ({
    cases,
    testId,
  }: {
    cases: Case[];
    testId: string;
      compact?: boolean;
  }) => (
    <div data-testid={testId}>
      {cases.map(caseData => (
        <span key={caseData.id}>{caseData.title}</span>
      ))}
    </div>
  ),
}));

afterEach(cleanup);

const ownerCase = {
  id: "owned-1",
  title: "Owned by Bobby",
  owner: "Bobby Tait",
  assignedTo: "Sanjay Pathak",
  status: "In Progress",
} as Case;

const assignedCase = {
  ...ownerCase,
  id: "assigned-1",
  title: "Assigned to Bobby",
  owner: "Sanjay Pathak",
  assignedTo: "Bobby Tait",
} as Case;

describe("Owned and Assigned case queues", () => {
  it("uses the signed-in Entra email when CRM assignments store directory emails", () => {
    const emailOwnedCase = { ...ownerCase, owner: "btait@tiniusolsen.com" };
    const emailAssignedCase = { ...assignedCase, assignedTo: "btait@tiniusolsen.com" };

    render(
      <HomeScreen
        cases={[emailOwnedCase, emailAssignedCase]}
        statuses={{}}
        agentName="Bobby Tait"
        agentIdentity="btait@tiniusolsen.com"
        onSelectCase={vi.fn()}
        onNewCase={vi.fn()}
      />,
    );

    expect(screen.getByTestId("home-owned-cases-list")).toHaveTextContent("Owned by Bobby");
    fireEvent.click(screen.getByTestId("home-stat-assigned-cases"));
    expect(screen.getByTestId("home-assigned-cases-list")).toHaveTextContent("Assigned to Bobby");
    fireEvent.click(screen.getByTestId("home-stat-owned-cases"));
    expect(screen.getByTestId("home-owned-cases-list")).toHaveTextContent("Owned by Bobby");
  });

  it("greets the agent with their first name", () => {
    render(
      <HomeScreen
        cases={[]}
        statuses={{}}
        agentName="Millane"
        agentIdentity="michaelmillane@tiniusolsen.com"
        onSelectCase={vi.fn()}
        onNewCase={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Welcome back, Michael" })).toBeInTheDocument();
  });

  it("uses the signed-in Entra email in the My Cases pane", () => {
    const emailOwnedCase = { ...ownerCase, owner: "btait@tiniusolsen.com" };
    const emailAssignedCase = { ...assignedCase, assignedTo: "btait@tiniusolsen.com" };

    render(
      <MyCasesList
        cases={[emailOwnedCase, emailAssignedCase]}
        selectedCaseId={null}
        onSelectCase={vi.fn()}
        agentName="Bobby Tait"
        agentIdentity="btait@tiniusolsen.com"
      />,
    );

    expect(screen.getByTestId("my-cases-list-owned")).toHaveTextContent("Owned by Bobby");
    fireEvent.click(screen.getByTestId("my-cases-tab-assigned"));
    expect(screen.getByTestId("my-cases-list-assigned")).toHaveTextContent("Assigned to Bobby");
    fireEvent.click(screen.getByTestId("my-cases-tab-owned"));
    expect(screen.getByTestId("my-cases-list-owned")).toHaveTextContent("Owned by Bobby");
  });

  it("switches the Home case list between owner and assignee filters", () => {
    render(
      <HomeScreen
        cases={[ownerCase, assignedCase]}
        statuses={{}}
        agentName="btait"
        onSelectCase={vi.fn()}
        onNewCase={vi.fn()}
      />,
    );

    expect(screen.getByRole("tab", { name: /Assigned Cases$/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /My Next Actions$/ })).toBeInTheDocument();
    expect(screen.getByTestId("home-owned-cases-list")).toHaveTextContent("Owned by Bobby");
    expect(screen.getByTestId("home-owned-cases-list")).not.toHaveTextContent("Assigned to Bobby");

    fireEvent.click(screen.getByTestId("home-stat-assigned-cases"));
    expect(screen.getByTestId("home-assigned-cases-list")).toHaveTextContent("Assigned to Bobby");
    expect(screen.getByTestId("home-assigned-cases-list")).not.toHaveTextContent("Owned by Bobby");
  });

  it("switches the My Cases pane between owner and assignee filters", () => {
    render(
      <MyCasesList
        cases={[ownerCase, assignedCase]}
        selectedCaseId={null}
        onSelectCase={vi.fn()}
        agentName="btait"
      />,
    );

    expect(screen.getByTestId("my-cases-list-owned")).toHaveTextContent("Owned by Bobby");
    fireEvent.click(screen.getByTestId("my-cases-tab-assigned"));
    expect(screen.getByTestId("my-cases-list-assigned")).toHaveTextContent("Assigned to Bobby");
    fireEvent.click(screen.getByTestId("my-cases-tab-owned"));
    expect(screen.getByTestId("my-cases-list-owned")).toHaveTextContent("Owned by Bobby");
    expect(screen.getByTestId("my-cases-list-owned")).not.toHaveTextContent("Assigned to Bobby");
  });

  it("collapses My Cases when a Home case-open signal is received", () => {
    localStorage.setItem("techdesk-case-queue-collapsed-v1", "false");
    const props = {
      cases: [ownerCase, assignedCase],
      selectedCaseId: null,
      onSelectCase: vi.fn(),
      agentName: "btait",
    };
    const { rerender } = render(<MyCasesList {...props} collapseSignal={0} />);

    expect(screen.getByTestId("button-collapse-my-cases")).toBeInTheDocument();

    rerender(<MyCasesList {...props} collapseSignal={1} />);

    expect(screen.getByTestId("button-expand-my-cases")).toBeInTheDocument();
  });
});