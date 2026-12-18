import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Case, Status } from "../lib/types";
import { HomeCaseTable } from "./HomeCaseTable";

afterEach(cleanup);

const laterCase = {
  id: "CASE-200",
  customer: "Later Customer",
  priority: "HIGH",
  owner: "Bobby Tait",
  assignedTo: "Sanjay Pathak",
  nextActionBy: "2026-08-20T12:00:00.000Z",
  status: "In Progress",
  slaSecondsRemaining: 3600,
} as Case;

const earlierCase = {
  ...laterCase,
  id: "CASE-100",
  customer: "Earlier Customer",
  nextActionBy: "2026-08-19T12:00:00.000Z",
} as Case;

describe("HomeCaseTable compact mode", () => {
  it("shows friendly directory names instead of stored email identifiers", () => {
    render(
      <HomeCaseTable
        cases={[{
          ...laterCase,
          owner: "michaelmillane@tiniusolsen.com",
          assignedTo: "michaelmillane@tiniusolsen.com",
        }]}
        liveStatus={(caseData: Case): Status => caseData.status}
        onSelectCase={vi.fn()}
        testId="compact-case-table"
        compact
        emptyMessage="No cases"
      />,
    );

    const table = screen.getByTestId("compact-case-table");
    expect(within(table).getAllByText("Michael Millane")).toHaveLength(2);
    expect(within(table).queryByText("michaelmillane@tiniusolsen.com")).not.toBeInTheDocument();
  });

  it("renders only the wrapping My Cases columns without filters", () => {
    render(
      <HomeCaseTable
        cases={[laterCase, earlierCase]}
        liveStatus={(caseData: Case): Status => caseData.status}
        onSelectCase={vi.fn()}
        testId="compact-case-table"
        compact
        emptyMessage="No cases"
      />,
    );

    const table = screen.getByTestId("compact-case-table");
    expect(within(table).getAllByText("Assigned To")).toHaveLength(2);
    expect(within(table).queryByText("Owner")).not.toBeInTheDocument();
    expect(within(table).getAllByText("Priority")).toHaveLength(2);
    expect(within(table).getAllByText("Current Stage")).toHaveLength(2);
    expect(within(table).getAllByText("HIGH")).toHaveLength(2);
    expect(within(table).getAllByText("Next Action By")).toHaveLength(2);
    expect(within(table).getAllByText("Next Action Due")).toHaveLength(2);
    expect(within(table).getAllByText("Target")).toHaveLength(2);
    expect(within(table).queryByRole("columnheader")).toBeNull();
    expect(within(table).getByText("CASE-100")).toBeInTheDocument();
    expect(within(table).getByText("Earlier Customer")).toBeInTheDocument();
    expect(within(table).queryByTestId("home-filter-id")).toBeNull();
    expect(within(table).queryByTestId("home-filter-customer")).toBeNull();

    const rows = within(table).getAllByTestId(/^home-row-/);
    expect(rows[0]).toHaveTextContent("CASE-100");
    expect(rows[1]).toHaveTextContent("CASE-200");
  });

  it("uses Priority descending before Next Action Due ascending", () => {
    const criticalLater = {
      ...laterCase,
      id: "CASE-300",
      priority: "CRITICAL",
      nextActionBy: "2026-08-20T12:00:00.000Z",
    } as Case;
    const highEarlier = {
      ...earlierCase,
      id: "CASE-400",
      priority: "HIGH",
      nextActionBy: "2026-08-19T12:00:00.000Z",
    } as Case;

    render(
      <HomeCaseTable
        cases={[highEarlier, criticalLater]}
        liveStatus={(caseData: Case): Status => caseData.status}
        onSelectCase={vi.fn()}
        testId="compact-case-table"
        compact
        emptyMessage="No cases"
      />,
    );

    const rows = within(screen.getByTestId("compact-case-table")).getAllByTestId(/^home-row-/);
    expect(rows[0]).toHaveTextContent("CASE-300");
    expect(rows[1]).toHaveTextContent("CASE-400");
  });
});