import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrmData } from "../lib/crm";
import { NewCaseModal } from "./NewCaseModal";

const mocks = vi.hoisted(() => ({
  draftSummary: vi.fn(),
  submitCase: vi.fn(),
  draftOnSuccess: null as ((result: { summary: string }) => void) | null,
  resolveDraftImmediately: true,
}));

vi.mock("@workspace/api-client-react", () => ({
  getGetCaseSuggestionsQueryKey: () => ["case-suggestions"],
  getListCrmAssetsQueryKey: () => ["crm-assets"],
  getListCrmContactsQueryKey: () => ["crm-contacts"],
  getListDirectoryUsersQueryKey: () => ["directory"],
  useGetCaseSuggestions: () => ({ data: [], isLoading: false }),
  useListDirectoryUsers: () => ({
    data: [{ id: "agent-1", displayName: "Agent One", email: "agent@example.com" }],
    isLoading: false,
    isError: false,
  }),
  useCreateCase: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateTechDeskContact: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateTechDeskAsset: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDraftCaseSummary: (options: {
    mutation?: { onSuccess?: (result: { summary: string }) => void };
  }) => ({
    isPending: false,
    mutate: (variables: unknown) => {
      mocks.draftSummary(variables);
      mocks.draftOnSuccess = options.mutation?.onSuccess ?? null;
      if (mocks.resolveDraftImmediately) {
        mocks.draftOnSuccess?.({
          summary: "The customer reports that the tester stops during startup with error E-42, preventing production testing.",
        });
      }
    },
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const crm: CrmData = {
  accounts: [{ id: "account-1", name: "Example Customer" }],
  contacts: [],
  assets: [],
  serviceLocations: [],
};

describe("NewCaseModal AI case summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.draftOnSuccess = null;
    mocks.resolveDraftImmediately = true;
  });

  it("replaces Description with Case Summary and saves the AI draft on the case", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    mocks.submitCase.mockResolvedValue({
      caseId: "CASE-10003",
      title: "Tester stops during startup",
      category: "Hardware",
      owner: "agent@example.com",
      assignedTo: "agent@example.com",
    });

    render(
      <QueryClientProvider client={queryClient}>
        <NewCaseModal
          crm={crm}
          agentName="Agent One"
          agentIdentity="agent@example.com"
          initialAccount={crm.accounts[0]}
          onClose={vi.fn()}
          onCreated={vi.fn()}
          submitCase={mocks.submitCase}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText("Case Summary")).toBeInTheDocument();
    expect(screen.queryByText("Description")).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Brief description of the issue"), {
      target: { value: "Tester stops during startup" },
    });
    fireEvent.change(screen.getByTestId("input-case-summary"), {
      target: { value: "Stops on boot with E-42. Production cannot test parts." },
    });
    fireEvent.click(screen.getByTestId("button-draft-case-summary"));

    expect(mocks.draftSummary).toHaveBeenCalledWith({
      data: {
        title: "Tester stops during startup",
        notes: "Stops on boot with E-42. Production cannot test parts.",
      },
    });
    expect(screen.getByTestId("input-case-summary")).toHaveValue(
      "The customer reports that the tester stops during startup with error E-42, preventing production testing.",
    );
    expect(screen.getByText(/Drafted by AI/)).toBeInTheDocument();

    fireEvent.submit(screen.getByTestId("input-case-summary").closest("form")!);

    await waitFor(() => expect(mocks.submitCase).toHaveBeenCalledWith(expect.objectContaining({
      description: "The customer reports that the tester stops during startup with error E-42, preventing production testing.",
      aiSummary: "The customer reports that the tester stops during startup with error E-42, preventing production testing.",
    })));
  });

  it("automatically drafts an email-created case summary", async () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <NewCaseModal
          crm={crm}
          agentName="Agent One"
          initialAccount={crm.accounts[0]}
          initialValues={{
            title: "Tester stops during startup",
            description: "Customer email says the tester stops with E-42.",
          }}
          autoDraftSummary
          onClose={vi.fn()}
          onCreated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(mocks.draftSummary).toHaveBeenCalledWith({
      data: {
        title: "Tester stops during startup",
        notes: "Customer email says the tester stops with E-42.",
      },
    }));
    expect(screen.getByTestId("input-case-summary")).toHaveValue(
      "The customer reports that the tester stops during startup with error E-42, preventing production testing.",
    );
  });

  it("keeps a manual override made while the automatic draft is pending", async () => {
    mocks.resolveDraftImmediately = false;
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <NewCaseModal
          crm={crm}
          agentName="Agent One"
          initialAccount={crm.accounts[0]}
          initialValues={{
            title: "Tester stops during startup",
            description: "Customer email says the tester stops with E-42.",
          }}
          autoDraftSummary
          onClose={vi.fn()}
          onCreated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(mocks.draftSummary).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByTestId("input-case-summary"), {
      target: { value: "Agent-authored summary that must win." },
    });
    mocks.draftOnSuccess?.({ summary: "Late AI response." });

    expect(screen.getByTestId("input-case-summary")).toHaveValue(
      "Agent-authored summary that must win.",
    );
  });
});