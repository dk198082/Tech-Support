// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BrowserReplyReview } from "./BrowserReplyReview";
const { proposal } = vi.hoisted(() => ({ proposal: vi.fn() }));
vi.mock("@/hooks/use-companion", () => ({ proposeReply: proposal, errorText: () => "Unavailable" }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); proposal.mockReset(); });

it("keeps agent text when a slower AI proposal arrives after editing", async () => {
  let finish!: (value: { text: string; sources: [] }) => void;
  proposal.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { rerender } = render(<BrowserReplyReview caseId="CASE-1" />);
  fireEvent.click(screen.getByTestId("button-live-generate-reply"));
  rerender(<BrowserReplyReview caseId="CASE-1" injected={{ caseId: "CASE-1", text: "Knowledge text" }} />);
  fireEvent.change(screen.getByLabelText("Proposed reply"), { target: { value: "My reviewed answer" } });
  await act(async () => finish({ text: "Late AI answer", sources: [] }));
  expect((screen.getByLabelText("Proposed reply") as HTMLTextAreaElement).value).toBe("My reviewed answer");
});

it("does not replace reviewed text when KB replacement is declined", () => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  const { rerender } = render(<BrowserReplyReview caseId="CASE-1" injected={{ caseId: "CASE-1", text: "Original text" }} />);
  fireEvent.change(screen.getByLabelText("Proposed reply"), { target: { value: "Agent edits" } });
  rerender(<BrowserReplyReview caseId="CASE-1" injected={{ caseId: "CASE-1", text: "Replacement text" }} />);
  expect((screen.getByLabelText("Proposed reply") as HTMLTextAreaElement).value).toBe("Agent edits");
});
