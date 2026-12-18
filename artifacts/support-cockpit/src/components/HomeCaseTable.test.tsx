import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Case } from "../lib/types";
import { HomeCaseTable } from "./HomeCaseTable";

function makeCase(
  id: string,
  priority: Case["priority"],
  nextActionBy: string,
  slaSecondsRemaining: number,
): Case {
  return {
    id,
    title: id,
    accountId: `${id}-account`,
    contactId: null,
    assetId: null,
    priority,
    status: "In Progress",
    slaSecondsRemaining,
    description: "",
    category: "Technical Support",
    owner: "owner@example.com",
    assignedTo: "btait@tiniusolsen.com",
    nextActionBy,
    createdAt: "2026-08-26T00:00:00.000Z",
    modifiedAt: "2026-08-26T00:00:00.000Z",
    aiSummary: "",
    customer: "Customer",
    contact: "",
    phone: "",
    asset: "N/A",
    serialNumber: "N/A",
  };
}

describe("HomeCaseTable default sort", () => {
  it("shows Case #, Customer, Contact, Stage, Priority, and Category in order with usable category filtering", () => {
    const firstCase = { ...makeCase("CASE-ONE", "HIGH", "", 300), contact: "Jane Doe", category: "Hardware" };
    const secondCase = { ...makeCase("CASE-TWO", "LOW", "", 300), category: "Software" };
    render(
      <HomeCaseTable
        cases={[firstCase, secondCase]}
        liveStatus={caseRecord => caseRecord.status}
        onSelectCase={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("columnheader").slice(0, 6).map(header => within(header).getByRole("button").textContent)).toEqual([
      "Case #", "Customer", "Contact", "Stage", "Priority", "Category",
    ]);
    const cells = within(screen.getByTestId("home-row-CASE-ONE")).getAllByRole("cell");
    expect(cells.slice(0, 6).map(cell => cell.textContent)).toEqual([
      "CASE-ONE", "Customer", "Jane Doe", "In Progress", "HIGH", "Hardware",
    ]);

    fireEvent.change(screen.getByTestId("home-filter-category"), { target: { value: "soft" } });
    expect(screen.queryByTestId("home-row-CASE-ONE")).not.toBeInTheDocument();
    expect(screen.getByTestId("home-row-CASE-TWO")).toHaveTextContent("Software");
  });

  it("sorts by priority descending, then Next Action Due ascending", () => {
    render(
      <HomeCaseTable
        cases={[
          makeCase("CASE-HIGH", "HIGH", "2026-08-26T08:00:00.000Z", 300),
          makeCase("CASE-CRITICAL-LATE", "CRITICAL", "2026-08-26T12:00:00.000Z", 2400),
          makeCase("CASE-LOW", "LOW", "2026-08-26T01:00:00.000Z", 60),
          makeCase("CASE-CRITICAL-SOON", "CRITICAL", "2026-08-26T02:00:00.000Z", 120),
        ]}
        liveStatus={caseRecord => caseRecord.status}
        onSelectCase={vi.fn()}
      />,
    );

    expect(screen.getAllByTestId(/^home-row-/).map(row => row.getAttribute("data-testid"))).toEqual([
      "home-row-CASE-CRITICAL-SOON",
      "home-row-CASE-CRITICAL-LATE",
      "home-row-CASE-HIGH",
      "home-row-CASE-LOW",
    ]);
  });

  it("labels the date column as Next Action Due and shows the responsible person as Next Action By", () => {
    render(
      <HomeCaseTable
        cases={[makeCase("CASE-PERSON", "HIGH", "2026-08-26T08:00:00.000Z", 300)]}
        liveStatus={caseRecord => caseRecord.status}
        onSelectCase={vi.fn()}
      />,
    );

    expect(screen.getByRole("columnheader", { name: /Next Action Due/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Next Action By/ })).toBeInTheDocument();
    const headers = screen.getAllByRole("columnheader").map(header => header.textContent ?? "");
    const assignedToIndex = headers.findIndex(header => header.includes("Assigned To"));
    const nextActionByIndex = headers.findIndex(header => header.includes("Next Action By"));
    const nextActionDueIndex = headers.findIndex(header => header.includes("Next Action Due"));
    expect(assignedToIndex).toBeLessThan(nextActionByIndex);
    expect(nextActionByIndex).toBeLessThan(nextActionDueIndex);
    expect(screen.getByTestId("home-row-CASE-PERSON")).toHaveTextContent("Bobby Tait");
  });

  it("immediately reorders when a case priority changes", () => {
    const highCase = makeCase("CASE-HIGH", "HIGH", "2026-08-26T08:00:00.000Z", 300);
    const mediumCase = makeCase("CASE-CHANGED", "MEDIUM", "2026-08-26T02:00:00.000Z", 120);
    const { rerender } = render(
      <HomeCaseTable
        cases={[highCase, mediumCase]}
        liveStatus={caseRecord => caseRecord.status}
        onSelectCase={vi.fn()}
      />,
    );

    expect(screen.getAllByTestId(/^home-row-/)[0]).toHaveAttribute("data-testid", "home-row-CASE-HIGH");

    rerender(
      <HomeCaseTable
        cases={[highCase, { ...mediumCase, priority: "CRITICAL" }]}
        liveStatus={caseRecord => caseRecord.status}
        onSelectCase={vi.fn()}
      />,
    );

    expect(screen.getAllByTestId(/^home-row-/)[0]).toHaveAttribute("data-testid", "home-row-CASE-CHANGED");
  });
});