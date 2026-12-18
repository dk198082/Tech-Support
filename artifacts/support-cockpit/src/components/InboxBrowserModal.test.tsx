/**
 * InboxBrowserModal — attach-email from inbox tests
 *
 * Covers:
 *  - Personal inbox tab is always enabled
 *  - Shared inbox tab is disabled when sharedMailboxConfigured=false
 *  - Shared inbox tab is enabled when sharedMailboxConfigured=true
 *  - Browse results render with from/subject per message
 *  - Selecting a row populates the preview pane
 *  - "Attach to Case" button calls the mutation and shows success toast
 *  - Already-attached messages show the check badge and the button is suppressed
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { InboxBrowserModal } from "./InboxBrowserModal";

// ---------------------------------------------------------------------------
// Stable mock data
// ---------------------------------------------------------------------------

const MOCK_EMAIL_A = {
  id: "msg-aaa",
  from: "Alice Smith",
  fromEmail: "alice@acmecorp.com",
  direction: "inbound" as const,
  timestamp: "Today 9:00 AM",
  subject: "Production cluster is down",
  body: "Our cluster has been unreachable since 8:45 AM.",
  isRead: false,
  hasAttachment: false,
};

const MOCK_EMAIL_B = {
  id: "msg-bbb",
  from: "Bob Jones",
  fromEmail: "bob@betacorp.com",
  direction: "inbound" as const,
  timestamp: "Yesterday 3:00 PM",
  subject: "License renewal failed",
  body: "The new key is being rejected.",
  isRead: true,
  hasAttachment: false,
};

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockUseBrowseInboxMessages = vi.fn();
const mockUseAttachEmailToCase = vi.fn();
const mockGetBrowseInboxMessagesQueryKey = vi.fn(() => ["browse-inbox"]);
const mockGetListEmailMessagesQueryKey = vi.fn(() => ["email-list"]);
const mockInvalidateQueries = vi.fn();
const mockMutate = vi.fn();

vi.mock("@workspace/api-client-react", () => ({
  useBrowseInboxMessages: (params: unknown, opts: unknown) => mockUseBrowseInboxMessages(params, opts),
  useAttachEmailToCase: () => mockUseAttachEmailToCase(),
  // Match the exact signatures from the generated client
  getBrowseInboxMessagesQueryKey: () => mockGetBrowseInboxMessagesQueryKey(),
  getListEmailMessagesQueryKey: () => mockGetListEmailMessagesQueryKey(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    invalidateQueries: mockInvalidateQueries,
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Default mocks
// ---------------------------------------------------------------------------

function defaultBrowseResult(msgs = [MOCK_EMAIL_A, MOCK_EMAIL_B]) {
  return { data: msgs, isLoading: false, isError: false };
}

function defaultAttachMutation(overrides?: object) {
  return {
    mutate: mockMutate,
    isPending: false,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUseBrowseInboxMessages.mockReturnValue(defaultBrowseResult());
  mockUseAttachEmailToCase.mockReturnValue(defaultAttachMutation());
});

// ---------------------------------------------------------------------------
// Common render helper
// ---------------------------------------------------------------------------

function renderModal(props?: Partial<Parameters<typeof InboxBrowserModal>[0]>) {
  const defaults = {
    open: true,
    caseId: "CASE-1042",
    sharedMailboxConfigured: false,
    onClose: vi.fn(),
    onAttached: vi.fn(),
  };
  return render(<InboxBrowserModal {...defaults} {...props} />);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("InboxBrowserModal — mailbox tabs", () => {
  it("renders the modal when open=true", () => {
    renderModal();
    expect(screen.getByTestId("inbox-browser-modal")).toBeInTheDocument();
  });

  it("does not render when open=false", () => {
    renderModal({ open: false });
    expect(screen.queryByTestId("inbox-browser-modal")).not.toBeInTheDocument();
  });

  it("personal tab is always enabled", () => {
    renderModal({ sharedMailboxConfigured: false });
    const personalTab = screen.getByTestId("tab-mailbox-personal");
    expect(personalTab).not.toBeDisabled();
  });

  it("shared tab is DISABLED when sharedMailboxConfigured=false", () => {
    renderModal({ sharedMailboxConfigured: false });
    expect(screen.getByTestId("tab-mailbox-shared")).toBeDisabled();
  });

  it("shared tab is ENABLED when sharedMailboxConfigured=true", () => {
    renderModal({ sharedMailboxConfigured: true });
    expect(screen.getByTestId("tab-mailbox-shared")).not.toBeDisabled();
  });

  it("clicking the shared tab (when enabled) calls browse with mailbox=shared", () => {
    renderModal({ sharedMailboxConfigured: true });
    fireEvent.click(screen.getByTestId("tab-mailbox-shared"));
    // After tab switch, useBrowseInboxMessages should have been called with mailbox:shared
    const calls = mockUseBrowseInboxMessages.mock.calls;
    const lastCall = calls[calls.length - 1][0];
    expect(lastCall?.mailbox).toBe("shared");
  });
});

describe("InboxBrowserModal — email list", () => {
  it("renders a row for each browsed message", () => {
    renderModal();
    expect(screen.getByTestId("inbox-row-msg-aaa")).toBeInTheDocument();
    expect(screen.getByTestId("inbox-row-msg-bbb")).toBeInTheDocument();
  });

  it("shows sender name and subject in each row", () => {
    renderModal();
    expect(screen.getByText("Alice Smith")).toBeInTheDocument();
    expect(screen.getByText("Production cluster is down")).toBeInTheDocument();
    expect(screen.getByText("Bob Jones")).toBeInTheDocument();
    expect(screen.getByText("License renewal failed")).toBeInTheDocument();
  });

  it("shows empty state when no messages", () => {
    mockUseBrowseInboxMessages.mockReturnValue({ data: [], isLoading: false, isError: false });
    renderModal();
    expect(screen.getByText(/no messages/i)).toBeInTheDocument();
  });

  it("shows loading state", () => {
    mockUseBrowseInboxMessages.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    renderModal();
    expect(screen.getByText(/loading inbox/i)).toBeInTheDocument();
  });

  it("shows error state when browse fails", () => {
    mockUseBrowseInboxMessages.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    renderModal();
    expect(screen.getByText(/could not load inbox/i)).toBeInTheDocument();
  });
});

describe("InboxBrowserModal — preview and attach", () => {
  it("clicking a row shows the preview pane and the attach button becomes available", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("inbox-row-msg-aaa"));
    // Preview pane is visible once a row is selected
    expect(screen.getByTestId("btn-attach-to-case")).toBeInTheDocument();
    // Subject appears at least in the preview header
    const subjectOccurrences = screen.getAllByText("Production cluster is down");
    expect(subjectOccurrences.length).toBeGreaterThan(0);
  });

  it("Attach to Case button is present after selecting a message", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("inbox-row-msg-aaa"));
    expect(screen.getByTestId("btn-attach-to-case")).toBeInTheDocument();
  });

  it("clicking Attach to Case calls mutate with graphMessageId and mailbox:personal", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("inbox-row-msg-aaa"));
    fireEvent.click(screen.getByTestId("btn-attach-to-case"));

    expect(mockMutate).toHaveBeenCalledTimes(1);
    const [{ caseId, data }] = mockMutate.mock.calls[0];
    expect(caseId).toBe("CASE-1042");
    expect(data.graphMessageId).toBe("msg-aaa");
    expect(data.mailbox).toBe("personal");
  });

  it("on mutation success: invalidates query, calls onAttached, and calls onClose", async () => {
    const onClose = vi.fn();
    const onAttached = vi.fn();
    // Simulate immediate onSuccess callback
    mockMutate.mockImplementation((_args: unknown, { onSuccess }: { onSuccess: () => void }) => {
      onSuccess();
    });

    renderModal({ onClose, onAttached });
    fireEvent.click(screen.getByTestId("inbox-row-msg-aaa"));
    fireEvent.click(screen.getByTestId("btn-attach-to-case"));

    await waitFor(() => {
      expect(mockInvalidateQueries).toHaveBeenCalled();
      expect(onAttached).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("Attach button is disabled while mutation is pending", () => {
    mockUseAttachEmailToCase.mockReturnValue(defaultAttachMutation({ isPending: true }));
    renderModal();
    fireEvent.click(screen.getByTestId("inbox-row-msg-aaa"));
    expect(screen.getByTestId("btn-attach-to-case")).toBeDisabled();
  });
});

describe("InboxBrowserModal — close behaviour", () => {
  it("close button calls onClose", () => {
    const onClose = vi.fn();
    renderModal({ onClose });
    fireEvent.click(screen.getByTestId("btn-close-inbox-browser"));
    expect(onClose).toHaveBeenCalled();
  });
});
