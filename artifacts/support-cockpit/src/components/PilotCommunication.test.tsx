import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, act } from "@testing-library/react";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";
import { NavBar } from "./NavBar";
import { QuickStepsSettingsDialog } from "./QuickStepsSettingsDialog";
import { useQuickStepActionRecorder } from "../hooks/useQuickStepActionRecorder";
import { CaseEmailRail } from "./CaseEmailRail";
import type { EmailMessage } from "../lib/types";

vi.mock("./CaseEmailMessage", () => ({
  CaseEmailMessage: ({ message, actions }: { message: EmailMessage; actions: string[] }) => <article>{message.subject}{actions.map(action => <button key={action}>{action}</button>)}</article>,
}));
afterEach(cleanup);
describe("Outlook-first pilot communication ownership", () => {
  it("removes all communication navigation but retains case tools even with stale callbacks", () => {
    expect(LEGACY_COMMUNICATION_UI).toBe(false);
    const kb = vi.fn(), resolve = vi.fn();
    render(<NavBar hasOpenCase onGoHome={vi.fn()} onOpenTriage={vi.fn()} onOpenPersonalInbox={vi.fn()} onTeamsChat={vi.fn()} onReplyEmail={vi.fn()} onOpenQuickStepsSettings={vi.fn()} onLogout={vi.fn()} onFindInKb={kb} onResolveClick={resolve} onOpenAccountsReport={vi.fn()} />);
    fireEvent.click(screen.getByTestId("button-compact-navigation"));
    expect(screen.queryByText("Tech Support Inbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Personal Email Inbox")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-compact-nav-email")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-compact-nav-teams")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-compact-nav-knowledge-base"));
    expect(kb).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId("button-compact-navigation"));
    fireEvent.click(screen.getByTestId("button-compact-nav-resolve"));
    expect(resolve).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId("button-user-profile"));
    expect(screen.queryByText("Quick Steps Settings")).not.toBeInTheDocument();
    expect(screen.getByText("Outlook handover & saved drafts")).toBeInTheDocument();
  });
  it("cannot mount settings or start recording through a stale Quick Steps entry point", () => {
    const complete = vi.fn();
    const hook = renderHook(() => useQuickStepActionRecorder());
    act(() => hook.result.current.startRecording(complete));
    expect(complete).toHaveBeenCalledWith(null);
    expect(hook.result.current.isRecording).toBe(false);
    expect(hook.result.current.recordAction({ type: "navigate", target: "home" })).toBe(false);
    const view = render(<QuickStepsSettingsDialog open onOpenChange={vi.fn()} />);
    expect(view.container).toBeEmptyDOMElement();
  });
  it("retains case correspondence without reply, forward or compose entry points", () => {
    const compose = vi.fn();
    render(<CaseEmailRail caseId="CASE-1" messages={[{ id: "m1", subject: "Retained customer evidence", from: "Customer", fromEmail: "customer@example.test", direction: "inbound" } as EmailMessage]} onCompose={compose} onOpenThread={vi.fn()} />);
    expect(screen.getByText("Retained customer evidence")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(compose).not.toHaveBeenCalled();
  });
});
