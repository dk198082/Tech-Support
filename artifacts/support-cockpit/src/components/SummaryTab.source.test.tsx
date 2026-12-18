// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Case } from "../lib/types";
const source = vi.hoisted(() => vi.fn());
vi.mock("@workspace/api-client-react", () => ({ useGetCaseLatestUpdateSource: source }));
vi.mock("./RecommendedNextStepCard", () => ({ RecommendedNextStepCard: () => null }));
vi.mock("./OverviewEmailChain", () => ({ OverviewEmailChain: () => null }));
import { SummaryTab } from "./SummaryTab";

afterEach(cleanup);
const caseData = { id: "CASE-1", aiSummary: "Case summary", latestUpdate: "Saved update" } as Case;
function renderSummary(text = "Saved update") {
  render(<SummaryTab caseData={caseData} latestUpdate={text} fieldEdits={{}} onSummarySave={vi.fn()} />);
}

it("shows a server-verified source and a warning for a newer case email", () => {
  source.mockReturnValue({ data: { status: "stale", latestUpdate: "Saved update", subject: "Testing results", timestamp: "2026-10-29T10:00:00Z" } });
  renderSummary();
  expect(screen.getByTestId("latest-update-source").textContent).toContain("Source email: Testing results");
  expect(screen.getByTestId("latest-update-source").textContent).toContain("Newer case email exists");
  expect(document.querySelector("time")?.dateTime).toBe("2026-10-29T10:00:00Z");
});

it.each(["missing", "unavailable"])("warns for %s source details", status => {
  source.mockReturnValue({ data: { status, latestUpdate: "Saved update" } });
  renderSummary();
  expect(screen.getByTestId("latest-update-source").textContent).toContain("may be out of date");
});

it("does not label a new local update with provenance for previous saved text", () => {
  source.mockReturnValue({ data: { status: "verified", latestUpdate: "Saved update", subject: "Old source", timestamp: "2026-10-29T10:00:00Z" } });
  renderSummary("Local update");
  expect(screen.queryByText(/Old source/)).toBeNull();
  expect(screen.getByTestId("latest-update-source").textContent).toContain("unavailable");
});

it("shows a pending check without displaying stale cached source details", () => {
  source.mockReturnValue({ isFetching: true, data: { status: "verified", latestUpdate: "Saved update", subject: "Cached subject", timestamp: "2026-10-29T10:00:00Z" } });
  renderSummary();
  expect(screen.getByTestId("latest-update-source").textContent).toContain("Checking source email");
  expect(screen.queryByText(/Cached subject/)).toBeNull();
});

it("hides saved provenance while the agent edits different text, restoring it on cancel", () => {
  source.mockReturnValue({ data: { status: "verified", latestUpdate: "Saved update", subject: "Saved source", timestamp: "2026-10-29T10:00:00Z" } });
  renderSummary();
  fireEvent.click(screen.getByTestId("btn-edit-latest-updates"));
  fireEvent.change(screen.getByTestId("input-latest-updates"), { target: { value: "Unsaved new text" } });
  expect(screen.queryByTestId("latest-update-source")).toBeNull();
  expect(screen.getByText(/Unsaved edit/)).toBeTruthy();
  fireEvent.click(screen.getByTestId("btn-cancel-latest-updates"));
  expect(screen.getByTestId("latest-update-source").textContent).toContain("Saved source");
});
