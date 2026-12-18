import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CrmData } from "../lib/crm";

const f = vi.hoisted(() => ({
  bulk: vi.fn(async () => []), lookup: vi.fn(), render: vi.fn(), failRefresh: false,
}));
vi.mock("@workspace/api-client-react", () => ({
  getGetCrmWorkspaceQueryKey: () => ["/api/crm/workspace"],
  getListCasesQueryKey: () => ["/api/cases"],
  getGetCrmSourceQueryKey: () => ["/api/crm/source"],
  getListCrmAccountsQueryKey: () => ["/api/crm/accounts"],
  getListCrmContactsQueryKey: () => ["/api/crm/contacts"],
  getListCrmAssetsQueryKey: () => ["/api/crm/assets"],
  getListCrmServiceLocationsQueryKey: () => ["/api/crm/servicelocations"],
  useListCases: () => useQuery({ queryKey: ["/api/cases"], queryFn: async () => [{
    id: "CASE-1", accountId: "a1", contactId: null, assetId: null, title: "Case",
  }] }),
  useGetCrmWorkspace: () => useQuery({ queryKey: ["/api/crm/workspace"], queryFn: async () => {
    if (f.failRefresh) throw new Error("Temporary refresh failure");
    return ({
    accounts: [{ id: "a1", name: "Linked customer" }], contacts: [], assets: [], serviceLocations: [], truncated: false,
    });
  } }),
  useGetCrmSource: () => ({ data: { liveError: "CRM database connecting…" } }),
  listCrmAccounts: f.bulk, listCrmContacts: f.bulk,
  listCrmAssets: f.bulk, listCrmServiceLocations: f.bulk,
  searchCrmRecords: f.lookup,
}));
vi.mock("../App", () => ({ default: (props: { crm: CrmData; cases: { customer: string }[] }) => {
  f.render(props);
  return <div>
    <p>{props.cases[0]?.customer}</p>
    <input aria-label="Unsaved note" defaultValue="" />
    <button onClick={() => { void props.crm.lookup?.("account", "Different"); }}>Find customer</button>
    <span>{props.crm.remote ? "Bounded advanced lookup" : "Local lookup"}</span>
  </div>;
} }));
import { WorkspaceBoot } from "./WorkspaceBoot";
afterEach(() => { cleanup(); vi.clearAllMocks(); f.failRefresh = false; });

describe("lightweight case startup", () => {
  it("preserves the mounted case and unsaved work if background CRM refresh fails", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><WorkspaceBoot agentId="agent" agentName="Agent" agentIdentity="agent@example.test" onLogout={() => {}} /></QueryClientProvider>);
    await screen.findByText("Linked customer");
    const note = screen.getByLabelText("Unsaved note");
    fireEvent.change(note, { target: { value: "Keep my unsaved work" } });
    f.failRefresh = true;
    await client.invalidateQueries({ queryKey: ["/api/crm/workspace"] });
    await screen.findByText(/Previously loaded details remain visible/);
    expect(screen.getByLabelText("Unsaved note")).toBe(note);
    expect(note).toHaveValue("Keep my unsaved work");
  });
  it("renders linked case labels while bulk CRM is still connecting and never fetches full collections", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><WorkspaceBoot agentId="agent" agentName="Agent" agentIdentity="agent@example.test" onLogout={() => {}} /></QueryClientProvider>);
    await screen.findByText("Linked customer");
    expect(f.bulk).not.toHaveBeenCalled();
    expect(f.lookup).not.toHaveBeenCalled();
  });

  it("searches only on explicit lookup and never supplies a full-CRM loader", async () => {
    f.lookup.mockResolvedValue({ accounts: [{ id: "a2", name: "Different customer" }], contacts: [], assets: [], serviceLocations: [], truncated: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><WorkspaceBoot agentId="agent" agentName="Agent" agentIdentity="agent@example.test" onLogout={() => {}} /></QueryClientProvider>);
    await screen.findByText("Linked customer");
    fireEvent.click(screen.getByText("Find customer"));
    await waitFor(() => expect(f.lookup).toHaveBeenCalledWith({ kind: "account", q: "Different" }));
    await waitFor(() => expect(f.render.mock.lastCall?.[0].crm.accounts).toContainEqual({ id: "a2", name: "Different customer" }));
    expect(f.bulk).not.toHaveBeenCalled();
    expect(screen.getByText("Bounded advanced lookup")).toBeInTheDocument();
    expect(f.render.mock.lastCall?.[0].crm).not.toHaveProperty("ensureFull");
  });
});
