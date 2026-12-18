import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrmWorkspaceData } from "@workspace/api-client-react";
import { useCrmSearch, emptyCrm, crmRecordsChanged } from "../lib/crm-search";
import { AccountsReport } from "./AccountsReport";
import { NewCaseModal } from "./NewCaseModal";
import { ReassignCrmRecordDialog } from "./ReassignCrmRecordDialog";

const f = vi.hoisted(() => ({ search: vi.fn(), move: vi.fn() }));
vi.mock("@workspace/api-client-react", async importOriginal => ({
  ...await importOriginal<typeof import("@workspace/api-client-react")>(),
  searchCrmRecords: f.search,
  useGetCaseSuggestions: () => ({ data: [] }),
  useDraftCaseSummary: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateCase: () => ({ mutate: vi.fn(), isPending: false }),
  useReassignCrmContact: () => ({ mutateAsync: f.move }),
  useReassignCrmAsset: () => ({ mutateAsync: f.move }),
}));
const account = { id: "account:1", name: "Original customer" };
const destination = { id: "account:2", name: "Machine owner" };
const asset = { id: "machine:late", accountId: destination.id, name: "Late-page machine", serialNumber: "ST-AFR-12345GB" };
const remote = { ...emptyCrm, remote: true };
const page = (data: Partial<CrmWorkspaceData> = {}): CrmWorkspaceData => ({ ...emptyCrm, truncated: false, nextOffset: null, ...data });
const wrap = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
afterEach(() => { cleanup(); vi.clearAllMocks(); });
beforeEach(() => { f.search.mockReset().mockResolvedValue(page()); f.move.mockReset(); });

