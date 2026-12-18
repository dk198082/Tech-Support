import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ComposeGuardDialogs } from "./ComposeGuards";

const base = {
  closeOpen: false, closeBusy: false, draftError: null,
  onCloseSave: vi.fn(), onCloseDiscard: vi.fn(), onCloseKeep: vi.fn(),
  reloadOpen: false, onReloadConfirm: vi.fn(), onReloadCancel: vi.fn(),
  attachOpen: false, onSendAnyway: vi.fn(), onAttachCancel: vi.fn(),
};

describe("ComposeGuardDialogs", () => {
  it("offers save, discard and keep editing on close", () => {
    const h = { onCloseSave: vi.fn(), onCloseDiscard: vi.fn(), onCloseKeep: vi.fn() };
    render(<ComposeGuardDialogs {...base} {...h} closeOpen />);
    fireEvent.click(screen.getByTestId("draft-save-close"));
    fireEvent.click(screen.getByTestId("draft-discard"));
    fireEvent.click(screen.getByTestId("draft-keep-editing"));
    expect(h.onCloseSave).toHaveBeenCalledTimes(1);
    expect(h.onCloseDiscard).toHaveBeenCalledTimes(1);
    expect(h.onCloseKeep).toHaveBeenCalledTimes(1);
  });
  it("shows a save error and disables choices while busy", () => {
    render(<ComposeGuardDialogs {...base} closeOpen closeBusy draftError="Save failed" />);
    expect(screen.getByTestId("draft-close-error")).toHaveTextContent("Save failed");
    expect(screen.getByTestId("draft-discard")).toBeDisabled();
    expect(screen.getByTestId("draft-save-close")).toBeDisabled();
  });
  it("lets the agent send anyway or cancel the forgotten-attachment warning", () => {
    const h = { onSendAnyway: vi.fn(), onAttachCancel: vi.fn() };
    render(<ComposeGuardDialogs {...base} {...h} attachOpen />);
    fireEvent.click(screen.getByTestId("attachment-warning-send"));
    expect(h.onSendAnyway).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("attachment-warning-cancel"));
    expect(h.onAttachCancel).toHaveBeenCalledTimes(1);
  });
  it("asks before replacing unsaved edits with the saved version", () => {
    const h = { onReloadConfirm: vi.fn(), onReloadCancel: vi.fn() };
    render(<ComposeGuardDialogs {...base} {...h} reloadOpen />);
    fireEvent.click(screen.getByTestId("draft-reload-cancel"));
    expect(h.onReloadCancel).toHaveBeenCalledTimes(1);
    expect(h.onReloadConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("draft-reload-confirm"));
    expect(h.onReloadConfirm).toHaveBeenCalledTimes(1);
  });
});
