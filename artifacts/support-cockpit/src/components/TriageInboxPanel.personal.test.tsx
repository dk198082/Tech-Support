import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TriageInboxPanel } from "./TriageInboxPanel";

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  useInfiniteQuery: vi.fn(),
  invalidateQueries: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  directoryUsers: [] as Array<{ id: string; displayName: string; email: string; jobTitle?: string }>,
  reviewModalProps: null as Record<string, unknown> | null,
}));

beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

vi.mock("@tanstack/react-query", () => ({
  useQuery: mocks.useQuery,
  useInfiniteQuery: mocks.useInfiniteQuery,
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}));

vi.mock("@workspace/api-client-react", () => ({
  getListDirectoryUsersQueryKey: () => ["directory"],
  useListDirectoryUsers: () => ({ data: mocks.directoryUsers, isLoading: false, isError: false }),
}));

vi.mock("./NewCaseModal", () => ({
  NewCaseModal: (props: Record<string, unknown>) => {
    mocks.reviewModalProps = props;
    return null;
  },
}));

const readMocks = vi.hoisted(() => ({ mutate: vi.fn(), markOnChange: true }));
vi.mock("../hooks/use-session-key", () => ({ useSessionKey: () => "agent-1" }));
vi.mock("../hooks/use-email-workspace", async () => {
  const api = await import("../lib/email-workspace-api");
  return {
    useEmailWorkspace: () => ({
      workspace: undefined, preferences: { ...api.DEFAULT_PREFERENCES, markReadOnSelectionChange: readMocks.markOnChange }, signatures: [], drafts: [], settled: true,
      isLoading: false, isError: false, data: undefined,
    }),
    useWorkspaceMutations: () => ({}),
    useMessageReadState: () => ({ mutate: readMocks.mutate, isPending: false }),
  };
});
vi.mock("../lib/email-workspace-api", async importOriginal => ({
  ...(await importOriginal<typeof import("../lib/email-workspace-api")>()),
  createDraft: vi.fn(async (_m: string, input: Record<string, unknown>) => ({ ...input, id: "draft-1", revision: 1, updatedAt: new Date().toISOString() })),
  saveDraft: vi.fn(async (_m: string, id: string, input: Record<string, unknown>) => ({ ...input, id, revision: 2, updatedAt: new Date().toISOString() })),
  deleteDraft: vi.fn(async () => undefined),
  getDraft: vi.fn(),
  fetchWorkspace: vi.fn(async () => ({ drafts: [] })),
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error, warning: mocks.warning },
}));

const folder = {
  id: "folder-1",
  displayName: "Inbox",
  unreadItemCount: 1,
  totalItemCount: 10,
};
const customFolder = {
  id: "opaque-finance-folder",
  displayName: "Finance",
  unreadItemCount: 4,
  totalItemCount: 19,
};

const item = {
  graphMessageId: "msg-71",
  fromEmail: "customer@example.com",
  fromName: "Customer",
  subject: "Printer needs help",
  receivedAt: "2026-08-19T10:00:00.000Z",
  bodyPreview: "The printer will not start.",
  hasAttachments: true,
  isRead: false,
  folderId: "folder-1",
  triageId: 71,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.directoryUsers = [];
  mocks.reviewModalProps = null;

  // Provide folders
  mocks.useQuery.mockImplementation(({ queryKey }) => {
    if (queryKey[2] === "folders") {
      return {
        data: { mailboxEmail: "agent-a@example.com", folders: [folder, customFolder] },
        error: null,
        isLoading: false,
        isError: false,
        refetch: vi.fn(),
      };
    }
    return { data: undefined, isLoading: false };
  });

  // Provide messages
  mocks.useInfiniteQuery.mockReturnValue({
    data: { pages: [{ items: [item], nextCursor: undefined }] },
    error: null,
    isLoading: false,
    isError: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  });
});

function sentBody(fetchMock: { mock: { calls: unknown[][] } }, url: string): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(c => c[0] === url);
  return call ? JSON.parse((call[1] as { body: string }).body) : {};
}

async function typeBody(testId: string, text: string) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const el = screen.getByTestId(testId);
  el.textContent = text;
  fireEvent.input(el);
}

