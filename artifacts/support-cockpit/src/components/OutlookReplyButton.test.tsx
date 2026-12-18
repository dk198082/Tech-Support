import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const bridge = vi.hoisted(() => ({
  embedded: true,
  state: { available: true, caseId: "CASE-A" as string | null, selectedMessageId: "msg-1" as string | undefined, subject: "Printer offline", busy: false, status: "" },
  openState: { caseId: null as string | null, busy: false, status: "" },
  request: vi.fn(),
  openMessage: vi.fn(),
}));
vi.mock("../lib/outlook-workspace", () => ({
  isOutlookWorkspace: () => bridge.embedded,
  getOutlookReplyState: () => bridge.state,
  subscribeOutlookReplyState: () => () => {},
  getOutlookOpenMessageState: () => bridge.openState,
  subscribeOutlookOpenMessageState: () => () => {},
  requestOutlookReply: bridge.request,
  requestOutlookOpenMessage: bridge.openMessage,
}));
import { OutlookReplyButton } from "./OutlookReplyButton";

afterEach(() => {
  cleanup();
  bridge.embedded = true;
  bridge.state = { available: true, caseId: "CASE-A", selectedMessageId: "msg-1", subject: "Printer offline", busy: false, status: "" };
  bridge.openState = { caseId: null, busy: false, status: "" };
  bridge.request.mockReset();
  bridge.openMessage.mockReset();
  vi.unstubAllGlobals();
});

