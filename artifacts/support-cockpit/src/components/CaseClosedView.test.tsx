import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CaseClosedView } from "./CaseClosedView";
import type { Case, ResolutionData } from "../lib/types";

afterEach(cleanup);

const baseCase = {
  id: "CASE-01101",
  title: "Upcoming Experlogix Renewal Information",
  customer: "Technical Support (TO)",
} as Case;

const baseResolution: ResolutionData = {
  type: "confirmed",
  summary: "Verified renewal terms and sent written confirmation to the customer.",
  rootCause: "Software",
  steps: [
    { id: "s1", text: "Verify contract renewal terms." },
    { id: "s2", text: "Send written response to customer." },
  ],
  saveToKB: true,
  sendEmail: false,
  confirmedAt: "Dec 15, 2026, 7:07 AM",
};

describe("CaseClosedView inline banner", () => {
  it("renders inline without a full-screen overlay, shows KB badge, toggles resolution details, and triggers reopen", () => {
    const onReopen = vi.fn();
    render(<CaseClosedView caseData={baseCase} resolution={baseResolution} onReopen={onReopen} />);

    const banner = screen.getByTestId("view-case-closed");
    expect(banner.className).not.toContain("absolute");
    expect(banner.className).not.toContain("inset-0");
    expect(banner.textContent).toContain("Case Closed");
    expect(banner.textContent).toContain("Dec 15, 2026, 7:07 AM");
    expect(banner.textContent).toContain("Resolved: Confirmed");
    expect(banner.textContent).toContain("Software");
    expect(screen.getByTestId("badge-saved-to-kb").textContent).toContain("Saved to Knowledge Base");

    // Details start collapsed so the full case header and tabs stay prominent.
    expect(screen.queryByTestId("panel-closed-resolution-details")).toBeNull();
    fireEvent.click(screen.getByTestId("btn-toggle-resolution-details"));
    const details = screen.getByTestId("panel-closed-resolution-details");
    expect(details.textContent).toContain("Verified renewal terms");
    expect(details.textContent).toContain("Send written response to customer.");

    // Reopen button works.
    fireEvent.click(screen.getByTestId("btn-reopen-case"));
    expect(onReopen).toHaveBeenCalledOnce();
  });

  it("still shows the closed banner and Reopen Case button when resolution metadata is absent", () => {
    const onReopen = vi.fn();
    render(<CaseClosedView caseData={baseCase} resolution={null} onReopen={onReopen} />);

    expect(screen.getByTestId("view-case-closed").textContent).toContain("Case Closed");
    expect(screen.queryByTestId("btn-toggle-resolution-details")).toBeNull();
    fireEvent.click(screen.getByTestId("btn-reopen-case"));
    expect(onReopen).toHaveBeenCalledOnce();
  });
});
