import { fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Case, ResolutionData } from "../lib/types";
import { ResolutionPanel } from "./ResolutionPanel";

const caseData = { id: "CASE-1042", title: "Machine not powering on" } as Case;
function render(element: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}

afterEach(() => vi.unstubAllGlobals());

describe("resolution AI drafts", () => {
  it("drafts both editable fields on opening without confirming the case", async () => {
    const onConfirm = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        summary: "The machine stopped powering on after the update. The connector was reseated and testing restored power.",
        steps: ["Inspect the connector", "Reseat and retest the connector"],
        revision: 1,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ResolutionPanel caseData={caseData} prefill={{ sendEmail: false }} onConfirm={onConfirm} onClose={vi.fn()} />);
    expect(screen.getByTestId("panel-resolution")).toHaveClass("max-w-[640px]");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/cases/CASE-1042/resolution-draft",
      expect.objectContaining({ method: "POST", signal: expect.any(AbortSignal) }),
    );
    expect(await screen.findByDisplayValue(/The machine stopped powering on/)).toBeInTheDocument();
    expect(screen.getByTestId("input-step-1")).toHaveValue("Inspect the connector");
    fireEvent.change(screen.getByTestId("input-resolution-summary"), { target: { value: "Agent-reviewed resolution summary with enough detail to confirm the repair." } });
    fireEvent.change(screen.getByTestId("input-step-1"), { target: { value: "Agent-reviewed step" } });
     fireEvent.click(screen.getByTestId("btn-confirm-resolve"));
     await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      summary: "Agent-reviewed resolution summary with enough detail to confirm the repair.",
      steps: [expect.objectContaining({ text: "Agent-reviewed step" }), expect.objectContaining({ text: "Reseat and retest the connector" })],
     } satisfies Partial<ResolutionData>)));
  });

  it("never overwrites edits made while the draft is loading", async () => {
    let respond!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise(resolve => { respond = resolve; })));
    render(<ResolutionPanel caseData={caseData} prefill={{ sendEmail: false }} onConfirm={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByTestId("input-resolution-summary"), { target: { value: "My manually written resolution" } });
    fireEvent.click(screen.getByTestId("btn-add-step"));
    fireEvent.change(screen.getByTestId("input-step-1"), { target: { value: "My own step" } });
    respond({ ok: true, json: async () => ({ summary: "AI summary", steps: ["AI step"] }) });
    await waitFor(() => expect(screen.getByTestId("resolution-draft-ready")).toBeInTheDocument());
    expect(screen.getByTestId("input-resolution-summary")).toHaveValue("My manually written resolution");
    expect(screen.getByTestId("input-step-1")).toHaveValue("My own step");
  });

  it("keeps manual entry available when drafting fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    render(<ResolutionPanel caseData={caseData} prefill={{ sendEmail: false }} onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByTestId("resolution-draft-error")).toHaveTextContent("You can enter the resolution yourself");
    expect(screen.getByTestId("input-resolution-summary")).not.toBeDisabled();
    expect(screen.getByTestId("btn-add-step")).not.toBeDisabled();
  });

  it("warns about missing context and retains agent edits if confirmation fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        summary: "Draft: investigate the case history before confirming this resolution.",
        steps: ["Verify the failure"],
        unavailableSources: ["email", "SharePoint"],
      }),
    }));
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error("Storage unavailable")).mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<ResolutionPanel caseData={caseData} prefill={{ sendEmail: false }} onConfirm={onConfirm} onClose={onClose} />);
    expect(await screen.findByText(/Some sources were unavailable: email, SharePoint/)).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-resolution-summary"), {
      target: { value: "Agent's reviewed summary: the device requires additional diagnostics before repair." },
    });
    fireEvent.click(screen.getByTestId("btn-confirm-resolve"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your edits are still here");
    expect(screen.getByTestId("input-resolution-summary")).toHaveValue(
      "Agent's reviewed summary: the device requires additional diagnostics before repair.",
    );
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("btn-confirm-resolve"));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
  });

  it("does not replace a selected knowledge base solution", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<ResolutionPanel caseData={caseData} prefill={{
      sendEmail: false,
      summary: "A known solution",
      steps: [{ id: "kb-step", text: "Use the approved fix" }],
    }} onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByTestId("input-resolution-summary")).toHaveValue("A known solution");
    expect(screen.getByTestId("input-step-1")).toHaveValue("Use the approved fix");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("flushes an edited draft before close and reopens the persisted text", async () => {
    const onClose = vi.fn();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ summary: "Generated draft", steps: ["Generated step"], revision: 1 }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ summary: "Edited before close", steps: ["Generated step"], revision: 2 }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ summary: "Edited before close", steps: ["Generated step"], revision: 2 }) });
    vi.stubGlobal("fetch", fetchMock);
    const first = render(<ResolutionPanel caseData={caseData} prefill={{ sendEmail: false }} onConfirm={vi.fn()} onClose={onClose} onDraftChange={vi.fn()} />);
    expect(await screen.findByDisplayValue("Generated draft")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-resolution-summary"), { target: { value: "Edited before close" } });
    fireEvent.click(screen.getByTestId("btn-close-resolution"));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    const put = fetchMock.mock.calls.find(([, init]) => (init as RequestInit)?.method === "PUT");
    expect(JSON.parse((put?.[1] as RequestInit).body as string)).toMatchObject({ summary: "Edited before close", expectedRevision: 1 });
    first.unmount();
    const reopened = render(<ResolutionPanel caseData={caseData} prefill={{ sendEmail: false }} onConfirm={vi.fn()} onClose={vi.fn()} onDraftChange={vi.fn()} />);
    expect(await screen.findByDisplayValue("Edited before close")).toBeInTheDocument();
    expect(fetchMock.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({ method: "POST" }));
    reopened.unmount();
  });

  it("keeps the panel open after a failed draft save and retries successfully", async () => {
    const onClose = vi.fn();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ summary: "Generated draft", steps: [], revision: 1 }) })
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ summary: "User edit", steps: [], revision: 2 }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<ResolutionPanel caseData={caseData} prefill={{ sendEmail: false }} onConfirm={vi.fn()} onClose={onClose} onDraftChange={vi.fn()} />);
    await screen.findByDisplayValue("Generated draft");
    fireEvent.change(screen.getByTestId("input-resolution-summary"), { target: { value: "User edit" } });
    fireEvent.click(screen.getByTestId("btn-close-resolution"));
    await waitFor(() => expect(screen.getByTestId("input-resolution-summary")).toHaveValue("User edit"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("btn-close-resolution"));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("requires refresh confirmation and sends the latest revision only after confirmation", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ summary: "Old draft", steps: [], revision: 7 }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ summary: "New draft", steps: ["New step"], revision: 8 }) });
    vi.stubGlobal("fetch", fetchMock);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<ResolutionPanel caseData={caseData} prefill={{ sendEmail: false }} onConfirm={vi.fn()} onClose={vi.fn()} />);
    await screen.findByDisplayValue("Old draft");
    fireEvent.click(screen.getByTestId("btn-refresh-resolution-draft"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("btn-refresh-resolution-draft"));
    await waitFor(() => expect(screen.getByDisplayValue("New draft")).toBeInTheDocument());
    expect(fetchMock.mock.calls[1][0]).toContain("/resolution-draft");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ refresh: true, expectedRevision: 7 });
    confirm.mockRestore();
  });

  it("disables draft editing and refresh controls when read-only", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ summary: "Closed draft", steps: ["Existing"], revision: 3 }),
    }));
    render(<ResolutionPanel caseData={caseData} readOnly onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByDisplayValue("Closed draft")).toBeDisabled();
    expect(screen.getByTestId("input-step-1")).toBeDisabled();
    expect(screen.queryByTestId("btn-refresh-resolution-draft")).not.toBeInTheDocument();
    expect(screen.queryByTestId("btn-add-step")).not.toBeInTheDocument();
  });
});