describe("compact Outlook reply action", () => {
  it("names the source case and email and asks the host to reply", () => {
    render(<OutlookReplyButton viewedCaseId="CASE-A" />);
    const button = screen.getByTestId("button-outlook-reply");
    expect(button.getAttribute("aria-label")).toBe("Reply in Outlook to the selected email for CASE-A · Printer offline");
    expect(button.textContent).toBe("Reply in Outlook");
    fireEvent.click(button);
    expect(bridge.request).toHaveBeenCalledWith("CASE-A");
  });

  it("is hidden while browsing a different case, when unavailable, or outside Outlook", () => {
    const view = render(<OutlookReplyButton viewedCaseId="CASE-OTHER" />);
    expect(screen.queryByTestId("button-outlook-reply")).toBeNull();
    bridge.state = { ...bridge.state, available: false };
    view.rerender(<OutlookReplyButton viewedCaseId="CASE-A" />);
    expect(screen.queryByTestId("button-outlook-reply")).toBeNull();
    bridge.state = { ...bridge.state, available: true };
    bridge.embedded = false;
    view.rerender(<OutlookReplyButton viewedCaseId="CASE-A" />);
    expect(screen.queryByTestId("button-outlook-reply")).toBeNull();
  });

  it("shows busy and status with the case named", () => {
    bridge.state = { ...bridge.state, busy: true, status: "Reply opened." };
    render(<OutlookReplyButton viewedCaseId="CASE-A" />);
    const button = screen.getByTestId("button-outlook-reply") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("Opening…");
    expect(screen.getByTestId("status-outlook-reply").textContent).toBe("CASE-A: Reply opened.");
  });

  it("lets the agent choose among multiple linked emails and explains inaccessible personal-mailbox messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      caseId: "CASE-A",
      sources: [
        {
          messageId: "msg-1",
          mailboxEmail: "support@example.com",
          mailboxKind: "support",
          subject: "Printer offline",
          from: "Customer A",
          timestamp: "2026-12-15T10:00:00Z",
          accessible: true,
        },
        {
          messageId: "msg-2",
          mailboxEmail: "support@example.com",
          mailboxKind: "support",
          subject: "Follow-up diagnostic log",
          from: "Customer A",
          timestamp: "2026-12-15T11:00:00Z",
          accessible: true,
        },
        {
          messageId: "msg-3",
          mailboxEmail: "creator@example.com",
          mailboxKind: "other_personal",
          subject: "Private note to creator",
          from: "Customer A",
          timestamp: "2026-12-15T09:00:00Z",
          accessible: false,
          inaccessibleReason: "This email is in another agent's personal mailbox and cannot be opened as a native reply from your Outlook account.",
        },
      ],
    })));

    render(<OutlookReplyButton viewedCaseId="CASE-A" />);
    await waitFor(() => expect(screen.getByTestId("button-outlook-reply").getAttribute("aria-expanded")).toBe("false"));

    fireEvent.click(screen.getByTestId("button-outlook-reply"));
    expect(bridge.request).not.toHaveBeenCalled();
    expect(screen.getByTestId("outlook-reply-source-picker")).toBeTruthy();

    // Inaccessible personal mailbox message is explained and has no reply button.
    expect(screen.getByTestId("text-inaccessible-source-msg-3").textContent).toContain("another agent's personal mailbox");
    expect(screen.queryByTestId("button-reply-source-msg-3")).toBeNull();

    // Choosing a non-highlighted accessible email asks Outlook to open that exact email.
    fireEvent.click(screen.getByTestId("button-reply-source-msg-2"));
    expect(bridge.openMessage).toHaveBeenCalledWith("CASE-A", "msg-2", "Follow-up diagnostic log");
  });

  it("surfaces cross-case open-message status and fallback errors without leaking to other cases", async () => {
    bridge.state = { available: false, caseId: null, selectedMessageId: undefined, subject: "", busy: false, status: "" };
    bridge.openState = {
      caseId: "CASE-OTHER",
      busy: false,
      status: "This Outlook client cannot jump directly to \"Calibration\". Select it in Outlook.",
    };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      caseId: "CASE-OTHER",
      sources: [
        {
          messageId: "msg-other-1",
          mailboxEmail: "support@example.com",
          mailboxKind: "support",
          subject: "Calibration",
          from: "Customer B",
          timestamp: "2026-12-15T10:00:00Z",
          accessible: true,
        },
      ],
    })));

    const view = render(<OutlookReplyButton viewedCaseId="CASE-OTHER" />);
    await waitFor(() => expect(screen.getByTestId("button-outlook-reply")).toBeTruthy());
    expect(screen.getByTestId("status-outlook-reply").textContent).toContain("CASE-OTHER: This Outlook client cannot jump directly");

    // Switching to another case does not leak CASE-OTHER's status.
    bridge.state = { available: true, caseId: "CASE-A", selectedMessageId: "msg-1", subject: "Printer offline", busy: false, status: "" };
    view.rerender(<OutlookReplyButton viewedCaseId="CASE-A" />);
    expect(screen.getByTestId("status-outlook-reply").textContent).toBe("");
  });

  it("hides the search input when a case has 5 or fewer linked emails and hides the accessible toggle when all are accessible", async () => {
    const fiveSources = Array.from({ length: 5 }, (_, i) => ({
      messageId: `msg-${i + 1}`,
      mailboxEmail: "support@example.com",
      mailboxKind: "support" as const,
      subject: `Thread message ${i + 1}`,
      from: `Customer ${i + 1}`,
      timestamp: `2026-12-15T1${i}:00:00Z`,
      accessible: true,
    }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ caseId: "CASE-A", sources: fiveSources })));

    render(<OutlookReplyButton viewedCaseId="CASE-A" />);
    await waitFor(() => expect(screen.getByTestId("button-outlook-reply").getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(screen.getByTestId("button-outlook-reply"));

    expect(screen.getByTestId("outlook-reply-source-picker")).toBeTruthy();
    expect(screen.queryByTestId("input-outlook-reply-filter")).toBeNull();
    expect(screen.queryByTestId("toggle-outlook-reply-accessible-only")).toBeNull();
  });

  it("filters by subject or sender when a case has more than 5 linked emails", async () => {
    const sixSources = [
      {
        messageId: "msg-1",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Printer offline",
        from: "Alice Rivera",
        timestamp: "2026-12-15T08:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-2",
        mailboxEmail: "agent@example.com",
        mailboxKind: "personal" as const,
        subject: "Firmware update notes",
        from: "Bob Chen",
        timestamp: "2026-12-15T09:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-3",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Calibration error log",
        from: "Carol Diaz",
        timestamp: "2026-12-15T10:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-4",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Replacement part quote",
        from: "Dan Patel",
        timestamp: "2026-12-15T11:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-5",
        mailboxEmail: "other@example.com",
        mailboxKind: "other_personal" as const,
        subject: "Private escalation",
        from: "Eve Kim",
        timestamp: "2026-12-15T12:00:00Z",
        accessible: false,
      },
      {
        messageId: "msg-6",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Warranty confirmation",
        from: "Frank Miller",
        timestamp: "2026-12-15T13:00:00Z",
        accessible: true,
      },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ caseId: "CASE-A", sources: sixSources })));

    render(<OutlookReplyButton viewedCaseId="CASE-A" />);
    await waitFor(() => expect(screen.getByTestId("button-outlook-reply").getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(screen.getByTestId("button-outlook-reply"));

    const filterInput = screen.getByTestId("input-outlook-reply-filter") as HTMLInputElement;

    // Filter by subject (case-insensitive)
    fireEvent.change(filterInput, { target: { value: "FIRMWARE" } });
    expect(screen.getByTestId("button-reply-source-msg-2")).toBeTruthy();
    expect(screen.queryByTestId("button-reply-source-msg-1")).toBeNull();
    expect(screen.queryByTestId("button-reply-source-msg-6")).toBeNull();

    // Filter by sender (case-insensitive)
    fireEvent.change(filterInput, { target: { value: "carol diaz" } });
    expect(screen.getByTestId("button-reply-source-msg-3")).toBeTruthy();
    expect(screen.queryByTestId("button-reply-source-msg-2")).toBeNull();

    // Non-matching query shows empty state
    fireEvent.change(filterInput, { target: { value: "nonexistent-subject" } });
    expect(screen.getByTestId("text-outlook-reply-empty").textContent).toContain("No linked emails match your filter.");

    // Clear button restores the full list
    fireEvent.click(screen.getByTestId("button-clear-outlook-reply-filter"));
    expect(filterInput.value).toBe("");
    expect(screen.getByTestId("button-reply-source-msg-1")).toBeTruthy();
    expect(screen.getByTestId("button-reply-source-msg-6")).toBeTruthy();
  });

  it("filters to accessible emails (Shared + Your mailbox) while showing how many inaccessible emails are hidden", async () => {
    const sources = [
      {
        messageId: "msg-1",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Shared inbox report",
        from: "Customer A",
        timestamp: "2026-12-15T08:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-2",
        mailboxEmail: "me@example.com",
        mailboxKind: "personal" as const,
        subject: "Personal reply from customer",
        from: "Customer A",
        timestamp: "2026-12-15T09:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-3",
        mailboxEmail: "other1@example.com",
        mailboxKind: "other_personal" as const,
        subject: "Other agent private email 1",
        from: "Customer A",
        timestamp: "2026-12-15T10:00:00Z",
        accessible: false,
      },
      {
        messageId: "msg-4",
        mailboxEmail: "other2@example.com",
        mailboxKind: "other_personal" as const,
        subject: "Other agent private email 2",
        from: "Customer B",
        timestamp: "2026-12-15T11:00:00Z",
        accessible: false,
      },
      {
        messageId: "msg-5",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Diagnostic attachment",
        from: "Customer B",
        timestamp: "2026-12-15T12:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-6",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Final confirmation",
        from: "Customer C",
        timestamp: "2026-12-15T13:00:00Z",
        accessible: true,
      },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ caseId: "CASE-A", sources })));

    render(<OutlookReplyButton viewedCaseId="CASE-A" />);
    await waitFor(() => expect(screen.getByTestId("button-outlook-reply").getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(screen.getByTestId("button-outlook-reply"));

    const toggle = screen.getByTestId("toggle-outlook-reply-accessible-only");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("text-hidden-inaccessible-count")).toBeNull();
    expect(screen.getByTestId("text-inaccessible-source-msg-3")).toBeTruthy();
    expect(screen.getByTestId("text-inaccessible-source-msg-4")).toBeTruthy();

    // Enable accessible-only filter
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("text-hidden-inaccessible-count").textContent).toBe("2 inaccessible emails hidden");
    expect(screen.getByTestId("button-reply-source-msg-1")).toBeTruthy();
    expect(screen.getByTestId("button-reply-source-msg-2")).toBeTruthy();
    expect(screen.queryByTestId("text-inaccessible-source-msg-3")).toBeNull();
    expect(screen.queryByTestId("text-inaccessible-source-msg-4")).toBeNull();

    // Combine with search query — hidden inaccessible indicator remains visible
    fireEvent.change(screen.getByTestId("input-outlook-reply-filter"), { target: { value: "Personal reply" } });
    expect(screen.getByTestId("button-reply-source-msg-2")).toBeTruthy();
    expect(screen.queryByTestId("button-reply-source-msg-1")).toBeNull();
    expect(screen.getByTestId("text-hidden-inaccessible-count").textContent).toBe("2 inaccessible emails hidden");

    // Disable accessible-only filter — inaccessible emails return and indicator disappears
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("text-hidden-inaccessible-count")).toBeNull();
  });

  it("uses singular grammar when 1 inaccessible email is hidden and resets filters on case switch", async () => {
    const caseASources = [
      {
        messageId: "msg-1",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Shared email",
        from: "Customer A",
        timestamp: "2026-12-15T08:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-2",
        mailboxEmail: "other@example.com",
        mailboxKind: "other_personal" as const,
        subject: "Private email",
        from: "Customer A",
        timestamp: "2026-12-15T09:00:00Z",
        accessible: false,
      },
    ];
    const caseBSources = [
      {
        messageId: "msg-b1",
        mailboxEmail: "support@example.com",
        mailboxKind: "support" as const,
        subject: "Case B shared",
        from: "Customer B",
        timestamp: "2026-12-15T10:00:00Z",
        accessible: true,
      },
      {
        messageId: "msg-b2",
        mailboxEmail: "other@example.com",
        mailboxKind: "other_personal" as const,
        subject: "Case B private",
        from: "Customer B",
        timestamp: "2026-12-15T11:00:00Z",
        accessible: false,
      },
    ];
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      Response.json({
        caseId: url.includes("CASE-B") ? "CASE-B" : "CASE-A",
        sources: url.includes("CASE-B") ? caseBSources : caseASources,
      })
    ));

    const view = render(<OutlookReplyButton viewedCaseId="CASE-A" />);
    await waitFor(() => expect(screen.getByTestId("button-outlook-reply").getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(screen.getByTestId("button-outlook-reply"));

    fireEvent.click(screen.getByTestId("toggle-outlook-reply-accessible-only"));
    expect(screen.getByTestId("text-hidden-inaccessible-count").textContent).toBe("1 inaccessible email hidden");

    // Switch to CASE-B — picker closes and accessible-only filter resets
    bridge.state = { available: true, caseId: "CASE-B", selectedMessageId: "msg-b1", subject: "Case B shared", busy: false, status: "" };
    view.rerender(<OutlookReplyButton viewedCaseId="CASE-B" />);
    await waitFor(() => expect(screen.getByTestId("button-outlook-reply").getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(screen.getByTestId("button-outlook-reply"));

    expect(screen.getByTestId("toggle-outlook-reply-accessible-only").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("text-inaccessible-source-msg-b2")).toBeTruthy();
  });
});
