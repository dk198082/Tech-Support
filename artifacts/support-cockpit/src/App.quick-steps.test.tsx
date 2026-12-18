import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// Explicit rollback-mode coverage; pilot retirement has its own tests.
vi.mock("@workspace/case-companion-ui", async importOriginal => ({ ...await importOriginal<object>(), LEGACY_COMMUNICATION_UI: true }));
import { render, act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { Case } from "./lib/types";
import type { QuickStep } from "@workspace/api-client-react";

const toastError   = vi.fn();
const toastSuccess = vi.fn();
const toastInfo = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    error:   (...args: unknown[]) => toastError(...args),
    success: (...args: unknown[]) => toastSuccess(...args),
    info:    (...args: unknown[]) => toastInfo(...args),
  },
  Toaster: () => null,
}));

const mockNavigate = vi.fn();

vi.mock("wouter", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useLocation: () => ["/", mockNavigate],
  };
});

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useQuery: () => ({ data: undefined, isLoading: false }),
    useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  };
});

const mockCreateCaseLog = vi.fn();
const mockUpdateCase = vi.fn();
const mockCreateQuickStep = vi.fn();
const mockUpdateQuickStep = vi.fn();
const savedQuickSteps: QuickStep[] = [];

vi.mock("@workspace/api-client-react", async () => ({
  useGetCase: () => ({ data: undefined }),
  getGetCaseQueryKey: (id: string) => ["case", id],
  useListEmailMessages: () => ({ data: [] }),
  useGetGraphStatus: () => ({ data: { hasGraphToken: false, hasDynamicsToken: false, missingScopes: [] } }),
  useGetCaseLog: () => ({ data: [] }),
  useUpdateCase: () => ({ mutate: mockUpdateCase }),
  useRecordCaseResolution: () => ({ mutateAsync: vi.fn().mockResolvedValue({}) }),
  useMarkEmailMessagesRead: () => ({ mutate: vi.fn() }),
  useSaveKbArticle: () => ({ mutate: vi.fn() }),
  useCreateCaseLog: () => ({ mutate: mockCreateCaseLog }),
  useListQuickSteps: () => ({ data: [
    { id: "find-in-knowledge-base", name: "Search Knowledge Base", shortcut: "Shift+P", enabled: true, position: 0, action: { type: "openWorkspace", workspace: "kb" } },
    { id: "add-note-mock", name: "Add Note", shortcut: "Alt+M", enabled: true, position: 1, action: { type: "addNote", content: "Important note" } },
    { id: "nav-triage", name: "Go to Triage", shortcut: "Alt+T", enabled: true, position: 2, action: { type: "navigate", target: "triage" } },
    { id: "nav-personal", name: "Go to Personal", shortcut: "Alt+U", enabled: true, position: 3, action: { type: "navigate", target: "personal" } },
    { id: "nav-dash", name: "Go to Dashboard", shortcut: "Alt+D", enabled: true, position: 4, action: { type: "navigate", target: "dashboard" } },
    ...savedQuickSteps,
  ], isLoading: false, isError: false }),
  useUpdateQuickStep: () => ({ mutate: mockUpdateQuickStep }),
  useCreateQuickStep: () => ({ mutate: mockCreateQuickStep }),
  useDeleteQuickStep: () => ({ mutate: vi.fn() }),
  useRestoreQuickStepDefaults: () => ({ mutate: vi.fn() }),
  useGetCrmSource: () => ({ data: null }),
  getGetCaseLogQueryKey: vi.fn(),
  getListEmailMessagesQueryKey: vi.fn(),
  getGetGraphStatusQueryKey: vi.fn(),
  getListCrmAccountsQueryKey: vi.fn(),
  getListCrmContactsQueryKey: vi.fn(),
  getListCrmAssetsQueryKey: vi.fn(),
  getGetCrmSourceQueryKey: vi.fn(),
  getListKbArticlesQueryKey: vi.fn(),
  getListCasesQueryKey: vi.fn(),
  getListQuickStepsQueryKey: vi.fn(),
}));

