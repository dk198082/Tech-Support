import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { RecommendedNextStepCard } from "./RecommendedNextStepCard";
const h = vi.hoisted(() => ({
  data: { recommendation: null as unknown }, suggest: vi.fn(), save: vi.fn(), setQueryData: vi.fn(), refetch: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ setQueryData: h.setQueryData }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetCaseNextStep: () => ({ data: h.data, isLoading: false, isError: false, refetch: h.refetch }),
  getGetCaseNextStepQueryKey: (id: string) => ["next-step", id],
  useSuggestCaseNextStep: () => ({ mutateAsync: h.suggest }),
  useSaveCaseNextStep: () => ({ mutateAsync: h.save }),
}));
const sources = [{ id: "kb-1", title: "Calibration" }, { id: "CASE-2", title: "Prior drift case" }];
const proposal = { text: "Verify the reference load.", sources };
const saved = { text: "Approved action", sources, revision: 3, approvedBy: "agent@example.com", approvedAt: "2026-10-08T00:00:00Z" };
function ui(props: Partial<React.ComponentProps<typeof RecommendedNextStepCard>> = {}) {
  return <RecommendedNextStepCard caseId="C1" fallbackText="No approved next step yet." {...props} />;
}
it("starts the Outlook recommendation collapsed without changing the desktop default", () => {
  const view = render(ui({ collapsible: true, isClosed: true }));
  const card = screen.getByTestId("card-recommended-next-step");
  expect(card.tagName).toBe("DETAILS");
  expect(card).not.toHaveAttribute("open");
  fireEvent.click(card.querySelector("summary")!);
  expect(card).toHaveAttribute("open");
  view.unmount();
  render(ui({ isClosed: true }));
  expect(screen.getByTestId("card-recommended-next-step").tagName).toBe("SECTION");
});
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  h.data = { recommendation: null };
  h.suggest.mockReset().mockResolvedValue(proposal);
  h.save.mockReset().mockResolvedValue(saved);
  h.refetch.mockReset(); h.setQueryData.mockReset();
});
describe("Automatic next step from Suggested Resolution", () => {
  it("uses the same white card, blue heading, and body typography as the other overview sections", () => {
    h.data = { recommendation: saved };
    render(ui());

    const card = screen.getByTestId("card-recommended-next-step");
    expect(card).toHaveClass("bg-white", "border-[#cbdafa]");
    const heading = screen.getByRole("heading", { name: "Recommended next step" });
    expect(heading).toHaveClass("text-sm", "font-semibold", "text-primary");
    expect(heading.querySelector("svg")).toHaveClass("h-4", "w-4");
    expect(screen.getByTestId("text-next-step-saved")).toHaveClass("text-sm", "text-foreground/80");
    expect(screen.queryByTestId("text-next-step-attribution")).not.toBeInTheDocument();
  });

  it("initially proposes a step without pins and never auto-saves it", async () => {
    render(ui());
    expect(await screen.findByTestId("input-next-step")).toHaveValue(proposal.text);
    expect(h.suggest).toHaveBeenCalledExactlyOnceWith({ caseId: "C1", data: { refresh: false } });
    expect(h.save).not.toHaveBeenCalled();
    expect(screen.queryByTestId("next-step-sources")).toBeNull();
  });
  it("preserves an approved next step and regenerates only when requested", async () => {
    h.data = { recommendation: saved };
    render(ui());
    expect(screen.getByTestId("text-next-step-saved")).toHaveTextContent(saved.text);
    expect(h.suggest).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Regenerate with AI" }));
    expect(await screen.findByTestId("input-next-step")).toHaveValue(proposal.text);
    expect(h.suggest).toHaveBeenCalledWith({ caseId: "C1", data: { refresh: true } });
    expect(h.save).not.toHaveBeenCalled();
  });
  it("saves edited text and both SharePoint and historical-case evidence only on approval", async () => {
    render(ui());
    fireEvent.change(await screen.findByTestId("input-next-step"), { target: { value: "Agent's reviewed action" } });
    fireEvent.click(screen.getByTestId("btn-approve-next-step"));
    await waitFor(() => expect(h.save).toHaveBeenCalledWith({
      caseId: "C1", data: { text: "Agent's reviewed action", sourceIds: ["kb-1", "CASE-2"], expectedRevision: null },
    }));
    expect(h.setQueryData).toHaveBeenCalled();
  });
  it("allows approving case-only guidance without a KB source", async () => {
    h.suggest.mockResolvedValue({ ...proposal, sources: [] });
    render(ui());
    await screen.findByTestId("input-next-step");
    fireEvent.click(screen.getByTestId("btn-approve-next-step"));
    await waitFor(() => expect(h.save).toHaveBeenCalledWith({
      caseId: "C1", data: { text: proposal.text, sourceIds: [], expectedRevision: null },
    }));
  });
  it("rejects the automatic proposal without saving or immediately regenerating it", async () => {
    render(ui());
    await screen.findByTestId("input-next-step");
    fireEvent.click(screen.getByTestId("btn-cancel-next-step"));
    expect(screen.queryByTestId("input-next-step")).toBeNull();
    expect(h.save).not.toHaveBeenCalled();
    expect(h.suggest).toHaveBeenCalledTimes(1);
  });
  it("requires confirmation before replacing an edited unsaved proposal", async () => {
    render(ui());
    fireEvent.change(await screen.findByTestId("input-next-step"), { target: { value: "My edits" } });
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate with AI" }));
    expect(screen.getByTestId("input-next-step")).toHaveValue("My edits");
    expect(h.suggest).toHaveBeenCalledTimes(1);
  });
  it("preserves agent edits against a late regeneration response", async () => {
    render(ui());
    await screen.findByTestId("input-next-step");
    let resolve!: (value: unknown) => void;
    h.suggest.mockReturnValue(new Promise(r => { resolve = r; }));
    fireEvent.click(screen.getByRole("button", { name: "Regenerate with AI" }));
    fireEvent.change(screen.getByTestId("input-next-step"), { target: { value: "Newer manual text" } });
    await act(async () => { resolve({ ...proposal, text: "Late AI text" }); });
    expect(screen.getByTestId("input-next-step")).toHaveValue("Newer manual text");
  });
  it("keeps a conflicting draft and rebases only after reloading the saved version", async () => {
    h.data = { recommendation: saved };
    h.save.mockRejectedValueOnce({ status: 409 });
    h.refetch.mockResolvedValue({ data: { recommendation: { ...saved, revision: 4 } } });
    render(ui());
    fireEvent.click(screen.getByTestId("btn-edit-next-step"));
    fireEvent.click(screen.getByTestId("btn-approve-next-step"));
    await screen.findByTestId("next-step-conflict");
    expect(screen.getByTestId("input-next-step")).toHaveValue(saved.text);
    fireEvent.click(screen.getByRole("button", { name: "Reload latest" }));
    await waitFor(() => expect(screen.queryByTestId("next-step-conflict")).toBeNull());
    fireEvent.click(screen.getByTestId("btn-approve-next-step"));
    await waitFor(() => expect(h.save).toHaveBeenLastCalledWith({
      caseId: "C1", data: { text: saved.text, sourceIds: ["kb-1", "CASE-2"], expectedRevision: 4 },
    }));
  });
  it("does not apply an initial recommendation to a different case", async () => {
    let resolve!: (value: unknown) => void;
    h.suggest.mockReturnValue(new Promise(r => { resolve = r; }));
    const { rerender } = render(ui());
    rerender(ui({ caseId: "C2" }));
    await act(async () => { resolve(proposal); });
    expect(screen.queryByTestId("input-next-step")).toBeNull();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("reports an initial AI failure once and permits explicit regeneration", async () => {
    h.suggest.mockRejectedValueOnce(new Error("AI unavailable"));
    render(ui());
    await screen.findByText("AI unavailable");
    expect(h.suggest).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate with AI" }));
    expect(await screen.findByTestId("input-next-step")).toHaveValue(proposal.text);
    expect(h.suggest).toHaveBeenLastCalledWith({ caseId: "C1", data: { refresh: true } });
  });
  it("keeps Closed cases read-only without generating a proposal", () => {
    h.data = { recommendation: saved };
    render(ui({ isClosed: true }));
    expect(screen.getByTestId("text-next-step-saved")).toHaveTextContent(saved.text);
    expect(screen.queryByTestId("btn-generate-next-step")).toBeNull();
    expect(h.suggest).not.toHaveBeenCalled();
  });
});
