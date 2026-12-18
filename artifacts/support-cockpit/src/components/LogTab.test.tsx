import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LogEntry } from "../lib/types";
import { LogTab } from "./LogTab";

const entries: LogEntry[] = [
  {
    id: "older",
    type: "note",
    actor: "Agent",
    timestamp: "Aug 20, 2026 9:15 AM",
    description: "Older entry",
  },
  {
    id: "newer",
    type: "system",
    actor: "AI",
    timestamp: "2026-08-21T14:30:00.000Z",
    description: "Newer entry",
  },
];

describe("LogTab", () => {
  it("shows entries newest first with a single concise timestamp format", () => {
    render(<LogTab entries={entries} onAddEntry={vi.fn()} />);

    const cards = screen.getAllByTestId(/log-entry-/);
    expect(cards.map(card => card.dataset.testid)).toEqual(["log-entry-newer", "log-entry-older"]);
    expect(screen.queryByText("2026-08-21T14:30:00.000Z")).not.toBeInTheDocument();
    expect(screen.getByText(/Aug 21, 2026 \d{1,2}:30 [AP]M/)).toBeInTheDocument();
  });

  it("uses the log ID date for legacy Today timestamps instead of treating them as current", () => {
    render(
      <LogTab
        entries={[
          {
            id: "legacy-1787149373150",
            type: "system",
            actor: "Agent",
            timestamp: "Today 7:52 PM",
            description: "Legacy entry",
          },
          {
            id: "log-CASE-1064-1787769896898",
            type: "system",
            actor: "Agent",
            timestamp: "2026-08-26T18:44:56.898Z",
            description: "Current summary edit",
          },
        ]}
        onAddEntry={vi.fn()}
      />,
    );

    const cards = screen.getAllByTestId(/log-entry-/);
    expect(cards.map(card => card.dataset.testid)).toEqual([
      "log-entry-log-CASE-1064-1787769896898",
      "log-entry-legacy-1787149373150",
    ]);
    expect(screen.getByText(/Aug 19, 2026 \d{1,2}:\d{2} [AP]M/)).toBeInTheDocument();
  });
});