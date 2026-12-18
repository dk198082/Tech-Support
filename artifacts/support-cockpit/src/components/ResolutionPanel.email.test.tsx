import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Case } from "../lib/types";
import { ResolutionPanel } from "./ResolutionPanel";

const caseData = { id: "CASE-1042", title: "Machine not powering on" } as Case;
const message = {
  fromEmail: "support@techdesk.example",
  toEmail: "mira@example.com",
  toName: "Mira Cho",
  subject: "Resolution update for CASE-1042",
  body: "Your case has been resolved.\nReply to this email if you need more help.",
  previewToken: "signed-preview-token",
};
const summary = "The device connector was reseated and the system passed all functional tests.";
const response = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
const previewFetch = (value: unknown) => vi.fn().mockImplementation((url: string, options?: RequestInit) =>
  Promise.resolve(response(options?.method === "PUT" || url.includes("resolution-draft")
    ? { summary, steps: [], revision: 1 } : value)));

function mount(onConfirm = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    onConfirm,
    ...render(<QueryClientProvider client={client}>
      <ResolutionPanel caseData={caseData} prefill={{ summary }} onConfirm={onConfirm} onClose={vi.fn()} />
    </QueryClientProvider>),
  };
}
function enableEmail() {
  fireEvent.click(screen.getByTestId("toggle-send-email"));
}

afterEach(() => vi.unstubAllGlobals());

describe("resolution customer email review", () => {
  it("defaults both options on, loads the server preview, and requires explicit acknowledgment", async () => {
    const fetchMock = previewFetch(message);
    vi.stubGlobal("fetch", fetchMock);
    const { onConfirm } = mount();
    expect(screen.getByTestId("toggle-save-kb")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("toggle-send-email")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("btn-confirm-resolve")).toBeDisabled();
    expect(await screen.findByTestId("resolution-email-preview")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/cases/CASE-1042/resolution-email-preview",
      expect.objectContaining({ method: "GET", signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByTestId("resolution-email-to")).toHaveTextContent("Mira Cho <mira@example.com>");
    expect(screen.getByTestId("resolution-email-from")).toHaveTextContent(message.fromEmail);
    expect(screen.getByTestId("resolution-email-subject")).toHaveTextContent("CASE-1042");
    expect(screen.getByTestId("resolution-email-body")).toHaveTextContent("Reply to this email");
    expect(screen.getByTestId("btn-confirm-resolve")).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("checkbox-resolution-email-acknowledgment"));
    expect(screen.getByTestId("btn-confirm-resolve")).toBeEnabled();
    fireEvent.click(screen.getByTestId("btn-confirm-resolve"));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      sendEmail: true,
      resolutionEmailAcknowledgment: { previewToken: message.previewToken, acknowledged: true },
    })));
  });

  it("blocks email when the server has no recipient, but still permits resolution without email", async () => {
    vi.stubGlobal("fetch", previewFetch({ ...message, toEmail: null, previewToken: null, unavailableReason: "No verified recipient is on this case." }));
    const { onConfirm } = mount();
    expect(await screen.findByTestId("resolution-email-unavailable")).toHaveTextContent("No verified recipient");
    expect(screen.getByTestId("btn-confirm-resolve")).toBeDisabled();
    expect(screen.queryByTestId("checkbox-resolution-email-acknowledgment")).not.toBeInTheDocument();
    enableEmail();
    fireEvent.click(screen.getByTestId("btn-confirm-resolve"));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ sendEmail: false })));
  });

  it("clears approval when email is toggled off and back on", async () => {
    vi.stubGlobal("fetch", previewFetch(message));
    mount();
    await screen.findByTestId("resolution-email-preview");
    fireEvent.click(screen.getByTestId("checkbox-resolution-email-acknowledgment"));
    expect(screen.getByTestId("btn-confirm-resolve")).toBeEnabled();
    enableEmail();
    enableEmail();
    await screen.findByTestId("resolution-email-preview");
    expect(screen.getByTestId("checkbox-resolution-email-acknowledgment")).not.toBeChecked();
    expect(screen.getByTestId("btn-confirm-resolve")).toBeDisabled();
  });

  it("revokes approval if the server changes the recipient or preview", async () => {
    let current = message;
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(response(current))));
    const { client } = mount();
    await screen.findByTestId("resolution-email-preview");
    fireEvent.click(screen.getByTestId("checkbox-resolution-email-acknowledgment"));
    expect(screen.getByTestId("btn-confirm-resolve")).toBeEnabled();
    current = { ...message, toEmail: "different@example.com", previewToken: "replacement-token" };
    await client.invalidateQueries({ queryKey: ["/api/cases/CASE-1042/resolution-email-preview"] });
    await waitFor(() => expect(screen.getByTestId("resolution-email-to")).toHaveTextContent("different@example.com"));
    expect(screen.getByTestId("checkbox-resolution-email-acknowledgment")).not.toBeChecked();
    expect(screen.getByTestId("btn-confirm-resolve")).toBeDisabled();
  });

  it("shows a retry path instead of allowing a confirmation when preview loading fails", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(response(message));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(await screen.findByTestId("resolution-email-unavailable")).toBeInTheDocument();
    expect(screen.getByTestId("btn-confirm-resolve")).toBeDisabled();
    fireEvent.click(screen.getByTestId("btn-retry-resolution-email-preview"));
    expect(await screen.findByTestId("resolution-email-preview")).toBeInTheDocument();
  });
});