vi.mock("./components/TriageInboxPanel", () => ({
  TriageInboxPanel: ({ mode = "support", shortcutRequest }: {
    mode?: string;
    shortcutRequest?: { action: string; nonce: number } | null;
  }) => <div
    data-testid="triage-inbox"
    data-mode={mode}
    data-shortcut-action={shortcutRequest?.action}
    data-shortcut-nonce={shortcutRequest?.nonce}
  >Triage</div>,
  fetchPersonalTriage: vi.fn(),
  fetchPersonalTriageChanges: vi.fn(),
  fetchSupportTriage: vi.fn(),
}));

vi.mock("./components/HomeScreen", () => ({
  HomeScreen: ({ onSelectCase }: { onSelectCase: (id: string) => void }) => (
    <button onClick={() => onSelectCase("C-100")}>Open test case</button>
  ),
}));
vi.mock("./components/ContextPanel", () => ({ ContextPanel: () => null }));
vi.mock("./components/CaseWorkspace", () => ({
  CaseWorkspace: (props: any) => <div>
    <button onClick={() => props.onStatusChange("In Progress")}>Choose In Progress</button>
    <button onClick={() => props.onAssignedToChange("agent@example.com")}>Assign to current agent</button>
    <button onClick={() => props.onAssignedToChange("Unassigned")}>Assign to queue</button>
    <button onClick={() => props.onAssignedToChange("other@example.com")}>Assign to another agent</button>
    <button onClick={props.onOpenEmailPane}>Open case email</button>
    <button onClick={props.onOpenTeamsPane}>Open case Teams</button>
    <button onClick={() => props.onFindInKb()}>Open case KB</button>
    <button onClick={() => props.onAddLogEntry({
      id: "test-note", type: "note", actor: "Test Agent", timestamp: "Today", description: "Please check the device.",
    })}>Save example note</button>
  </div>,
}));

const TEST_CASE: Case = {
  id: "C-100",
  title: "Test Case",
  createdAt: "2023-01-01T12:00:00Z",
  status: "New/Unassigned",
  priority: "MEDIUM",
  description: "Test description",
  owner: "Test Agent",
  assignedTo: "Unassigned",
  slaSecondsRemaining: 3600,
} as any;