describe("TriageInboxPanel personal inbox actions", () => {
  it.each(["personal", "support"] as const)("submits and clears a server-side search in the %s inbox", async mode => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ items: [] }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<TriageInboxPanel mode={mode} fullPage agentId="agent-a" onClose={vi.fn()} onCaseCreated={vi.fn()} />);
    const input = screen.getByRole("searchbox", { name: mode === "personal" ? "Search personal emails" : "Search Tech Support emails" });
    fireEvent.change(input, { target: { value: "  pump 332340  " } });
    expect(mocks.useInfiniteQuery.mock.calls.at(-1)![0].queryKey).not.toContain("pump 332340");
    fireEvent.submit(screen.getByRole("search", { name: "Email search" }));
    const options = mocks.useInfiniteQuery.mock.calls.at(-1)![0];
    expect(options.queryKey).toContain("pump 332340");
    await options.queryFn({ pageParam: "next-page" });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), "https://app.example.test");
    expect(url.searchParams.get("search")).toBe("pump 332340");
    expect(url.searchParams.get("mode")).toBe(mode);
    expect(url.searchParams.get("cursor")).toBe("next-page");
    expect(url.searchParams.get("folder")).toBe(folder.id);
    fireEvent.click(screen.getByRole("button", { name: "Clear email search" }));
    expect(input).toHaveValue("");
    expect(mocks.useInfiniteQuery.mock.calls.at(-1)![0].queryKey).not.toContain("pump 332340");
    vi.unstubAllGlobals();
  });

  it("does not offer watched-folder case intake", () => {
    render(<TriageInboxPanel mode="personal" fullPage agentId="agent-a" onClose={vi.fn()} onCaseCreated={vi.fn()} />);

    expect(screen.queryByText("Automatic case intake")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Watch selected folder" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Printer needs help"));
    expect(screen.getByText("Create Case")).toBeInTheDocument();
  });
  it("shows personal Outlook folders and lets the message pane expand by dragging", async () => {
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 1000,
      height: 700,
      top: 0,
      right: 1000,
      bottom: 700,
      left: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    try {
      render(
        <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
      );

      expect(screen.getByText("Personal folders")).toBeInTheDocument();
      expect(screen.getByText("Finance")).toBeInTheDocument();

      const resizeHandle = screen.getByRole("separator", { name: "Resize Messages" });
      expect(resizeHandle.parentElement).toHaveStyle({ width: "400px" });
      fireEvent.pointerDown(resizeHandle, { clientX: 400 });
      fireEvent.pointerMove(window, { clientX: 520 });
      await waitFor(() => expect(resizeHandle.parentElement).toHaveStyle({ width: "520px" }));
      fireEvent.pointerUp(window);
    } finally {
      rectSpy.mockRestore();
    }
  });

  it("renders server-side child folders beneath Inbox and lets users collapse the tree", () => {
    const inbox = { ...folder, id: "inbox" };
    const escalations = {
      ...customFolder,
      id: "opaque-escalations",
      displayName: "Escalations",
      parentId: "inbox",
    };
    const critical = {
      ...customFolder,
      id: "opaque-critical",
      displayName: "Critical",
      parentId: "opaque-escalations",
    };
    mocks.useQuery.mockImplementation(({ queryKey }) => {
      if (queryKey[2] === "folders") {
        return {
          data: {
            mailboxEmail: "technicalsupport@tiniusolsen.com",
            folders: [inbox, escalations, critical],
          },
          error: null,
          isLoading: false,
          refetch: vi.fn(),
        };
      }
      return { data: undefined, isLoading: false };
    });

    render(<TriageInboxPanel mode="support" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />);

    expect(screen.getByText("Escalations")).toBeInTheDocument();
    expect(screen.getByText("Critical")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    expect(screen.queryByText("Escalations")).not.toBeInTheDocument();
    expect(screen.queryByText("Critical")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(screen.getByText("Escalations")).toBeInTheDocument();
    expect(screen.getByText("Critical")).toBeInTheDocument();
  });

  it("shows the selected message reading pane", async () => {
    mocks.useInfiniteQuery.mockReturnValue({
      data: { pages: [{ items: [{ ...item, bodyPreview: "Hello&nbsp;team &gt; please help." }] }] },
      isLoading: false,
      hasNextPage: false,
    });

    // Body fetch mock
    mocks.useQuery.mockImplementation(({ queryKey }) => {
      if (queryKey[2] === "folders") return { data: { folders: [folder] }, isLoading: false };
      if (queryKey[2] === "message-body") return { data: { bodyPreview: "Hello team > please help." }, isLoading: false };
      return { data: undefined, isLoading: false };
    });

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );

    // Select the message
    fireEvent.click(screen.getByText("Printer needs help"));

    // The reading pane should show the body text
    await waitFor(() => {
      expect(screen.getByText("Hello team > please help.")).toBeInTheDocument();
    });
  });

  it("shows attachments in the reading pane when the mailbox message has no triage record", async () => {
    mocks.useInfiniteQuery.mockReturnValue({
      data: { pages: [{ items: [{ ...item, triageId: undefined }] }] },
      isLoading: false,
      hasNextPage: false,
    });
    mocks.useQuery.mockImplementation(({ queryKey }) => {
      if (queryKey[2] === "folders") return { data: { folders: [folder] }, isLoading: false };
      if (queryKey[2] === "message-body") return { data: { bodyPreview: item.bodyPreview }, isLoading: false };
      if (queryKey[2] === "message-attachments") {
        return {
          data: {
            attachments: [{
              id: "att-1",
              name: "inspection-report.pdf",
              sizeBytes: 4096,
              contentType: "application/pdf",
            }],
          },
          isLoading: false,
          isError: false,
        };
      }
      return { data: undefined, isLoading: false };
    });

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );
    fireEvent.click(screen.getByText("Printer needs help"));

    const attachment = await screen.findByTestId("mailbox-attachment-view-msg-71-att-1");
    expect(attachment).toHaveTextContent("inspection-report.pdf");
    expect(attachment).toHaveAttribute(
      "href",
      "/api/mailbox/messages/msg-71/attachments/att-1/view?mode=personal",
    );
  });

  it("locks both actions while Create Case is in flight, preventing a duplicate click", async () => {
    let resolveCreate: ((response: Response) => void) | undefined;
    const createResponse = new Promise<Response>(resolve => {
      resolveCreate = resolve;
    });
    const fetchMock = vi.fn(() => createResponse);
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TriageInboxPanel
        mode="personal"
        fullPage
        onClose={vi.fn()}
        onCaseCreated={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText("Printer needs help"));

    // Wait for the reading pane
    const createButton = screen.getByText("Create Case");
    const deleteButton = screen.getByText("Delete");

    fireEvent.click(createButton);

    await waitFor(() => expect(createButton).toBeDisabled());
    expect(deleteButton).toBeDisabled();

    fireEvent.click(createButton);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/personal-email-triage/71/analyze", { method: "POST" });

    resolveCreate?.({
      ok: true,
      json: async () => ({
        title: "Printer needs help",
        accountId: "account-1",
        contactId: null,
        assetId: null,
        priority: "MEDIUM",
        category: "Hardware",
        description: "Printer will not start",
        assetSerialNumber: "332340",
        suggestedContact: {
          name: "Bobby Tait",
          email: "bobbytait28@gmail.com",
          phone: "+1 (267) 555-0198",
        },
      }),
    } as Response);

    await waitFor(() => expect(mocks.reviewModalProps).not.toBeNull());
    expect(mocks.reviewModalProps?.["autoDraftSummary"]).toBe(true);
    expect(mocks.reviewModalProps?.["initialValues"]).toEqual(expect.objectContaining({ serialNumber: "332340" }));
    expect(mocks.reviewModalProps?.["initialNewContact"]).toEqual({
      name: "Bobby Tait",
      email: "bobbytait28@gmail.com",
      phone: "+1 (267) 555-0198",
    });
    expect(screen.queryByText("Create Case")).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("routes the global delete shortcut request through the inbox delete action", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <TriageInboxPanel
        mode="personal"
        fullPage
        onClose={vi.fn()}
        onCaseCreated={vi.fn()}
        shortcutRequest={null}
      />,
    );
    fireEvent.click(screen.getByText("Printer needs help"));

    rerender(
      <TriageInboxPanel
        mode="personal"
        fullPage
        onClose={vi.fn()}
        onCaseCreated={vi.fn()}
        shortcutRequest={{ action: "delete", nonce: 1 }}
      />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/personal-email-triage/71/reject",
      { method: "POST" },
    ));
    expect(mocks.success).toHaveBeenCalledWith("Email deleted", {
      description: "Moved to Deleted Items — no case created.",
      duration: 3000,
    });
    vi.unstubAllGlobals();
  });

  it("routes the global create shortcut through analysis and waits for human review", async () => {
    const onCaseCreated = vi.fn();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        title: "Printer needs help",
        accountId: "account-1",
        contactId: null,
        assetId: null,
        priority: "MEDIUM",
        category: "Hardware",
        description: "Printer will not start",
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <TriageInboxPanel
        mode="personal"
        fullPage
        onClose={vi.fn()}
        onCaseCreated={onCaseCreated}
        shortcutRequest={null}
      />,
    );
    fireEvent.click(screen.getByText("Printer needs help"));

    rerender(
      <TriageInboxPanel
        mode="personal"
        fullPage
        onClose={vi.fn()}
        onCaseCreated={onCaseCreated}
        shortcutRequest={{ action: "create", nonce: 1 }}
      />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/personal-email-triage/71/analyze",
      { method: "POST" },
    ));
    await waitFor(() => expect(mocks.reviewModalProps).not.toBeNull());
    expect(onCaseCreated).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it.each([true, false])("prepares and sends a personal reply; shared history saved: %s", async caseHistorySaved => {
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith("/send")) {
        return Promise.resolve({ ok: true, json: async () => ({ ok: true, caseHistorySaved }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );
    fireEvent.click(screen.getByText("Printer needs help"));
    fireEvent.click(screen.getByText("Reply"));

    expect(screen.getByTestId("triage-compose-remove-to-customer@example.com")).toBeInTheDocument();
    expect(screen.getByTestId("triage-compose-to")).toHaveValue("");
    const ccInput = screen.getByTestId("triage-compose-cc");
    fireEvent.change(ccInput, { target: { value: "copied@example.com" } });
    fireEvent.keyDown(ccInput, { key: "Enter" });
    const bccInput = screen.getByTestId("triage-compose-bcc");
    fireEvent.change(bccInput, { target: { value: "private@example.com" } });
    fireEvent.keyDown(bccInput, { key: "Enter" });
    expect(screen.getByTestId("triage-compose-subject")).toHaveValue("RE: Printer needs help");

    await typeBody("triage-compose-body", "We are looking into this.");
    fireEvent.click(screen.getByTestId("triage-compose-send"));

    await waitFor(() => expect(sentBody(fetchMock, "/api/personal-email-triage/71/send")).toMatchObject({
      subject: "RE: Printer needs help",
      body: "We are looking into this.",
      sourceMessageId: "msg-71",
      replyToMessageId: "msg-71",
      toEmail: "customer@example.com",
      cc: "copied@example.com",
      bcc: "private@example.com",
      workspaceDraftId: "draft-1",
      workspaceDraftRevision: 1,
    }));
    expect(sentBody(fetchMock, "/api/personal-email-triage/71/send").bodyHtml).toContain("We are looking into this.");
    if (caseHistorySaved) expect(mocks.success).toHaveBeenCalledWith("Email sent from your personal mailbox.");
    else expect(mocks.warning).toHaveBeenCalledWith("Email sent; shared case history is awaiting recovery. Do not resend.");
    expect(screen.queryByTestId("triage-compose-send")).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it.each(["support", "personal"] as const)(
    "forwards from the %s inbox to a typed address outside the contact list",
    async mode => {
      const fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: async () => ({ ok: true }) }));
      vi.stubGlobal("fetch", fetchMock);
      try {
        render(<TriageInboxPanel mode={mode} fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />);
        fireEvent.click(screen.getByText("Printer needs help"));
        expect(screen.getByRole("button", { name: "Create Case" })).toHaveAttribute("title", "Create case (Ctrl+Alt+C)");
        expect(screen.getByRole("button", { name: "Create Case" })).toHaveAttribute("aria-keyshortcuts", "Control+Alt+C");
        fireEvent.click(screen.getByText("Forward"));
        const to = screen.getByTestId("triage-compose-to");
        fireEvent.change(to, { target: { value: "new.person@outside.example" } });
        expect(screen.getByTestId("triage-compose-use-address-to")).toBeInTheDocument();
        fireEvent.pointerDown(screen.getByTestId("triage-compose-body"));
        expect(screen.getByTestId("triage-compose-remove-to-new.person@outside.example")).toBeInTheDocument();
        await typeBody("triage-compose-body", "Please review this forwarded message.");
        fireEvent.click(screen.getByTestId("triage-compose-send"));
        await waitFor(() => expect(sentBody(fetchMock, mode === "personal" ? "/api/personal-email-triage/71/send" : "/api/email-triage/71/send")).toMatchObject({
          subject: "FW: Printer needs help",
          body: "Please review this forwarded message.",
          sourceMessageId: "msg-71",
          toEmail: "new.person@outside.example",
        }));
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(["support", "personal"] as const)(
    "keeps the selected conversation in the %s inbox reply and forward bodies",
    async mode => {
      mocks.useQuery.mockImplementation(({ queryKey }) => {
        if (queryKey[2] === "folders") {
          return { data: { mailboxEmail: "agent-a@example.com", folders: [folder] }, isLoading: false };
        }
        if (queryKey[2] === "message-body") {
          return {
            data: {
              bodyHtml: "<p>The printer will not start.</p><blockquote>Earlier troubleshooting steps.</blockquote>",
            },
            isLoading: false,
          };
        }
        return { data: undefined, isLoading: false };
      });

      render(<TriageInboxPanel mode={mode} fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />);
      fireEvent.click(screen.getByText("Printer needs help"));

      fireEvent.click(screen.getByText("Reply"));
      const replyBody = screen.getByTestId("triage-compose-body");
      expect(replyBody.textContent).toContain("Subject: Printer needs help");
      expect(replyBody.textContent).toContain("The printer will not start.");
      expect(replyBody.textContent).toContain("Earlier troubleshooting steps.");

      fireEvent.click(screen.getByText("Cancel"));
      fireEvent.click(screen.getByText("Reply all"));
      const replyAllBody = screen.getByTestId("triage-compose-body");
      expect(replyAllBody.textContent).toContain("The printer will not start.");
      expect(replyAllBody.textContent).toContain("Earlier troubleshooting steps.");

      fireEvent.click(screen.getByText("Cancel"));
      fireEvent.click(screen.getByText("Forward"));
      const forwardBody = screen.getByTestId("triage-compose-body");
      expect(forwardBody.textContent).toContain("The printer will not start.");
      expect(forwardBody.textContent).toContain("Earlier troubleshooting steps.");
    },
  );

  it("offers employee directory choices in To, Cc, and Bcc", () => {
    mocks.directoryUsers = [
      {
        id: "michael-millane",
        displayName: "Michael Millane",
        email: "michael.millane@tiniusolsen.com",
        jobTitle: "Support Manager",
      },
      {
        id: "sanjay-pathak",
        displayName: "Sanjay Pathak",
        email: "sanjay.pathak@tiniusolsen.com",
      },
      {
        id: "bobby-tait",
        displayName: "Bobby Tait",
        email: "bobby.tait@tiniusolsen.com",
      },
    ];

    render(
      <TriageInboxPanel
        mode="personal"
        fullPage
        crm={{
          accounts: [{ id: "account-1", name: "Acme" }],
          contacts: [{ id: "contact-1", accountId: "account-1", name: "External Customer", phone: "", email: "external@acme.example" }],
          assets: [],
          serviceLocations: [],
        }}
        onClose={vi.fn()}
        onCaseCreated={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Printer needs help"));
    fireEvent.click(screen.getByText("Reply"));

    fireEvent.click(screen.getByTestId("triage-compose-picker-button-to"));
    expect(screen.getByTestId("triage-compose-option-to-external@acme.example")).toHaveTextContent("CRM contact");
    const michaelOption = screen.getByTestId("triage-compose-option-to-michael.millane@tiniusolsen.com");
    expect(michaelOption).toHaveTextContent("Michael Millane");
    expect(michaelOption).toHaveTextContent("michael.millane@tiniusolsen.com · Support Manager");
    fireEvent.click(screen.getByTestId("triage-compose-option-to-michael.millane@tiniusolsen.com"));
    expect(screen.getByTestId("triage-compose-remove-to-customer@example.com")).toBeInTheDocument();
    expect(screen.getByTestId("triage-compose-remove-to-michael.millane@tiniusolsen.com")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("triage-compose-picker-button-cc"));
    expect(screen.getByTestId("triage-compose-option-cc-sanjay.pathak@tiniusolsen.com")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("triage-compose-option-cc-sanjay.pathak@tiniusolsen.com"));
    expect(screen.getByTestId("triage-compose-remove-cc-sanjay.pathak@tiniusolsen.com")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("triage-compose-picker-button-bcc"));
    expect(screen.getByTestId("triage-compose-option-bcc-bobby.tait@tiniusolsen.com")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("triage-compose-option-bcc-bobby.tait@tiniusolsen.com"));
    expect(screen.getByTestId("triage-compose-remove-bcc-bobby.tait@tiniusolsen.com")).toBeInTheDocument();
  });

  it("dismisses a recipient selector with Escape, body focus, or an outside click", () => {
    mocks.directoryUsers = [{
      id: "michael-millane",
      displayName: "Michael Millane",
      email: "michael.millane@tiniusolsen.com",
    }];
    render(<TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />);
    fireEvent.click(screen.getByText("Printer needs help"));
    fireEvent.click(screen.getByText("Reply"));

    const pickerButton = screen.getByTestId("triage-compose-picker-button-to");
    fireEvent.click(pickerButton);
    expect(screen.getByTestId("triage-compose-picker-to")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("triage-compose-picker-to")).not.toBeInTheDocument();

    fireEvent.click(pickerButton);
    fireEvent.pointerDown(screen.getByTestId("triage-compose-body"));
    expect(screen.queryByTestId("triage-compose-picker-to")).not.toBeInTheDocument();

    fireEvent.click(pickerButton);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("triage-compose-picker-to")).not.toBeInTheDocument();
    expect(screen.getByTestId("triage-compose-remove-to-customer@example.com")).toBeInTheDocument();
  });

  it("adds original recipients to Reply all and leaves Forward recipients blank", async () => {
    const fetchMock = vi.fn((url: string) => Promise.resolve({
      ok: true,
      json: async () => url.endsWith("/routing")
        ? {
            toRecipients: [{ address: "agent-a@example.com" }, { address: "copied@example.com" }],
            ccRecipients: [{ address: "copied@example.com" }, { address: "manager@example.com" }],
          }
        : {},
    }));
    vi.stubGlobal("fetch", fetchMock);

    // We need folders query to return mailboxEmail for routing deduping
    mocks.useQuery.mockImplementation(({ queryKey }) => {
      if (queryKey[2] === "folders") return { data: { mailboxEmail: "agent-a@example.com", folders: [folder] }, isLoading: false };
      return { data: undefined, isLoading: false };
    });

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );

    fireEvent.click(screen.getByText("Printer needs help"));
    fireEvent.click(screen.getByText("Reply all"));

    await waitFor(() => expect(screen.getByTestId("triage-compose-remove-cc-copied@example.com")).toBeInTheDocument());
    expect(screen.getByTestId("triage-compose-remove-cc-manager@example.com")).toBeInTheDocument();
    expect(screen.getByTestId("triage-compose-remove-to-customer@example.com")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.click(screen.getByText("Forward"));

    expect(screen.queryByTestId("triage-compose-remove-to-customer@example.com")).not.toBeInTheDocument();
    expect(screen.getByTestId("triage-compose-subject")).toHaveValue("FW: Printer needs help");
    vi.unstubAllGlobals();
  });

  it("always shows mailbox actions and identifies an already-associated message", () => {
    mocks.useInfiniteQuery.mockReturnValue({
      data: { pages: [{ items: [{ ...item, triageId: undefined, associatedCaseId: "CASE-2048" }] }] },
      isLoading: false,
      hasNextPage: false,
    });

    render(
      <TriageInboxPanel
        mode="personal"
        fullPage
        onClose={vi.fn()}
        onCaseCreated={vi.fn()}
        cases={[]}
      />,
    );
    fireEvent.click(screen.getByText("Printer needs help"));

    expect(screen.getByText("Reply")).toBeInTheDocument();
    expect(screen.getByText("Reply all")).toBeInTheDocument();
    expect(screen.getByText("Forward")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
    expect(screen.getByText("Attach to another case")).toBeInTheDocument();
    expect(screen.getByText("Linked to CASE-2048")).toBeInTheDocument();
    expect(screen.getByText("Create Case")).toBeDisabled();
  });

  it("allows a read personal email without a triage ID to enter reviewed case creation", async () => {
    mocks.useInfiniteQuery.mockReturnValue({
      data: { pages: [{ items: [{ ...item, triageId: undefined, isRead: true }] }] },
      isLoading: false,
      hasNextPage: false,
    });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/analyze")) {
        return {
          ok: true,
          json: async () => ({
            title: "Printer needs help",
            accountId: "account-1",
            contactId: null,
            assetId: null,
            priority: "MEDIUM",
            category: "Hardware",
            description: "Printer will not start",
          }),
        };
      }
      if (url.includes("/create")) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            caseId: "CASE-READ-71",
            title: "Printer needs help",
            category: "Hardware",
            owner: "agent-a@example.com",
            assignedTo: "agent-a@example.com",
          }),
        };
      }
      throw new Error(`Unexpected request: ${url} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );
    fireEvent.click(screen.getByText("Printer needs help"));
    const createButton = screen.getByText("Create Case");
    expect(createButton).toBeEnabled();

    fireEvent.click(createButton);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/mailbox/messages/msg-71/analyze?mode=personal",
      { method: "POST" },
    ));
    await waitFor(() => expect(mocks.reviewModalProps).not.toBeNull());

    const submitCase = mocks.reviewModalProps?.["submitCase"] as
      | ((input: Record<string, unknown>) => Promise<unknown>)
      | undefined;
    expect(submitCase).toBeTypeOf("function");
    await submitCase?.({
      title: "Printer needs help",
      accountId: "account-1",
      contactId: null,
      assetId: null,
      priority: "MEDIUM",
      category: "Hardware",
      description: "Reviewed details",
      owner: "agent-a@example.com",
      assignedTo: "agent-a@example.com",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/mailbox/messages/msg-71/create?mode=personal",
      expect.objectContaining({ method: "POST" }),
    );
    vi.unstubAllGlobals();
  });

  it("opens the move picker from the focused message and moves with Enter", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );

    const messageRow = screen.getByRole("button", { name: /Printer needs help.*Press V/i });
    fireEvent.keyDown(messageRow, { key: "v" });

    expect(await screen.findByTestId("move-message-dialog")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Finance" })).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(screen.getByTestId("move-folder-list"), { key: "Enter" });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/mailbox/messages/msg-71/move?mode=personal",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ destinationFolder: "opaque-finance-folder" }),
      }),
    ));
    await waitFor(() => expect(screen.queryByTestId("move-message-dialog")).not.toBeInTheDocument());
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["mailbox", "personal"] });
    vi.unstubAllGlobals();
  });

  it("moves a dragged message to a different folder and keeps it on failure", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      json: async () => ({ error: "Microsoft could not move this email" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );

    const messageRow = screen.getByRole("button", { name: /Printer needs help.*Press V/i });
    const financeFolder = screen.getByRole("button", { name: "Move messages to Finance" });
    fireEvent.dragStart(messageRow);
    fireEvent.dragOver(financeFolder);
    expect(financeFolder.className).toContain("ring-2");
    fireEvent.drop(financeFolder);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/mailbox/messages/msg-71/move?mode=personal",
      expect.objectContaining({ method: "POST" }),
    ));
    expect(screen.getByText("Printer needs help")).toBeInTheDocument();
    expect(mocks.error).toHaveBeenCalledWith("Move failed", { description: "Microsoft could not move this email" });
    vi.unstubAllGlobals();
  });

  it("does not open the move picker for modified keyboard shortcuts", () => {
    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );

    const messageRow = screen.getByRole("button", { name: /Printer needs help.*Press V/i });
    fireEvent.keyDown(messageRow, { key: "v", ctrlKey: true });
    expect(screen.queryByTestId("move-message-dialog")).not.toBeInTheDocument();
  });

  it("supports Ctrl/Cmd toggles and bulk move for individually selected messages", async () => {
    const secondItem = {
      ...item,
      graphMessageId: "msg-72",
      triageId: 72,
      subject: "Second printer request",
    };
    mocks.useInfiniteQuery.mockReturnValue({
      data: { pages: [{ items: [item, secondItem] }] },
      isLoading: false,
      isFetching: false,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    });
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Printer needs help.*Ctrl or Command/i }), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: /Second printer request.*Ctrl or Command/i }), { metaKey: true });
    expect(screen.getByText("2 selected")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(await screen.findByText("Move 2 emails")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("move-folder-confirm"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/mailbox/messages/msg-71/move?mode=personal",
        expect.objectContaining({ method: "POST" }),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/mailbox/messages/msg-72/move?mode=personal",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(mocks.success).toHaveBeenCalledWith("2 emails moved", {
      description: "Moved to Finance.",
    });
    vi.unstubAllGlobals();
  });

  it("supports Shift range selection and bulk delete", async () => {
    const secondItem = {
      ...item,
      graphMessageId: "msg-72",
      triageId: 72,
      subject: "Second printer request",
    };
    const thirdItem = {
      ...item,
      graphMessageId: "msg-73",
      triageId: 73,
      subject: "Third printer request",
    };
    mocks.useInfiniteQuery.mockReturnValue({
      data: { pages: [{ items: [item, secondItem, thirdItem] }] },
      isLoading: false,
      isFetching: false,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    });
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Printer needs help.*Ctrl or Command/i }));
    fireEvent.click(screen.getByRole("button", { name: /Third printer request.*Ctrl or Command/i }), { shiftKey: true });
    expect(screen.getByText("3 selected")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("mailbox-bulk-toolbar").querySelector("button:nth-of-type(3)")!);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/personal-email-triage/71/reject", { method: "POST" });
      expect(fetchMock).toHaveBeenCalledWith("/api/personal-email-triage/72/reject", { method: "POST" });
      expect(fetchMock).toHaveBeenCalledWith("/api/personal-email-triage/73/reject", { method: "POST" });
    });
    expect(mocks.success).toHaveBeenCalledWith("3 emails deleted", {
      description: "Moved to Deleted Items.",
    });
    vi.unstubAllGlobals();
  });
});

describe("read state on selection change", () => {
  const unread = { ...item, isRead: false };
  const second = { ...item, graphMessageId: "msg-72", triageId: 72, subject: "Second printer request", isRead: false };
  const listWith = (items: unknown[]) => mocks.useInfiniteQuery.mockReturnValue({
    data: { pages: [{ items }] }, isLoading: false, isFetching: false, hasNextPage: false, fetchNextPage: vi.fn(), refetch: vi.fn(),
  });
  const mount = () => render(<TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} />);

  it("marks only the previously selected unread message read when another is selected", () => {
    readMocks.mutate.mockClear(); readMocks.markOnChange = true;
    listWith([unread, second]);
    mount();
    fireEvent.click(screen.getByText("Printer needs help"));
    expect(readMocks.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Second printer request"));
    expect(readMocks.mutate).toHaveBeenCalledTimes(1);
    expect(readMocks.mutate.mock.calls[0][0]).toEqual({ messageId: "msg-71", isRead: true });
  });
  it("does nothing when the setting is off", () => {
    readMocks.mutate.mockClear(); readMocks.markOnChange = false;
    listWith([unread, second]);
    mount();
    fireEvent.click(screen.getByText("Printer needs help"));
    fireEvent.click(screen.getByText("Second printer request"));
    expect(readMocks.mutate).not.toHaveBeenCalled();
    readMocks.markOnChange = true;
  });
  it("does not mark a message read when it is deleted from selection", async () => {
    readMocks.mutate.mockClear(); readMocks.markOnChange = true;
    listWith([unread, second]);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) })));
    const view = mount();
    fireEvent.click(screen.getByText("Printer needs help"));
    view.rerender(<TriageInboxPanel mode="personal" fullPage onClose={vi.fn()} onCaseCreated={vi.fn()} shortcutRequest={{ action: "delete", nonce: 91 }} />);
    await waitFor(() => expect(mocks.success).toHaveBeenCalled());
    expect(readMocks.mutate).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
