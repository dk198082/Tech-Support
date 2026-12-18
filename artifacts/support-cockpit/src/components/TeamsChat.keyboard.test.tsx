import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TeamsChat } from "./TeamsChat";

const mocks = vi.hoisted(() => ({
  createThread: vi.fn(),
  invalidateQueries: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  sendMessage: vi.fn(),
  threadCanSend: true,
  threadsError: null as Error | null,
  threadMembers: [{
    id: "bobby-tait",
    displayName: "Bobby Tait",
    email: "btait@tiniusolsen.com",
  }] as Array<{ id: string; displayName: string; email: string }>,
  createdThread: null as null | {
    id: string;
    label: string;
    isLegacy: boolean;
    canSend: boolean;
    participants: [];
    updatedAt: string;
  },
}));

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  vi.clearAllMocks();
  mocks.threadCanSend = true;
  mocks.threadsError = null;
  mocks.threadMembers = [{
    id: "bobby-tait",
    displayName: "Bobby Tait",
    email: "btait@tiniusolsen.com",
  }];
  mocks.createdThread = null;
});

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}));

vi.mock("@workspace/api-client-react", () => ({
  getGetMicrosoftAuthStatusQueryKey: () => ["microsoft-auth"],
  getListDirectoryUsersQueryKey: () => ["directory-users"],
  getListTeamsThreadMembersQueryKey: () => ["teams-members"],
  getListTeamsThreadMessagesQueryKey: () => ["teams-messages"],
  getListTeamsThreadsQueryKey: () => ["teams-threads"],
  useCreateCaseLog: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateTeamsThread: () => ({ mutate: mocks.createThread, isPending: false }),
  useDisconnectMicrosoftAccount: () => ({ mutate: vi.fn(), isPending: false }),
  useGetMicrosoftAuthStatus: () => ({ data: { configured: false, connected: false } }),
  useListDirectoryUsers: () => ({
    data: [
      {
        id: "bobby-tait",
        displayName: "Bobby Tait",
        email: "btait@tiniusolsen.com",
        jobTitle: "Support Engineer",
        department: "Support",
      },
      {
        id: "sanjay-pathak",
        displayName: "Sanjay Pathak",
        email: "spathak@tiniusolsen.com",
        jobTitle: "Engineering Manager",
        department: "Engineering",
      },
    ],
  }),
  useListTeamsThreadMembers: () => ({ data: mocks.threadMembers }),
  useListTeamsThreadMessages: () => ({ data: [] }),
  useListTeamsThreads: () => ({
    data: mocks.threadsError ? undefined : [
      ...(mocks.createdThread ? [mocks.createdThread] : []),
      {
        id: "legacy",
        label: "Case discussion",
        isLegacy: true,
        canSend: mocks.threadCanSend,
        participants: [],
        updatedAt: "2026-08-20T00:00:00.000Z",
      },
    ],
    isError: Boolean(mocks.threadsError),
    error: mocks.threadsError,
  }),
  useSendTeamsThreadMessage: () => ({ mutate: mocks.sendMessage, isPending: false }),
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

describe("TeamsChat keyboard recipient selector", () => {
  it("shows a clear history error instead of an empty-thread message", () => {
    mocks.threadsError = new Error("Case thread history is unavailable (Graph app access returned HTTP 403).");
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={vi.fn()}
      />,
    );

    expect(screen.getByText(/case thread history is unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/no discussion threads yet/i)).not.toBeInTheDocument();
  });

  it("shows non-members the thread history but disables editing controls", async () => {
    mocks.threadCanSend = false;
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={vi.fn()}
      />,
    );

    expect(await screen.findByTestId("teams-read-only-notice")).toHaveTextContent(/view this discussion history/i);
    expect(screen.getByTestId("input-teams-message")).toBeDisabled();

    fireEvent.click(screen.getByTestId("button-teams-members-menu"));
    expect(screen.queryByTestId("button-add-teams-members")).not.toBeInTheDocument();
  });

  it("shows a compact member count that opens the current-member list and add action", () => {
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Internal — CASE-1065/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("badge-teams-live")).not.toBeInTheDocument();

    const panel = screen.getByTestId("panel-teams-recipient");
    expect(screen.getByTestId("heading-teams-members")).toHaveTextContent("Members of Thread");
    const memberButton = within(panel).getByTestId("button-teams-members-menu");
    expect(memberButton).toHaveTextContent("1");
    expect(memberButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("panel-teams-participants")).not.toBeInTheDocument();

    fireEvent.click(memberButton);

    expect(memberButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("People (1)")).toBeInTheDocument();
    expect(within(screen.getByTestId("panel-teams-participants")).getByText("Bobby Tait")).toBeInTheDocument();
    expect(screen.getByTestId("button-add-teams-members")).toHaveTextContent("Add members");
  });

  it("prompts for assignment when a normal reply goes to multiple existing thread members", () => {
    mocks.threadMembers = [
      { id: "bobby-tait", displayName: "Bobby Tait", email: "btait@tiniusolsen.com" },
      { id: "sanjay-pathak", displayName: "Sanjay Pathak", email: "spathak@tiniusolsen.com" },
    ];
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId("input-teams-message"), { target: { value: "Can you both review this?" } });
    fireEvent.click(screen.getByTestId("btn-teams-send"));

    expect(screen.getByTestId("recipient-assignment-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("recipient-assignment-option-btait@tiniusolsen.com")).toBeInTheDocument();
    expect(screen.getByTestId("recipient-assignment-option-spathak@tiniusolsen.com")).toBeInTheDocument();
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it("keeps multiple selected colleagues visible and closes the existing-thread selector with Enter", async () => {
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("button-teams-members-menu"));
    fireEvent.click(screen.getByTestId("button-add-teams-members"));
    const search = screen.getByTestId("input-teams-recipient-search");
    await act(async () => search.focus());
    fireEvent.change(search, { target: { value: "Bobby" } });
    fireEvent.keyDown(search, { key: "Enter" });

    await waitFor(() => {
      const bobbyOption = screen.getByRole("option", { name: /Bobby Tait/i });
      expect(bobbyOption).toHaveAttribute("aria-selected", "true");
      expect(within(bobbyOption).getByText("Selected")).toBeInTheDocument();
    });

    fireEvent.change(search, { target: { value: "Sanjay" } });
    fireEvent.keyDown(search, { key: "Enter" });

    await waitFor(() => {
      const sanjayOption = screen.getByRole("option", { name: /Sanjay Pathak/i });
      expect(sanjayOption).toHaveAttribute("aria-selected", "true");
      expect(within(sanjayOption).getByText("Selected")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Remove Bobby Tait")).toBeInTheDocument();
    expect(screen.getByLabelText("Remove Sanjay Pathak")).toBeInTheDocument();

    fireEvent.keyDown(search, { key: "Enter" });

    await waitFor(() => {
      expect(screen.queryByRole("option", { name: /Sanjay Pathak/i })).not.toBeInTheDocument();
      expect(search).not.toHaveFocus();
    });
  });

  it("keeps the internal-user dropdown above the messages panel", async () => {
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={vi.fn()}
      />,
    );

    const recipientPanel = screen.getByTestId("panel-teams-recipient");
    expect(recipientPanel).toHaveClass("relative", "z-20", "overflow-visible");
    expect(screen.getByTestId("panel-teams-message")).toHaveClass("relative", "z-0");

    fireEvent.click(screen.getByTestId("button-teams-members-menu"));
    fireEvent.click(screen.getByTestId("button-add-teams-members"));
    const search = screen.getByTestId("input-teams-recipient-search");
    await act(async () => search.focus());

    expect(screen.getByRole("listbox", { name: "" })).toHaveClass("z-[60]");
  });

  it("highlights a colleague, selects them with Enter, and starts the ready discussion with Enter", async () => {
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("button-create-teams-thread"));
    fireEvent.change(screen.getByTestId("input-teams-thread-label"), {
      target: { value: "Engineering escalation" },
    });

    const search = screen.getByTestId("input-teams-recipient-search");
    await act(async () => search.focus());
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowUp" });

    const bobbyOption = screen.getByRole("option", { name: /Bobby Tait/i });
    expect(bobbyOption).toHaveAttribute("data-highlighted", "true");
    expect(bobbyOption).toHaveAttribute("aria-selected", "false");

    fireEvent.keyDown(search, { key: "Enter" });

    expect(screen.getByLabelText("Remove Bobby Tait")).toBeInTheDocument();
    await waitFor(() => {
      const selectedBobbyOption = screen.getByRole("option", { name: /Bobby Tait/i });
      expect(selectedBobbyOption).toHaveAttribute("aria-selected", "true");
      expect(within(selectedBobbyOption).getByText("Selected")).toBeInTheDocument();
    });
    expect(screen.getByTestId("button-confirm-teams-thread")).toBeEnabled();

    fireEvent.keyDown(search, { key: "Enter" });

    expect(mocks.createThread).toHaveBeenCalledWith(
      {
        caseId: "CASE-1065",
        data: {
          label: "Engineering escalation",
          recipientEmails: ["btait@tiniusolsen.com"],
        },
      },
      expect.any(Object),
    );
  });

  it("requires an assignee choice for multiple Teams recipients and applies the selected colleague only after delivery", async () => {
    const onLoopInDept = vi.fn();
    mocks.sendMessage.mockImplementation((_input, callbacks) => {
      callbacks.onSuccess({ deliveredVia: "teams" });
    });
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        assignedTo="spathak@tiniusolsen.com"
        onLoopInDept={onLoopInDept}
      />,
    );

    fireEvent.click(screen.getByTestId("button-teams-members-menu"));
    fireEvent.click(screen.getByTestId("button-add-teams-members"));
    const search = screen.getByTestId("input-teams-recipient-search");
    fireEvent.change(search, { target: { value: "Bobby" } });
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.change(search, { target: { value: "Sanjay" } });
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.change(screen.getByTestId("input-teams-message"), { target: { value: "Please investigate." } });
    fireEvent.click(screen.getByTestId("btn-teams-send"));

    expect(screen.getByTestId("recipient-assignment-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("recipient-assignment-option-spathak@tiniusolsen.com").querySelector("input")).toBeChecked();
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(onLoopInDept).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("button-cancel-recipient-assignment"));
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(onLoopInDept).not.toHaveBeenCalled();
    expect(screen.getByTestId("input-teams-message")).toHaveValue("Please investigate.");

    fireEvent.click(screen.getByTestId("btn-teams-send"));
    fireEvent.click(screen.getByTestId("recipient-assignment-option-spathak@tiniusolsen.com"));
    fireEvent.click(screen.getByTestId("button-confirm-recipient-assignment"));

    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    expect(onLoopInDept).toHaveBeenCalledWith(
      "spathak@tiniusolsen.com",
      "Please investigate.",
      expect.objectContaining({ description: expect.stringContaining("Bobby Tait, Sanjay Pathak") }),
      expect.objectContaining({ dept: "Sanjay Pathak" }),
    );
  });

  it("does not change case ownership when the Teams send fails", async () => {
    const onLoopInDept = vi.fn();
    mocks.sendMessage.mockImplementation((_input, callbacks) => {
      callbacks.onError({ data: { error: "Delivery failed" } });
    });
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={onLoopInDept}
      />,
    );

    fireEvent.click(screen.getByTestId("button-teams-members-menu"));
    fireEvent.click(screen.getByTestId("button-add-teams-members"));
    const search = screen.getByTestId("input-teams-recipient-search");
    fireEvent.change(search, { target: { value: "Bobby" } });
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.change(screen.getByTestId("input-teams-message"), { target: { value: "Please investigate." } });
    fireEvent.click(screen.getByTestId("btn-teams-send"));

    expect(screen.queryByTestId("recipient-assignment-dialog")).not.toBeInTheDocument();
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    expect(onLoopInDept).not.toHaveBeenCalled();
    expect(screen.getByTestId("input-teams-message")).toHaveValue("Please investigate.");
  });

  it("keeps new-thread recipients for the first message so multi-recipient assignment is prompted", async () => {
    mocks.createThread.mockImplementation((_input, callbacks) => {
      mocks.createdThread = {
        id: "new-thread",
        label: "Engineering escalation",
        isLegacy: false,
        canSend: true,
        participants: [],
        updatedAt: "2026-08-20T00:00:00.000Z",
      };
      callbacks.onSuccess(mocks.createdThread);
    });
    render(
      <TeamsChat
        caseId="CASE-1065"
        caseTitle="Test case"
        onLoopInDept={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("button-create-teams-thread"));
    fireEvent.change(screen.getByTestId("input-teams-thread-label"), {
      target: { value: "Engineering escalation" },
    });
    const search = screen.getByTestId("input-teams-recipient-search");
    fireEvent.change(search, { target: { value: "Bobby" } });
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.change(search, { target: { value: "Sanjay" } });
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.click(screen.getByTestId("button-confirm-teams-thread"));

    await waitFor(() => {
      expect(screen.getByTestId("input-teams-message")).toBeEnabled();
      expect(screen.getByTestId("btn-teams-send")).toHaveAttribute("aria-label", "Send message to Engineering escalation");
    });

    fireEvent.change(screen.getByTestId("input-teams-message"), { target: { value: "Please investigate." } });
    fireEvent.click(screen.getByTestId("btn-teams-send"));

    expect(screen.getByTestId("recipient-assignment-dialog")).toBeInTheDocument();
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });
});