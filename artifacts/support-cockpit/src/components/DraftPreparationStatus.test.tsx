import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftPreparationStatus } from "./DraftPreparationStatus";
import { useDraftPreparation } from "../hooks/use-draft-preparation";
import type { DraftPreparation } from "@workspace/api-client-react";
import { fetchDraftPreparation, cancelDraftPreparation } from "../lib/email-workspace-api";

vi.mock("../lib/email-workspace-api", () => ({
  fetchDraftPreparation: vi.fn(),
  cancelDraftPreparation: vi.fn(),
}));
const initial: DraftPreparation = {
  revision: 7, phase: "preparing", fileIndex: 0, fileCount: 0, fileName: "", fileBytes: 0, fileSize: 0,
  transferredBytes: 0, totalBytes: 0, cancelRequested: false, updatedAt: "2026-10-19T12:00:00Z",
};
let delivery: ReturnType<typeof useDraftPreparation>;
function Harness({ scope = "agent-a" }: { scope?: string }) {
  delivery = useDraftPreparation("personal", scope);
  return <>
    <button onClick={() => delivery.start({ id: "saved-draft", revision: 7 })}>Send</button>
    <button onClick={delivery.stop}>Settle send request</button>
    <DraftPreparationStatus delivery={delivery} />
  </>;
}
const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); };
const start = async () => { await act(async () => { fireEvent.click(screen.getByText("Send")); }); };
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(fetchDraftPreparation).mockReset().mockResolvedValue(initial);
  vi.mocked(cancelDraftPreparation).mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("draft preparation status", () => {
  it("shows sequential file/range progress without calling fully copied files a sent email", async () => {
    render(<Harness />);
    await start();
    expect(screen.getByRole("status")).toHaveTextContent("Preparing Outlook draft");
    vi.mocked(fetchDraftPreparation).mockResolvedValue({ ...initial, phase: "transferring",
      fileIndex: 1, fileCount: 2, fileName: "manual.pdf", fileBytes: 327680, fileSize: 655360,
      transferredBytes: 327680, totalBytes: 983040 });
    await tick();
    expect(screen.getByRole("status")).toHaveTextContent("Copying file 1 of 2: manual.pdf");
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "327680");
    vi.mocked(fetchDraftPreparation).mockResolvedValue({ ...initial, phase: "transferring",
      fileIndex: 2, fileCount: 2, fileName: "photo.png", fileBytes: 327680, fileSize: 327680,
      transferredBytes: 983040, totalBytes: 983040 });
    await tick();
    expect(screen.getByRole("status")).toHaveTextContent("Copying file 2 of 2: photo.png");
    expect(screen.queryByText(/Microsoft accepted/)).not.toBeInTheDocument();
    vi.mocked(fetchDraftPreparation).mockResolvedValue({ ...initial, phase: "dispatching" });
    await tick();
    expect(screen.queryByRole("button", { name: "Cancel preparation" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for acceptance");
    vi.mocked(fetchDraftPreparation).mockResolvedValue({ ...initial, phase: "accepted" });
    await tick();
    expect(screen.getByRole("status")).toHaveTextContent("Microsoft accepted");
    expect(delivery.isActive()).toBe(true); // Only the original send promise settles delivery.
    fireEvent.click(screen.getByText("Settle send request"));
    expect(screen.queryByTestId("draft-preparation-status")).not.toBeInTheDocument();
    expect(delivery.isActive()).toBe(false);
  });
  it("requests cancellation for the exact sender and revision and waits for server confirmation", async () => {
    vi.mocked(cancelDraftPreparation).mockResolvedValue({ ...initial, cancelRequested: true });
    render(<Harness />);
    await start();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel preparation" })); });
    expect(cancelDraftPreparation).toHaveBeenCalledExactlyOnceWith("personal", "saved-draft", 7);
    expect(screen.getByRole("status")).toHaveTextContent("Cancelling preparation");
    expect(screen.getByRole("status")).not.toHaveTextContent("Email was not sent");
    expect(delivery.isActive()).toBe(true);
    expect(screen.queryByRole("button", { name: "Cancel preparation" })).not.toBeInTheDocument();
    vi.mocked(fetchDraftPreparation).mockResolvedValue({ ...initial, phase: "cancelled", cancelRequested: true });
    await tick();
    expect(screen.getByRole("status")).toHaveTextContent("Email was not sent; your working draft is unchanged");
  });
  it("does not interpret a poll failure or missing progress as a safe retry", async () => {
    vi.mocked(fetchDraftPreparation).mockResolvedValue(null);
    render(<Harness />);
    await start();
    expect(screen.getByRole("status")).toHaveTextContent("Preparing");
    expect(screen.queryByRole("button", { name: "Cancel preparation" })).not.toBeInTheDocument();
    vi.mocked(fetchDraftPreparation).mockRejectedValue(new Error("offline"));
    await tick();
    expect(screen.getByRole("alert")).toHaveTextContent("do not retry");
    expect(delivery.isActive()).toBe(true);
    vi.mocked(fetchDraftPreparation).mockResolvedValue({ ...initial, phase: "unknown" });
    await tick();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Check Sent Items");
  });
  it("handles a lost cancellation race without claiming the email was cancelled", async () => {
    vi.mocked(cancelDraftPreparation).mockRejectedValue(new Error("Dispatch may have started; do not retry."));
    render(<Harness />);
    await start();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel preparation" })); });
    expect(screen.getByRole("alert")).toHaveTextContent("Dispatch may have started");
    expect(screen.queryByRole("button", { name: "Cancel preparation" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).not.toHaveTextContent("cancelled");
    expect(delivery.isActive()).toBe(true);
  });
  it("clears another agent's status and ignores late responses after scope changes", async () => {
    let resolve!: (value: DraftPreparation) => void;
    vi.mocked(fetchDraftPreparation).mockImplementation(() => new Promise(r => { resolve = r; }));
    const view = render(<Harness />);
    await start();
    view.rerender(<Harness scope="agent-b" />);
    await act(async () => { resolve({ ...initial, phase: "accepted" }); });
    expect(screen.queryByTestId("draft-preparation-status")).not.toBeInTheDocument();
    expect(delivery.isActive()).toBe(false);
    await tick();
    expect(fetchDraftPreparation).toHaveBeenCalledTimes(1);
  });
});
