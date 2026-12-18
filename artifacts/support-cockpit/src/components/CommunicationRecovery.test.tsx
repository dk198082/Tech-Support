import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { InternalHandoff } from "./InternalHandoff";
import { CommunicationHandover } from "./CommunicationHandover";
import { runWithComposeGuard } from "../lib/compose-guard";
const api = vi.hoisted(() => ({ workspace: vi.fn(), triage: vi.fn() }));
vi.mock("./TeamsConnectionControls", () => ({ TeamsConnectionControls: () => <span>Microsoft connection controls</span> }));
vi.mock("../lib/email-workspace-api", () => ({ fetchWorkspace: api.workspace, getDraft: vi.fn() }));
vi.mock("./TriageInboxPanel", () => ({ fetchSupportTriage: api.triage, fetchPersonalTriage: api.triage }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
describe("pilot recovery and independent handoffs", () => {
  it("loads recovery only on demand and preserves a draft list if intake is unavailable", async () => {
    api.workspace.mockResolvedValue({ drafts: [{ id: "draft-1", caseId: "CASE-1", action: "reply", status: "send_unknown", updatedAt: "2026-11-09" }] });
    api.triage.mockRejectedValue(new Error("Mailbox temporarily unavailable"));
    render(<CommunicationHandover />);
    expect(api.workspace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Outlook handover & saved drafts"));
    expect(screen.getByText("Microsoft connection controls")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Check saved drafts and pending intake"));
    expect(await screen.findByText("Mailbox temporarily unavailable")).toBeInTheDocument();
    expect(screen.getByText(/send_unknown/)).toBeInTheDocument();
    expect(screen.getByText("Download recovery copy")).toBeInTheDocument();
  });
  it("retains the handoff request on failure and guards navigation without sending a message", async () => {
    const record = vi.fn().mockRejectedValue(new Error("Assignment saved, note failed"));
    render(<InternalHandoff agentName="Agent" onRecord={record} />);
    fireEvent.change(screen.getByLabelText("Handoff colleague"), { target: { value: "bbushey@tiniusolsen.com" } });
    fireEvent.change(screen.getByLabelText("Handoff request"), { target: { value: "Please review the calibration" } });
    const go = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    runWithComposeGuard(go);
    expect(go).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Record handoff"));
    expect(await screen.findByText("Assignment saved, note failed")).toBeInTheDocument();
    expect(screen.getByLabelText("Handoff request")).toHaveValue("Please review the calibration");
    expect(record).toHaveBeenCalledWith("bbushey@tiniusolsen.com", "Please review the calibration", expect.objectContaining({ type: "note" }), expect.objectContaining({ dept: "bbushey@tiniusolsen.com" }));
  });
});
