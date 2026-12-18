import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RelatedTab } from "./RelatedTab";
import type { Case } from "../lib/types";

const CASE_1064: Case = {
  id: "CASE-1064",
  title: "Manual Test Creation Test",
  accountId: "account-1",
  contactId: "contact-1",
  customer: "Acme",
  contact: "Alex Smith",
  assetId: "asset-1",
  asset: "Laptop",
  phone: "555-0100",
  serialNumber: "SN-123",
  category: "Hardware",
  status: "In Progress",
  priority: "MEDIUM",
  slaSecondsRemaining: 3600,
  description: "Test case description",
  owner: "Michael Millane",
  assignedTo: "Tait, Bobby",
  nextActionBy: "2026-08-18T09:00:00.000Z",
  aiSummary: "Test summary",
  createdAt: "2026-08-13T00:00:00.000Z",
  modifiedAt: "2026-08-17T00:00:00.000Z",
};

const RELATED_CASE: Case = {
  ...CASE_1064,
  id: "CASE-1065",
  title: "Laptop hardware issue",
  createdAt: "2026-08-12T00:00:00.000Z",
  modifiedAt: "2026-08-16T00:00:00.000Z",
};

describe("RelatedTab section disclosure", () => {
  it("starts every populated category collapsed", () => {
    render(<RelatedTab caseData={CASE_1064} cases={[CASE_1064, RELATED_CASE]} isActive />);

    expect(screen.getByTestId("toggle-related-section-asset")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("toggle-related-section-customer")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("toggle-related-section-contact")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("toggle-related-section-similar")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("related-case-CASE-1065")).not.toBeInTheDocument();
  });

  it("lets the user expand one category without expanding the others", () => {
    render(<RelatedTab caseData={CASE_1064} cases={[CASE_1064, RELATED_CASE]} isActive />);

    fireEvent.click(screen.getByTestId("toggle-related-section-asset"));

    expect(screen.getByTestId("toggle-related-section-asset")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("related-case-CASE-1065")).toBeInTheDocument();
    expect(screen.getByTestId("toggle-related-section-customer")).toHaveAttribute("aria-expanded", "false");
  });

  it("resets expanded categories when the tab is selected again", () => {
    const { rerender } = render(
      <RelatedTab caseData={CASE_1064} cases={[CASE_1064, RELATED_CASE]} isActive={false} />,
    );

    fireEvent.click(screen.getByTestId("toggle-related-section-asset"));
    expect(screen.getByTestId("related-case-CASE-1065")).toBeInTheDocument();

    rerender(<RelatedTab caseData={CASE_1064} cases={[CASE_1064, RELATED_CASE]} isActive />);

    expect(screen.getByTestId("toggle-related-section-asset")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("related-case-CASE-1065")).not.toBeInTheDocument();
  });
});