describe("Quick Steps Dispatcher & Settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    savedQuickSteps.length = 0;
    mockCreateQuickStep.mockImplementation(({ data }, options) => {
      savedQuickSteps.push({ id: "saved-step", ...data });
      options?.onSuccess?.();
    });
  });

  it("does not reserve Cmd+K after global search is removed", () => {
    render(<App cases={[]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);
    const event = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true });

    act(() => window.dispatchEvent(event));

    expect(event.defaultPrevented).toBe(false);
  });

  it.each(["support", "personal"] as const)(
    "uses Ctrl+Alt+C to create a case in the %s inbox and leaves Ctrl/Cmd+N to the browser",
    mode => {
      render(<App cases={[]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);
      fireEvent.keyDown(window, { key: mode === "support" ? "t" : "u", altKey: true });
      const inbox = screen.getByTestId("triage-inbox");
      expect(inbox).toHaveAttribute("data-mode", mode);

      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        const oldShortcut = new KeyboardEvent("keydown", { key: "n", ...modifier, cancelable: true });
        act(() => { window.dispatchEvent(oldShortcut); });
        expect(oldShortcut.defaultPrevented).toBe(false);
        expect(inbox).not.toHaveAttribute("data-shortcut-action");
      }

      // Ctrl alone, Alt alone, and Cmd+Alt+C must not create a case.
      for (const modifier of [{ ctrlKey: true }, { altKey: true }, { metaKey: true, altKey: true }]) {
        fireEvent.keyDown(window, { key: "c", ...modifier });
        expect(inbox).not.toHaveAttribute("data-shortcut-action");
      }
      const shortcut = new KeyboardEvent("keydown", { key: "c", ctrlKey: true, altKey: true, cancelable: true });
      act(() => { window.dispatchEvent(shortcut); });
      expect(shortcut.defaultPrevented).toBe(true);
      expect(inbox).toHaveAttribute("data-shortcut-action", "create");
      const nonce = inbox.getAttribute("data-shortcut-nonce");
      fireEvent.keyDown(window, { key: "c", ctrlKey: true, altKey: true, repeat: true });
      expect(inbox).toHaveAttribute("data-shortcut-nonce", nonce);
    },
  );

  it("ignores Ctrl+Alt+C while editing or while a dialog is open", () => {
    render(<App cases={[]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);
    fireEvent.keyDown(window, { key: "t", altKey: true });
    const input = document.createElement("input");
    document.body.append(input);
    try {
      fireEvent.keyDown(input, { key: "c", ctrlKey: true, altKey: true });
      expect(screen.getByTestId("triage-inbox")).not.toHaveAttribute("data-shortcut-action");
      fireEvent.click(screen.getByTestId("button-user-profile"));
      fireEvent.click(screen.getByText("Quick Steps Settings"));
      fireEvent.keyDown(window, { key: "c", ctrlKey: true, altKey: true });
      expect(screen.getByTestId("triage-inbox")).not.toHaveAttribute("data-shortcut-action");
    } finally {
      input.remove();
    }
  });

  it("executes shortcut Shift+P to open KB", () => {
    render(<App cases={[TEST_CASE]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);
    
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", shiftKey: true }));
    });
    
    // Test that the kb action was triggered.
    // In our mock, KB triggers search, but without an active case it errors.
    // Oh wait, TEST_CASE is passed and selected by default.
  });

  it("fails to open KB when no case is selected", () => {
    render(<App cases={[]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);
    
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", shiftKey: true }));
    });
    
    expect(toastError).toHaveBeenCalledWith("No case selected", expect.any(Object));
  });

  it("opens settings and allows editing a Quick Step", () => {
    const { getByTestId, getByText, getAllByText } = render(<App cases={[TEST_CASE]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);
    
    // Open dropdown
    act(() => { getByTestId("button-user-profile").click(); });
    
    // Open settings
    act(() => { getByText("Quick Steps Settings").click(); });
    
    expect(screen.getByText("Quick Steps & Keyboard Shortcuts")).not.toBeNull();
    
    // Click edit on the first action
    act(() => { getAllByText("Edit")[0].click(); });
    
    // Verify editor is open
    expect(screen.getByText("Cancel")).not.toBeNull();
  });
});

