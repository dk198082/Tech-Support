import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrmData } from "../lib/crm";
import { NewCaseModal } from "./NewCaseModal";

const mocks = vi.hoisted(() => ({
  createAsset: vi.fn(),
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
  useCreateCase: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateTechDeskContact: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDraftCaseSummary: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateTechDeskAsset: (options: {
    mutation?: { onSuccess?: (asset: unknown) => void };
  }) => ({
    isPending: false,
    mutateAsync: async (variables: unknown) => {
      mocks.createAsset(variables);
      const asset = {
        id: "td-asset-1",
        accountId: "account-1",
        name: "Model 5ST",
        serialNumber: "SN-12345",
      };
      options.mutation?.onSuccess?.(asset);
      return asset;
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

describe("NewCaseModal asset creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows an email serial hint and keeps it when the agent chooses New Asset", () => {
    render(<QueryClientProvider client={new QueryClient()}>
      <NewCaseModal crm={crm} agentName="Agent One" initialAccount={crm.accounts[0]}
        initialValues={{ serialNumber: "232675-4" }} onClose={vi.fn()} onCreated={vi.fn()} />
    </QueryClientProvider>);
    expect(screen.getByText(/Serial found in email: 232675-4/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-show-create-asset"));
    expect(screen.getByPlaceholderText("Serial Number")).toHaveValue("232675-4");
    expect(mocks.createAsset).not.toHaveBeenCalled();
  });

  const assetCrm: CrmData = {
    accounts: [{ id: "account-1", name: "Inferred Customer" }, { id: "account-2", name: "Asset Customer" }],
    contacts: [{ id: "contact-1", accountId: "account-1", name: "Wrong Contact", phone: "555-1234", email: "wrong@example.com" }],
    assets: [
      { id: "asset-2", accountId: "account-2", name: "Existing Machine", serialNumber: "SN-OTHER" },
      { id: "asset-1", accountId: "account-1", name: "Account Machine", serialNumber: "SN-OWN" },
    ],
    serviceLocations: [],
  };

  function mountAssetCase(initialAsset = false, includeCustomer = true) {
    const onClose = vi.fn();
    mocks.submitCase.mockResolvedValue({
      caseId: "CASE-10004", title: "Repair", accountId: "account-2",
      contactId: null, assetId: "asset-2", category: "Other",
      owner: "agent@example.com", assignedTo: "agent@example.com",
    });
    render(<QueryClientProvider client={new QueryClient()}>
      <NewCaseModal crm={assetCrm} agentName="Agent One" agentIdentity="agent@example.com"
        initialAccount={includeCustomer ? assetCrm.accounts[0] : undefined}
        initialContact={includeCustomer ? assetCrm.contacts[0] : undefined}
        initialAsset={initialAsset ? assetCrm.assets[0] : undefined}
        onClose={onClose} onCreated={vi.fn()} submitCase={mocks.submitCase} />
    </QueryClientProvider>);
    return { onClose };
  }

  async function expectAssetCustomerSaved() {
    expect(screen.getByText("Asset Customer")).toBeInTheDocument();
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("");
    expect(screen.getByTestId("input-contact-email")).toHaveValue("");
    expect(screen.queryByText("Wrong Contact")).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Brief description of the issue"), { target: { value: "Repair" } });
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);
    await waitFor(() => expect(mocks.submitCase).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "account-2", assetId: "asset-2", contactId: null,
    })));
  }

  it("gives a prefilled asset priority over an inferred account and contact", async () => {
    mountAssetCase(true);
    await expectAssetCustomerSaved();
  });

  it("defaults to this account, supports both scopes, and changes customers only after Yes", async () => {
    mountAssetCase();
    expect(screen.getByTestId("asset-search-this-account")).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByPlaceholderText("Search by serial number or asset name…"), { target: { value: "SN-OTHER" } });
    expect(screen.queryByText("Existing Machine")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("asset-search-all-accounts"));
    expect(screen.getByTestId("asset-search-all-accounts")).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Existing Machine")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("asset-search-this-account"));
    expect(screen.queryByText("Existing Machine")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("asset-search-all-accounts"));
    fireEvent.pointerDown(await screen.findByText("Existing Machine"));
    const confirmation = await screen.findByRole("alertdialog");
    expect(confirmation).toHaveTextContent("Change customer to match chosen asset?");
    expect(confirmation).toHaveClass("z-[10020]");
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("555-1234");
    expect(screen.getByText("Inferred Customer")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Brief description of the issue"), { target: { value: "Repair" } });
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);
    expect(mocks.submitCase).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await expectAssetCustomerSaved();
  });

  it("leaves the customer, contact, and asset unchanged after No", async () => {
    mountAssetCase();
    fireEvent.click(screen.getByTestId("asset-search-all-accounts"));
    fireEvent.change(screen.getByPlaceholderText("Search by serial number or asset name…"), { target: { value: "SN-OTHER" } });
    fireEvent.pointerDown(await screen.findByText("Existing Machine"));
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByText("Inferred Customer")).toBeInTheDocument();
    expect(screen.getByText("Wrong Contact", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("555-1234");
    expect(screen.getByTestId("input-contact-email")).toHaveValue("wrong@example.com");
    expect(screen.queryByTestId("input-asset-serial-number")).not.toBeInTheDocument();
    mocks.submitCase.mockResolvedValue({ caseId: "CASE-10004", accountId: "account-1", contactId: "contact-1", assetId: null, title: "Repair", category: "Other" });
    fireEvent.change(screen.getByPlaceholderText("Brief description of the issue"), { target: { value: "Repair" } });
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);
    await waitFor(() => expect(mocks.submitCase).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "account-1", contactId: "contact-1", assetId: null,
    })));
  });

  it("treats Escape as No without closing the case form", async () => {
    const { onClose } = mountAssetCase();
    fireEvent.click(screen.getByTestId("asset-search-all-accounts"));
    fireEvent.change(screen.getByPlaceholderText("Search by serial number or asset name…"), { target: { value: "SN-OTHER" } });
    fireEvent.pointerDown(await screen.findByText("Existing Machine"));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Inferred Customer")).toBeInTheDocument();
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("555-1234");
  });

  it("selects an asset from the same account without confirmation or clearing the contact", async () => {
    mountAssetCase();
    fireEvent.change(screen.getByPlaceholderText("Search by serial number or asset name…"), { target: { value: "SN-OWN" } });
    fireEvent.pointerDown(await screen.findByText("Account Machine"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("input-asset-serial-number")).toHaveValue("SN-OWN");
    expect(screen.getByText("Wrong Contact", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("555-1234");
  });

  it("searches all accounts and fills the customer directly when none has been chosen", async () => {
    mountAssetCase(false, false);
    expect(screen.getByTestId("asset-search-this-account")).toBeDisabled();
    expect(screen.getByTestId("asset-search-all-accounts")).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByPlaceholderText("Search by serial number or asset name…"), { target: { value: "SN-OTHER" } });
    fireEvent.pointerDown(await screen.findByText("Existing Machine"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await expectAssetCustomerSaved();
  });

  it("shows the asset dropdown first and creates a new asset with the case", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const onCreated = vi.fn();
    mocks.submitCase.mockResolvedValue({
      caseId: "CASE-10002",
      title: "New asset case",
      category: "Other",
      owner: "agent@example.com",
      assignedTo: "agent@example.com",
      contact: null,
      asset: {
        id: "td-asset-1",
        accountId: "account-1",
        name: "Model 5ST",
        serialNumber: "SN-12345",
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <NewCaseModal
          crm={crm}
          agentName="Agent One"
          agentIdentity="agent@example.com"
          initialAccount={crm.accounts[0]}
          onClose={vi.fn()}
          onCreated={onCreated}
          submitCase={mocks.submitCase}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByPlaceholderText("Search by serial number or asset name…")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-show-create-asset"));
    expect(screen.queryByPlaceholderText("Search by serial number or asset name…")).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-new-asset-name"), {
      target: { value: "Model 5ST" },
    });
    fireEvent.change(screen.getByTestId("input-asset-serial-number"), {
      target: { value: "SN-12345" },
    });
    fireEvent.change(screen.getByPlaceholderText("Brief description of the issue"), {
      target: { value: "New asset case" },
    });

    expect(mocks.createAsset).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);

    expect(mocks.createAsset).not.toHaveBeenCalled();
    expect(mocks.submitCase).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "account-1",
      assetId: null,
      newAsset: {
        accountId: "account-1",
        name: "Model 5ST",
        serialNumber: "SN-12345",
      },
    }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({
      assetId: "td-asset-1",
      asset: "Model 5ST",
      serialNumber: "SN-12345",
    })));
    expect(queryClient.getQueryData(["crm-assets"])).toEqual([
      expect.objectContaining({ id: "td-asset-1", name: "Model 5ST" }),
    ]);
  });
});
