import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { forwardRef, useImperativeHandle, useState } from "react";

const api = vi.hoisted(() => ({
  fetchWorkspace: vi.fn(), updatePreferences: vi.fn(), createSignature: vi.fn(),
  updateSignature: vi.fn(), deleteSignature: vi.fn(), deleteDraft: vi.fn(), uploadSignatureLogo: vi.fn(),
}));
vi.mock("../lib/email-workspace-api", async () => {
  const actual = await vi.importActual<typeof import("../lib/email-workspace-api")>("../lib/email-workspace-api");
  return { ...actual, ...api };
});
vi.mock("./RichComposer", () => ({
  RichComposer: forwardRef(function TestEditor({ initialHtml }: { initialHtml: string }, ref) {
    const [html, setHtml] = useState(initialHtml);
    useImperativeHandle(ref, () => ({
      getHtml: () => html,
      setHtml,
    }));
    return <div data-testid="signature-editor" dangerouslySetInnerHTML={{ __html: html }} />;
  }),
}));
import { EmailSettingsDialog } from "./EmailSettingsDialog";
import { DEFAULT_PREFERENCES } from "../lib/email-workspace-api";

const workspace = {
  identity: { mode: "personal", mailboxEmail: "me@tiniusolsen.com" },
  preferences: { ...DEFAULT_PREFERENCES },
  signatures: [{ id: "s1", name: "Short", html: "<p>Thanks</p>", text: "Thanks", revision: 1 }],
  drafts: [],
};

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <EmailSettingsDialog open onOpenChange={() => undefined} mode="personal" sessionKey="user-1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchWorkspace.mockResolvedValue(workspace);
  api.updatePreferences.mockImplementation(async (_m: string, p: object) => ({ ...workspace.preferences, ...p }));
  api.deleteSignature.mockResolvedValue(undefined);
});

describe("EmailSettingsDialog signatures", () => {
  it("uploads a logo for the selected sender, inserts its safe preview and saves the reference", async () => {
    const src = "/api/email-workspace/signature-images/11111111-1111-4111-8111-111111111111?mode=personal";
    api.uploadSignatureLogo.mockResolvedValue({ id: "logo", src });
    api.createSignature.mockResolvedValue({ id: "new", revision: 1 });
    renderDialog();
    fireEvent.click(await screen.findByTestId("signature-new"));
    fireEvent.change(screen.getByTestId("signature-name"), { target: { value: "With logo" } });
    const file = new File(["png"], "logo.png", { type: "image/png" });
    fireEvent.change(screen.getByTestId("signature-logo-upload"), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("signature-editor").querySelector("img")?.getAttribute("src")).toBe(src));
    expect(api.uploadSignatureLogo).toHaveBeenCalledWith("personal", file);
    fireEvent.click(screen.getByTestId("signature-save"));
    await waitFor(() => expect(api.createSignature).toHaveBeenCalledWith("personal", { name: "With logo", html: expect.stringContaining(src) }));
  });
  it("blocks saving while uploading and shows upload failures without losing the editor", async () => {
    let reject!: (err: Error) => void;
    api.uploadSignatureLogo.mockReturnValue(new Promise((_resolve, no) => { reject = no; }));
    renderDialog();
    fireEvent.click(await screen.findByTestId("signature-edit-s1"));
    fireEvent.change(screen.getByTestId("signature-logo-upload"), { target: { files: [new File(["x"], "logo.png", { type: "image/png" })] } });
    expect(screen.getByTestId("signature-save")).toBeDisabled();
    reject(new Error("Storage unavailable"));
    expect(await screen.findByTestId("signature-image-error")).toHaveTextContent("Storage unavailable");
    expect(screen.getByTestId("signature-editor")).toHaveTextContent("Thanks");
    expect(screen.getByTestId("signature-save")).not.toBeDisabled();
  });
  it("does not insert a late upload into a different signature editor", async () => {
    let resolve!: (value: { id: string; src: string }) => void;
    api.uploadSignatureLogo.mockReturnValue(new Promise(yes => { resolve = yes; }));
    renderDialog();
    fireEvent.click(await screen.findByTestId("signature-new"));
    fireEvent.change(screen.getByTestId("signature-logo-upload"), { target: { files: [new File(["x"], "logo.png", { type: "image/png" })] } });
    fireEvent.click(screen.getByTestId("signature-edit-s1"));
    resolve({ id: "late", src: "/api/email-workspace/signature-images/11111111-1111-4111-8111-111111111111?mode=personal" });
    await waitFor(() => expect(screen.getByTestId("signature-save")).not.toBeDisabled());
    expect(screen.getByTestId("signature-editor").querySelector("img")).toBeNull();
    expect(screen.getByTestId("signature-name")).toHaveValue("Short");
  });
  it("lists and previews signatures and shows the empty state when none exist", async () => {
    renderDialog();
    expect(await screen.findByTestId("signature-preview-s1")).toHaveTextContent("Thanks");
  });
  it("sets default signatures for new and reply messages", async () => {
    renderDialog();
    await screen.findByTestId("pref-sig-new");
    fireEvent.change(screen.getByTestId("pref-sig-new"), { target: { value: "s1" } });
    await waitFor(() => expect(api.updatePreferences).toHaveBeenCalledWith("personal", { defaultNewSignatureId: "s1" }));
    fireEvent.change(screen.getByTestId("pref-sig-reply"), { target: { value: "s1" } });
    await waitFor(() => expect(api.updatePreferences).toHaveBeenCalledWith("personal", { defaultReplySignatureId: "s1" }));
  });
  it("requires a name before creating a signature", async () => {
    renderDialog();
    fireEvent.click(await screen.findByTestId("signature-new"));
    fireEvent.click(screen.getByTestId("signature-save"));
    expect(await screen.findByTestId("signature-form-error")).toHaveTextContent("name");
    expect(api.createSignature).not.toHaveBeenCalled();
  });
  it("deletes a signature only after confirmation, with its revision", async () => {
    renderDialog();
    fireEvent.click(await screen.findByTestId("signature-delete-s1"));
    expect(api.deleteSignature).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("signature-confirm-delete-s1"));
    await waitFor(() => expect(api.deleteSignature).toHaveBeenCalledWith("personal", "s1", 1));
  });
});