describe("bounded remote CRM workflows", () => {
  it("loads subsequent pages explicitly and keeps them across refreshes", async () => {
    f.search.mockImplementation(async ({ offset }: { offset: number }) => offset === 100
      ? page({ accounts: [destination] })
      : page({ accounts: [account], truncated: true, nextOffset: 100 }));
    const { result } = renderHook(() => useCrmSearch({ kind: "account", q: "" }, true));
    await waitFor(() => expect(result.current.data.accounts).toEqual([account]));
    expect(f.search).toHaveBeenCalledTimes(1);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.data.accounts).toEqual([account, destination]));
    expect(result.current.hasMore).toBe(false);
    act(crmRecordsChanged);
    await waitFor(() => expect(f.search).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data.accounts).toEqual([account, destination]);
  });

  it("cancels old query/scope results and never displays them in the new scope", async () => {
    let finish: (data: CrmWorkspaceData) => void = () => {};
    f.search.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue(page({ assets: [asset], accounts: [destination] }));
    const { result, rerender } = renderHook(({ accountId }) => useCrmSearch({ kind: "asset", q: "ST", accountId }, true),
      { initialProps: { accountId: account.id } });
    await waitFor(() => expect(f.search).toHaveBeenCalledTimes(1));
    const oldSignal = f.search.mock.calls[0][1].signal as AbortSignal;
    rerender({ accountId: destination.id });
    expect(result.current.data.assets).toEqual([]);
    expect(oldSignal.aborted).toBe(true);
    await waitFor(() => expect(result.current.data.assets).toEqual([asset]));
    await act(async () => finish(page({ assets: [{ ...asset, id: "wrong-record" }] })));
    expect(result.current.data.assets).toEqual([asset]);
  });

  it("retains loaded data on a refresh error and offers a working retry", async () => {
    f.search.mockResolvedValueOnce(page({ accounts: [account] })).mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue(page({ accounts: [destination] }));
    const { result } = renderHook(() => useCrmSearch({ kind: "directory", q: "serial" }, true));
    await waitFor(() => expect(result.current.data.accounts).toEqual([account]));
    act(crmRecordsChanged);
    await waitFor(() => expect(result.current.error?.message).toBe("Unavailable"));
    expect(result.current.data.accounts).toEqual([account]);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.data.accounts).toEqual([destination]));
    expect(result.current.error).toBeNull();
  });

  it("uses server directory matches and paginates an expanded account section", async () => {
    f.search.mockImplementation(async ({ kind, q, offset }: { kind: string; q: string; offset: number }) => {
      if (kind === "directory") return page({ accounts: [destination], recordCounts: [{ id: destination.id, contacts: 0, assets: 101 }] });
      if (kind === "account") return page({ accounts: [destination] });
      if (kind === "asset") return offset === 100 ? page({ assets: [asset], accounts: [destination] })
        : page({ assets: [{ ...asset, id: "machine:first", name: "First machine" }], accounts: [destination], truncated: true, nextOffset: 100 });
      throw new Error(`Unexpected search ${kind}/${q}`);
    });
    render(<AccountsReport crm={remote} cases={[]} onClose={vi.fn()} onSelectCase={vi.fn()} />);
    fireEvent.change(screen.getByTestId("input-search-accounts"), { target: { value: asset.serialNumber } });
    // The account's name doesn't contain the serial; don't re-filter server matches.
    fireEvent.click(await screen.findByTestId(`button-account-${destination.id}`));
    fireEvent.click(screen.getByTestId("button-toggle-assets"));
    await screen.findByText("First machine");
    fireEvent.click(screen.getByRole("button", { name: "Load more assets" }));
    await screen.findByText(asset.name);
    expect(f.search).toHaveBeenCalledWith(expect.objectContaining({ kind: "asset", accountId: destination.id, offset: 100 }), expect.anything());
    expect(f.search.mock.calls.some(([params]) => params.kind === "contact" || params.kind === "location")).toBe(false);
  });

  it("preserves cross-account Yes/No approval and reviewed creation for a later-page serial match", async () => {
    f.search.mockImplementation(async ({ kind, accountId, offset }: { kind: string; accountId?: string; offset: number }) => kind === "asset" && !accountId
      ? offset === 100 ? page({ accounts: [destination], assets: [asset] })
        : page({ accounts: [destination], assets: [{ ...asset, id: "machine:first", name: "Earlier machine" }], nextOffset: 100, truncated: true })
      : page());
    const submit = vi.fn().mockResolvedValue({ caseId: "CASE-10001", title: "Repair", category: "Hardware", accountId: destination.id, assetId: asset.id, contactId: null });
    const onCreated = vi.fn();
    render(<NewCaseModal crm={{ ...remote, accounts: [account], contacts: [{ id: "old-contact", accountId: account.id, name: "Old contact", phone: "123" }] }}
      initialAccount={account} initialContact={{ id: "old-contact", accountId: account.id, name: "Old contact", phone: "123" }}
      initialValues={{ title: "Repair", category: "Hardware", serialNumber: "ST-AFR-12345GB" }}
      submitCase={submit} onCreated={onCreated} onClose={vi.fn()} agentName="Agent" />, { wrapper: wrap });
    fireEvent.click(screen.getByTestId("asset-search-all-accounts"));
    await screen.findByText("Earlier machine");
    fireEvent.click(screen.getByRole("button", { name: "Load more assets" }));
    fireEvent.pointerDown(await screen.findByText(asset.name));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    expect(screen.getByText(account.name)).toBeInTheDocument();
    expect(screen.getAllByText("Old contact").length).toBeGreaterThan(0);
    fireEvent.focus(screen.getByPlaceholderText("Search by serial number or asset name…"));
    fireEvent.pointerDown(await screen.findByText(asset.name));
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(screen.queryAllByText("Old contact")).toHaveLength(0);
    expect(screen.getByTestId("input-contact-phone")).toHaveValue("");
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ accountId: destination.id, assetId: asset.id, contactId: null })));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ customer: destination.name, assetId: asset.id, serialNumber: asset.serialNumber })));
  });

  it("reaches a later destination page and sends the expected-account concurrency guard", async () => {
    f.search.mockImplementation(async ({ offset }: { offset: number }) => offset === 100 ? page({ accounts: [destination] })
      : page({ accounts: [account], nextOffset: 100, truncated: true }));
    const record = { id: "contact:local", accountId: account.id, name: "Contact", phone: "123" };
    f.move.mockResolvedValue({ ...record, accountId: destination.id });
    render(<ReassignCrmRecordDialog crm={{ ...remote, accounts: [account] }} kind="contact" record={record} onClose={vi.fn()} onMoved={vi.fn()} />, { wrapper: wrap });
    fireEvent.click(await screen.findByRole("button", { name: "Load more accounts" }));
    fireEvent.click(await screen.findByTestId(`reassign-account-${destination.id}`));
    fireEvent.click(screen.getByTestId("checkbox-confirm-reassign"));
    fireEvent.click(screen.getByTestId("button-confirm-reassign"));
    await waitFor(() => expect(f.move).toHaveBeenCalledWith({ recordId: record.id, data: { accountId: destination.id, expectedAccountId: account.id } }));
  });
});