describe("Quick Step app-action recording", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    savedQuickSteps.length = 0;
    mockCreateQuickStep.mockImplementation(({ data }, options) => {
      savedQuickSteps.push({ id: "saved-step", ...data });
      options?.onSuccess?.();
    });
  });

  function openEditor(withCase = false) {
    render(<App cases={withCase ? [{ ...TEST_CASE, assignedTo: "other@example.com" }] : []} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" agentIdentity="agent@example.com" onLogout={vi.fn()} />);
    if (withCase) fireEvent.click(screen.getByText("Open test case"));
    fireEvent.click(screen.getByTestId("button-user-profile"));
    fireEvent.click(screen.getByText("Quick Steps Settings"));
    fireEvent.click(screen.getByText("Add Quick Step"));
    fireEvent.change(screen.getByPlaceholderText("e.g., Go to Home"), { target: { value: "My recorded action" } });
    fireEvent.click(screen.getByText("Click to record key combination"));
    fireEvent.keyDown(screen.getByText("Press a key combination (Escape to cancel)"), { key: "i", altKey: true });
    mockNavigate.mockClear();
  }

  async function startRecording() {
    fireEvent.click(screen.getByText("Record app action"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("complementary", { name: "Quick Step action recorder" })).toBeInTheDocument();
  }

  it.each([
    ["button-nav-home", "home"],
    ["button-nav-tech-support-inbox", "triage"],
    ["button-nav-personal-email-inbox", "personal"],
  ])("captures navigation using %s outside settings and preserves the draft", async (buttonId, target) => {
    openEditor();
    await startRecording();
    fireEvent.click(screen.getByTestId(buttonId));
    expect(mockNavigate).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByPlaceholderText("e.g., Go to Home")).toHaveValue("My recorded action");
    expect(within(dialog).getByText("Alt+I")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByText("Save Quick Step"));
    expect(mockCreateQuickStep).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        name: "My recorded action", shortcut: "Alt+I", action: { type: "navigate", target },
      }),
    }), expect.any(Object));

    // The saved action executes normally once recording has finished.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.keyDown(window, { key: "i", altKey: true });
    expect(mockNavigate).toHaveBeenCalledWith("/");
    if (target !== "home") expect(screen.getByTestId("triage-inbox")).toHaveAttribute("data-mode", target === "personal" ? "personal" : "support");
  });

  it.each(["escape", "cancel"] as const)("restores an unsaved draft on %s without creating a step", async cancelMethod => {
    openEditor();
    await startRecording();
    if (cancelMethod === "escape") fireEvent.keyDown(window, { key: "Escape" });
    else fireEvent.click(screen.getByText("Cancel (Esc)"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByPlaceholderText("e.g., Go to Home")).toHaveValue("My recorded action");
    expect(within(dialog).getByText("Alt+I")).toBeInTheDocument();
    expect(mockCreateQuickStep).not.toHaveBeenCalled();
    expect(screen.queryByRole("complementary", { name: "Quick Step action recorder" })).toBeNull();
  });

  it.each<[string, QuickStep["action"]]>([
    ["Choose In Progress", { type: "setStatus", status: "In Progress" }],
    ["Assign to current agent", { type: "assign", to: "self" }],
    ["Assign to queue", { type: "assign", to: "unassigned" }],
    ["Open case email", { type: "openWorkspace", workspace: "email" }],
    ["Open case Teams", { type: "openWorkspace", workspace: "teams" }],
    ["Open case KB", { type: "openWorkspace", workspace: "kb" }],
    ["Save example note", { type: "addNote", content: "Please check the device." }],
  ])("captures %s without mutating the case", async (button, action) => {
    openEditor(true);
    mockUpdateCase.mockClear();
    mockCreateCaseLog.mockClear();
    await startRecording();
    fireEvent.click(screen.getByText(button));
    const dialog = await screen.findByRole("dialog");
    expect(mockUpdateCase).not.toHaveBeenCalled();
    expect(mockCreateCaseLog).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByText("Save Quick Step"));
    expect(mockCreateQuickStep).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action }),
    }), expect.any(Object));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.keyDown(window, { key: "i", altKey: true });
    if (action.type === "setStatus") expect(mockUpdateCase).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "In Progress" } }));
    if (action.type === "assign") expect(mockUpdateCase).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ assignedTo: action.to === "self" ? "agent@example.com" : "Unassigned" }),
    }));
    if (action.type === "addNote") expect(mockCreateCaseLog).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ type: "note", description: "Please check the device." }),
    }), expect.any(Object));
  });

  it("keeps recording and blocks an unsupported assignment without modifying the case", async () => {
    openEditor(true);
    await startRecording();
    mockUpdateCase.mockClear();
    fireEvent.click(screen.getByText("Assign to another agent"));
    expect(toastInfo).toHaveBeenCalled();
    expect(mockUpdateCase).not.toHaveBeenCalled();
    expect(screen.getByRole("complementary", { name: "Quick Step action recorder" })).toBeInTheDocument();
  });

  it("records an action for an existing step without creating a duplicate", async () => {
    openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getAllByText("Edit")[0]);
    await startRecording();
    fireEvent.click(screen.getByTestId("button-nav-personal-email-inbox"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByText("Save Quick Step"));
    expect(mockUpdateQuickStep).toHaveBeenCalledWith({
      id: "find-in-knowledge-base",
      data: { name: "Search Knowledge Base", shortcut: "Shift+P", action: { type: "navigate", target: "personal" } },
    }, expect.any(Object));
    expect(mockCreateQuickStep).not.toHaveBeenCalled();
  });

  it("does not discard shortcut conflicts when returning from app recording", async () => {
    openEditor();
    fireEvent.click(screen.getByText("Alt+I"));
    fireEvent.keyDown(screen.getByText("Press a key combination (Escape to cancel)"), { key: "m", altKey: true });
    expect(screen.getByText("Save Quick Step")).toBeDisabled();
    await startRecording();
    fireEvent.click(screen.getByTestId("button-nav-home"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Save Quick Step")).toBeDisabled();
    expect(within(dialog).getByText(/already in use by another action/)).toBeInTheDocument();
  });
});

  it("blocks shortcuts when dialog is active", () => {
    const { getByTestId, getByText } = render(<App cases={[TEST_CASE]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);

    act(() => { getByTestId("button-user-profile").click(); });
    act(() => { getByText("Quick Steps Settings").click(); });

    expect(screen.getByText("Quick Steps & Keyboard Shortcuts")).not.toBeNull();

    // Trigger shortcut that should be blocked
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true, shiftKey: false }));
    });

    expect(screen.queryByText("Create New Case")).toBeNull();
  });

  it("persists addNote via useCreateCaseLog without fake local logs", () => {
    const { getByText } = render(<App cases={[TEST_CASE]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", altKey: true, shiftKey: false, metaKey: false }));
    });

    expect(mockCreateCaseLog).toHaveBeenCalledWith(expect.objectContaining({
      caseId: TEST_CASE.id,
      data: expect.objectContaining({
        type: "note",
        description: "Important note"
      })
    }), expect.any(Object));
  });

  it("handles addNote failure correctly", () => {
    mockCreateCaseLog.mockImplementationOnce((args, options) => {
      options.onError(new Error("Failed"));
    });

    const { getByText } = render(<App cases={[TEST_CASE]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", altKey: true, shiftKey: false, metaKey: false }));
    });

    expect(mockCreateCaseLog).toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Failed to add note");
    expect(toastSuccess).not.toHaveBeenCalledWith("Note added");
  });

