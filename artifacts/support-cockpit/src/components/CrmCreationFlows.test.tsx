import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsReport } from "./AccountsReport";
import { CaseHeader } from "./CaseHeader";
import type { CrmData } from "../lib/crm";
import type { Case } from "../lib/types";

const mocks = vi.hoisted(() => ({
  createContact: vi.fn(),
  createAsset: vi.fn(),
}));

vi.mock("@workspace/api-client-react", () => ({
  getListCrmContactsQueryKey: () => ["crm-contacts"],
  getListCrmAssetsQueryKey: () => ["crm-assets"],
  getListDirectoryUsersQueryKey: () => ["directory-users"],
  useListDirectoryUsers: () => ({ data: [] }),
  useCreateTechDeskContact: () => ({ mutateAsync: mocks.createContact, isPending: false }),
  useCreateTechDeskAsset: () => ({ mutateAsync: mocks.createAsset, isPending: false }),
}));

beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const account = { id: "acct-1", name: "Acme Manufacturing" };
const contact = { id: "contact-1", accountId: account.id, name: "Alex Morgan", phone: "N/A" };
const asset = { id: "asset-1", accountId: account.id, name: "Existing Machine", serialNumber: "SN-1" };
const crm: CrmData = { accounts: [account], contacts: [contact], assets: [asset], serviceLocations: [] };
const caseData = {
  id: "CASE-10001", title: "Machine issue", accountId: account.id, contactId: contact.id, assetId: asset.id,
  customer: account.name, contact: contact.name, asset: asset.name, serialNumber: asset.serialNumber,
  owner: "agent@example.com", assignedTo: "agent@example.com", status: "In Progress",
  priority: "HIGH", slaSecondsRemaining: 3600, category: "Hardware",
  nextActionBy: "", createdAt: "2026-09-01T12:00:00.000Z", modifiedAt: "2026-09-01T12:00:00.000Z",
} as Case;

function setup(view: "lookup" | "case") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onCrmChange = vi.fn();
  function Harness() {
    const contacts = useQuery({ queryKey: ["crm-contacts"], queryFn: async () => crm.contacts, initialData: crm.contacts });
    const assets = useQuery({ queryKey: ["crm-assets"], queryFn: async () => crm.assets, initialData: crm.assets });
    const liveCrm = { ...crm, contacts: contacts.data, assets: assets.data };
    return view === "lookup" ? (
      <AccountsReport crm={liveCrm} cases={[]} onSelectCase={vi.fn()} onClose={vi.fn()} />
    ) : (
      <CaseHeader
        caseData={caseData} crm={liveCrm} onCrmChange={onCrmChange}
        logEntries={[]} priority="HIGH" status="In Progress" slaSeconds={3600}
        onPriorityChange={vi.fn()} onStatusChange={vi.fn()}
        category="Hardware" onCategoryChange={vi.fn()} nextActionBy=""
        onNextActionByChange={vi.fn()} onOwnerChange={vi.fn()} owner="agent@example.com"
        assignedTo="agent@example.com" onAssignedToChange={vi.fn()} externalContacts={[]}
      />
    );
  }
  render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
  if (view === "lookup") fireEvent.click(screen.getByTestId("button-account-acct-1"));
  return { client, onCrmChange };
}

describe("creating CRM records outside New Case", () => {
  beforeEach(() => {
    mocks.createContact.mockReset().mockResolvedValue({
      id: "contact-new", accountId: account.id, name: "Bill Smith", phone: "N/A", email: "bill@example.com",
    });
    mocks.createAsset.mockReset().mockResolvedValue({
      id: "asset-new", accountId: account.id, name: "New Machine", serialNumber: "SN-NEW",
    });
  });

  it("creates a contact from Customer Lookup and opens its details", async () => {
    const { client } = setup("lookup");
    fireEvent.click(screen.getByTestId("button-create-account-contact"));
    fireEvent.change(screen.getByTestId("input-create-contact-first-name"), { target: { value: "Bill" } });
    fireEvent.change(screen.getByTestId("input-create-contact-last-name"), { target: { value: "Smith" } });
    fireEvent.change(screen.getByTestId("input-create-contact-email"), { target: { value: "bill@example.com" } });
    fireEvent.click(screen.getByTestId("button-save-create-crm"));

    await waitFor(() => expect(screen.getByTestId("link-email-contact-contact-new")).toHaveTextContent("bill@example.com"));
    expect(mocks.createContact).toHaveBeenCalledWith({
      data: { accountId: account.id, name: "Bill Smith", email: "bill@example.com" },
    });
    expect(client.getQueryData<Array<{ id: string }>>(["crm-contacts"])?.map(c => c.id)).toContain("contact-new");
  });

  it("creates an asset from Customer Lookup and opens its details", async () => {
    setup("lookup");
    fireEvent.click(screen.getByTestId("button-create-account-asset"));
    fireEvent.change(screen.getByTestId("input-create-asset-name"), { target: { value: "New Machine" } });
    fireEvent.change(screen.getByTestId("input-create-asset-serial-number"), { target: { value: "SN-NEW" } });
    fireEvent.click(screen.getByTestId("button-save-create-crm"));

    await waitFor(() => expect(screen.getByTestId("text-asset-name-asset-new")).toHaveTextContent("New Machine"));
    expect(mocks.createAsset).toHaveBeenCalledWith({
      data: { accountId: account.id, name: "New Machine", serialNumber: "SN-NEW" },
    });
  });

  it.each([
    ["contact", "button-create-case-contact", "input-create-contact-first-name", "Bill", "input-create-contact-last-name", "Smith", "contact-new"],
    ["asset", "button-create-case-asset", "input-create-asset-name", "New Machine", "input-create-asset-serial-number", "SN-NEW", "asset-new"],
  ])("links a new %s to the open case", async (kind, action, firstField, firstValue, secondField, secondValue, id) => {
    const { onCrmChange } = setup("case");
    fireEvent.click(screen.getByTestId(action));
    fireEvent.change(screen.getByTestId(firstField), { target: { value: firstValue } });
    fireEvent.change(screen.getByTestId(secondField), { target: { value: secondValue } });
    fireEvent.click(screen.getByTestId("button-save-create-crm"));

    await waitFor(() => expect(onCrmChange).toHaveBeenCalledWith({
      accountId: account.id,
      contactId: kind === "contact" ? id : contact.id,
      assetId: kind === "asset" ? id : asset.id,
    }));
  });

  it("keeps the creation form open when saving fails", async () => {
    mocks.createAsset.mockRejectedValueOnce(new Error("CRM temporarily unavailable"));
    setup("lookup");
    fireEvent.click(screen.getByTestId("button-create-account-asset"));
    fireEvent.change(screen.getByTestId("input-create-asset-name"), { target: { value: "New Machine" } });
    fireEvent.change(screen.getByTestId("input-create-asset-serial-number"), { target: { value: "SN-NEW" } });
    fireEvent.click(screen.getByTestId("button-save-create-crm"));

    await waitFor(() => expect(screen.getByTestId("error-create-crm-record")).toHaveTextContent("CRM temporarily unavailable"));
    expect(screen.getByTestId("dialog-create-asset")).toBeInTheDocument();
  });
});