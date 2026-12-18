import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrmData } from "../lib/crm";
import { NewCaseModal } from "./NewCaseModal";

const mocks = vi.hoisted(() => ({
  createContact: vi.fn(),
  createCase: vi.fn(),
  submitCase: vi.fn(),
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
  useCreateCase: (options: {
    mutation?: { onSuccess?: (result: unknown) => void };
  }) => ({
    isPending: false,
    mutate: (variables: unknown) => {
      mocks.createCase(variables);
      options.mutation?.onSuccess?.({
        caseId: "CASE-10003",
        title: "Atomic contact case",
        accountId: "account-1",
        contactId: "td-contact-atomic",
        assetId: null,
        priority: "MEDIUM",
        category: "Other",
        description: "",
        owner: "agent@example.com",
        assignedTo: "agent@example.com",
        contact: {
          id: "td-contact-atomic",
          accountId: "account-1",
          name: "Jordan Lee",
          phone: "+1 555 010 0200",
          email: "jordan@example.com",
        },
        asset: null,
      });
    },
  }),
  useCreateTechDeskAsset: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDraftCaseSummary: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateTechDeskContact: (options: {
    mutation?: { onSuccess?: (contact: unknown) => void };
  }) => ({
    isPending: false,
    mutateAsync: async (variables: unknown) => {
      mocks.createContact(variables);
      const contact = {
        id: "td-contact-1",
        accountId: "account-1",
        name: "Jordan Lee",
        phone: "+1 555 010 0200",
        email: "jordan@example.com",
      };
      options.mutation?.onSuccess?.(contact);
      return contact;
    },
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const crm: CrmData = {
  accounts: [{ id: "account-1", name: "Example Customer" }],
  contacts: [{
    id: "contact-existing",
    accountId: "account-1",
    name: "Existing Person",
    phone: "+1 555 010 0199",
    email: "existing.person@example.com",
  }],
  assets: [],
  serviceLocations: [],
};

describe("NewCaseModal contact creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("never fills missing CRM contact fields from a different email suggestion", () => {
    render(<QueryClientProvider client={new QueryClient()}>
      <NewCaseModal crm={crm} agentName="Agent One" initialAccount={crm.accounts[0]}
        initialContact={{ ...crm.contacts[0]!, phone: "", email: undefined }}
        initialNewContact={{ name: "Jordan Lee", email: "jordan@example.com", phone: "+44 1234 567890" }}
        onClose={vi.fn()} onCreated={vi.fn()} />
    </QueryClientProvider>);
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("");
    expect(screen.getByTestId("input-contact-email")).toHaveValue("");
    fireEvent.click(screen.getByTestId("button-show-create-contact"));
    expect(screen.getByTestId("input-contact-email")).toHaveValue("jordan@example.com");
    expect(screen.getByText(/Unverified email suggestion/)).toBeInTheDocument();
  });

  it("leaves an uncertain suggestion blank and saves the agent's reviewed identity", async () => {
    mocks.submitCase.mockResolvedValue({ caseId: "CASE-10009", contactId: null });
    render(<QueryClientProvider client={new QueryClient()}>
      <NewCaseModal crm={crm} agentName="Agent One" agentIdentity="agent@example.com" initialAccount={crm.accounts[0]}
        initialNewContact={{ name: "", email: "jordan@example.com", phone: null }}
        onClose={vi.fn()} onCreated={vi.fn()} submitCase={mocks.submitCase} />
    </QueryClientProvider>);
    expect(screen.getByTestId("input-new-contact-first-name")).toHaveValue("");
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("");
    fireEvent.change(screen.getByTestId("input-new-contact-first-name"), { target: { value: "Reviewed" } });
    fireEvent.change(screen.getByTestId("input-new-contact-last-name"), { target: { value: "Person" } });
    fireEvent.change(screen.getByTestId("input-contact-email"), { target: { value: "reviewed@example.com" } });
    fireEvent.change(screen.getByTestId("input-contact-phone"), { target: { value: "+44 1234 567890" } });
    fireEvent.change(screen.getByPlaceholderText("Brief description of the issue"), { target: { value: "Reviewed intake" } });
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);
    await waitFor(() => expect(mocks.submitCase).toHaveBeenCalledWith(expect.objectContaining({
      newContact: { accountId: "account-1", name: "Reviewed Person", email: "reviewed@example.com", phone: "+44 1234 567890" },
    })));
  });

  it("prefills all four fields on New Contact even after a CRM match, and preserves agent edits across toggles", () => {
    render(<QueryClientProvider client={new QueryClient()}>
      <NewCaseModal crm={crm} agentName="Agent One" initialAccount={crm.accounts[0]}
        initialContact={crm.contacts[0]} autoOpenNewContact={false}
        initialNewContact={{ name: "Jordan Lee", email: "jordan@example.com", phone: "+44 1234 567890" }}
        onClose={vi.fn()} onCreated={vi.fn()} />
    </QueryClientProvider>);
    expect(screen.queryByTestId("new-contact-form")).toBeNull();
    fireEvent.click(screen.getByTestId("button-show-create-contact"));
    expect(screen.getByTestId("input-new-contact-first-name")).toHaveValue("Jordan");
    expect(screen.getByTestId("input-new-contact-last-name")).toHaveValue("Lee");
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("+44 1234 567890");
    expect(screen.getByTestId("input-contact-email")).toHaveValue("jordan@example.com");
    fireEvent.change(screen.getByTestId("input-new-contact-first-name"), { target: { value: "Jo" } });
    fireEvent.change(screen.getByTestId("input-new-contact-last-name"), { target: { value: "Smith" } });
    fireEvent.change(screen.getByTestId("input-contact-phone"), { target: { value: "+44 9876 543210" } });
    fireEvent.change(screen.getByTestId("input-contact-email"), { target: { value: "jo@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Existing Contact" }));
    fireEvent.click(screen.getByTestId("button-show-create-contact"));
    expect(screen.getByTestId("input-new-contact-first-name")).toHaveValue("Jo");
    expect(screen.getByTestId("input-new-contact-last-name")).toHaveValue("Smith");
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("+44 9876 543210");
    expect(screen.getByTestId("input-contact-email")).toHaveValue("jo@example.com");
  });

  it("does not auto-create a matched contact missing from the local snapshot and leaves unknown details blank", () => {
    render(<QueryClientProvider client={new QueryClient()}>
      <NewCaseModal crm={crm} agentName="Agent One" initialAccount={crm.accounts[0]}
        autoOpenNewContact={false} initialNewContact={{ name: "", email: "customer@example.com", phone: null }}
        onClose={vi.fn()} onCreated={vi.fn()} />
    </QueryClientProvider>);
    expect(screen.queryByTestId("new-contact-form")).toBeNull();
    fireEvent.click(screen.getByTestId("button-show-create-contact"));
    expect(screen.getByTestId("input-new-contact-first-name")).toHaveValue("");
    expect(screen.getByTestId("input-new-contact-last-name")).toHaveValue("");
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("");
    expect(screen.getByTestId("input-contact-email")).toHaveValue("customer@example.com");
  });

  it("opens and prefills New Contact from an unmatched email sender", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <NewCaseModal
          crm={crm}
          agentName="Agent One"
          initialAccount={crm.accounts[0]}
          initialNewContact={{
            name: "Bobby Tait",
            email: "bobbytait28@gmail.com",
            phone: "+1 (267) 555-0198",
          }}
          onClose={vi.fn()}
          onCreated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("new-contact-form")).toBeInTheDocument();
    expect(screen.getByTestId("input-new-contact-first-name")).toHaveValue("Bobby");
    expect(screen.getByTestId("input-new-contact-last-name")).toHaveValue("Tait");
    expect(screen.getByTestId("input-contact-email")).toHaveValue("bobbytait28@gmail.com");
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("+1 (267) 555-0198");
  });

  it("shows the existing-contact dropdown first and creates a new contact with the case", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const onCreated = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <NewCaseModal
          crm={crm}
          agentName="Agent One"
          agentIdentity="agent@example.com"
          initialAccount={crm.accounts[0]}
          onClose={vi.fn()}
          onCreated={onCreated}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByTestId("button-show-create-contact"));
    fireEvent.change(screen.getByTestId("input-new-contact-first-name"), {
      target: { value: "Jordan" },
    });
    fireEvent.change(screen.getByTestId("input-new-contact-last-name"), {
      target: { value: "Lee" },
    });
    fireEvent.change(screen.getByTestId("input-contact-phone"), {
      target: { value: "+1 555 010 0200" },
    });
    fireEvent.change(screen.getByTestId("input-contact-email"), {
      target: { value: "jordan@example.com" },
    });
    fireEvent.change(screen.getByPlaceholderText("Brief description of the issue"), {
      target: { value: "Atomic contact case" },
    });
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);

    await waitFor(() => expect(mocks.createCase).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accountId: "account-1",
        contactId: null,
        newContact: {
          accountId: "account-1",
          name: "Jordan Lee",
          phone: "+1 555 010 0200",
          email: "jordan@example.com",
        },
      }),
    }));
    expect(mocks.createContact).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({
      contactId: "td-contact-atomic",
      contact: "Jordan Lee",
    }));
    expect(queryClient.getQueryData(["crm-contacts"])).toEqual([
      expect.objectContaining({ id: "td-contact-atomic" }),
    ]);
  });

  it("finds an existing contact by email address", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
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
        />
      </QueryClientProvider>,
    );

    const contactSearch = screen.getByPlaceholderText("Search name, email, or phone for this account…");
    fireEvent.change(contactSearch, { target: { value: "PERSON@EXAMPLE" } });

    expect(screen.getByRole("button", { name: /Existing Person/ })).toBeInTheDocument();
    expect(screen.getByText("existing.person@example.com")).toBeInTheDocument();
  });
});