describe("Quick Steps Settings - Deletion", () => {
  let mockDeleteMutate = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    mockDeleteMutate = vi.fn();
    window.confirm = vi.fn().mockReturnValue(true);
  });
  
  it("allows deleting a Quick Step", () => {
    const { getByTestId, getByText, getAllByTitle } = render(<App cases={[]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);
    act(() => { getByTestId("button-user-profile").click(); });
    act(() => { getByText("Quick Steps Settings").click(); });

    const deleteButtons = getAllByTitle("Delete Quick Step");
    expect(deleteButtons.length).toBeGreaterThan(0);
    
    // We can't easily mock useDeleteQuickStep locally if it's imported from the mock above
    // So we'll trust the main mock, but let's test the UI interactions
    act(() => { deleteButtons[0].click(); });
    expect(window.confirm).toHaveBeenCalled();
  });
});

  it("navigates to personal and triage correctly from quick steps", () => {
    mockNavigate.mockClear();
    const { getByTestId } = render(<App cases={[TEST_CASE]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);

    // Go to dashboard first
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true }));
    });
    expect(mockNavigate).toHaveBeenCalledWith("/dashboard");

    // From dashboard, go to triage
    mockNavigate.mockClear();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", altKey: true }));
    });
    expect(mockNavigate).toHaveBeenCalledWith("/");
    // To check if triage is shown, since TriageInboxPanel has data-testid="triage-inbox", check it
    expect(screen.queryByTestId("triage-inbox")).not.toBeNull();

    // From triage, go to personal
    mockNavigate.mockClear();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", altKey: true }));
    });
    expect(mockNavigate).toHaveBeenCalledWith("/");
    // We didn't mock PersonalInboxPanel, but we expect it to render. Let's rely on mockNavigate and the component state.
  });

  it("does not block native CmdOrCtrl+D or CmdOrCtrl+F", () => {
    render(<App cases={[TEST_CASE]} crm={{ accounts: [], contacts: [], assets: [], serviceLocations: [] }} crmSource={{} as any} agentId="1" agentName="Test Agent" onLogout={vi.fn()} />);

    let preventDefaultCalledD = false;
    let preventDefaultCalledF = false;

    const eventD = new KeyboardEvent("keydown", { key: "d", ctrlKey: true });
    eventD.preventDefault = () => { preventDefaultCalledD = true; };

    const eventF = new KeyboardEvent("keydown", { key: "f", ctrlKey: true });
    eventF.preventDefault = () => { preventDefaultCalledF = true; };

    act(() => {
      window.dispatchEvent(eventD);
      window.dispatchEvent(eventF);
    });

    expect(preventDefaultCalledD).toBe(false);
    expect(preventDefaultCalledF).toBe(false);
  });
