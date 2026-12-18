import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CrmPicker } from "./CrmPicker";
afterEach(cleanup);

describe("on-demand CRM picker", () => {
  it("waits for an explicit open, debounces typing, and admits only current search results", async () => {
    let finishOld: ((value: { options: { id: string; label: string }[]; truncated: boolean }) => void) | undefined;
    const load = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
      .mockResolvedValue({ options: [{ id: "new", label: "Current match" }], truncated: true });
    const select = vi.fn();
    render(<CrmPicker label="Customer" value="Original" placeholder="Search" search={() => []} loadOptions={load} onSelect={select} testId="remote" />);
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("text-remote"));
    await waitFor(() => expect(load).toHaveBeenCalledWith(""));
    fireEvent.change(screen.getByTestId("input-remote"), { target: { value: "current" } });
    await screen.findByText("Current match");
    finishOld?.({ options: [{ id: "old", label: "Stale match" }], truncated: false });
    expect(screen.queryByText("Stale match")).not.toBeInTheDocument();
    expect(screen.getByText(/first 100 matches/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText("Current match"));
    expect(select).toHaveBeenCalledWith("new");
  });
});
