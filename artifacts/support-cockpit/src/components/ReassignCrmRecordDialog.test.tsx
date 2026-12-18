import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReassignCrmRecordDialog } from "./ReassignCrmRecordDialog";
const h = vi.hoisted(() => ({ contact: vi.fn(), asset: vi.fn() }));
vi.mock("@workspace/api-client-react", () => ({
  getListCrmContactsQueryKey: () => ["contacts"], getListCrmAssetsQueryKey: () => ["assets"],
  useReassignCrmContact: () => ({ mutateAsync: h.contact }),
  useReassignCrmAsset: () => ({ mutateAsync: h.asset }),
}));
const accounts = [{ id: "a1", name: "Old Account" }, { id: "a2", name: "New Account", accountNumberUk: "UK-222" }, { id: "a3", name: "Third Account" }];
const contact = { id: "r1", accountId: "a1", name: "Alex", phone: "123" };
const asset = { id: "r2", accountId: "a1", name: "Machine", serialNumber: "SN-1" };
beforeEach(() => { h.contact.mockReset().mockResolvedValue({ ...contact, accountId: "a2" }); h.asset.mockReset().mockResolvedValue({ ...asset, accountId: "a2" }); });
function setup(kind: "contact" | "asset" = "contact") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["contacts"], [contact]); client.setQueryData(["assets"], [asset]);
  const onClose = vi.fn(), onMoved = vi.fn();
  render(<QueryClientProvider client={client}><ReassignCrmRecordDialog kind={kind} record={kind === "contact" ? contact : asset} crm={{ accounts, contacts: [contact], assets: [asset], serviceLocations: [] }} onClose={onClose} onMoved={onMoved} /></QueryClientProvider>);
  return { client, onClose, onMoved };
}
function chooseAndConfirm() {
  fireEvent.click(screen.getByTestId("reassign-account-a2"));
  fireEvent.click(screen.getByTestId("checkbox-confirm-reassign"));
  fireEvent.click(screen.getByTestId("button-confirm-reassign"));
}
describe("Reassignment confirmation", () => {
  it.each(["contact", "asset"] as const)("moves a %s only after confirmation and updates the shared lookup cache", async kind => {
    const { client, onMoved } = setup(kind);
    expect(screen.getByTestId("button-confirm-reassign")).toBeDisabled();
    expect(screen.queryByTestId("reassign-account-a1")).toBeNull();
    chooseAndConfirm();
    const mock = kind === "contact" ? h.contact : h.asset;
    await waitFor(() => expect(onMoved).toHaveBeenCalledWith("a2", expect.objectContaining({ accountId: "a2" })));
    expect(mock).toHaveBeenCalledWith({ recordId: kind === "contact" ? "r1" : "r2", data: { accountId: "a2", expectedAccountId: "a1" } });
    expect(client.getQueryData<(typeof contact)[]>([kind === "contact" ? "contacts" : "assets"])?.[0].accountId).toBe("a2");
  });
  it("searches account numbers, not just names", () => {
    setup();
    fireEvent.change(screen.getByTestId("input-reassign-account-search"), { target: { value: "UK-222" } });
    expect(screen.getByTestId("reassign-account-a2")).toBeInTheDocument();
    expect(screen.queryByTestId("reassign-account-a3")).toBeNull();
  });
  it("cancel leaves records untouched", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByTestId("button-cancel-reassign"));
    expect(onClose).toHaveBeenCalled();
    expect(h.contact).not.toHaveBeenCalled();
  });
  it("changing destinations requires a new confirmation", () => {
    setup();
    fireEvent.click(screen.getByTestId("reassign-account-a2"));
    fireEvent.click(screen.getByTestId("checkbox-confirm-reassign"));
    fireEvent.click(screen.getByTestId("reassign-account-a3"));
    expect(screen.getByTestId("button-confirm-reassign")).toBeDisabled();
  });
  it("shows server conflicts without falsely completing a move", async () => {
    h.contact.mockRejectedValue({ status: 409, data: { error: "Account changed; review again." } });
    const { onMoved } = setup();
    chooseAndConfirm();
    expect(await screen.findByRole("alert")).toHaveTextContent("Account changed; review again.");
    expect(onMoved).not.toHaveBeenCalled();
  });
  it("prevents duplicate submissions while the move is pending", async () => {
    let resolve!: (value: unknown) => void;
    h.contact.mockReturnValue(new Promise(r => { resolve = r; }));
    setup(); chooseAndConfirm();
    expect(screen.getByTestId("button-confirm-reassign")).toBeDisabled();
    expect(screen.getByTestId("button-cancel-reassign")).toBeDisabled();
    fireEvent.click(screen.getByTestId("button-confirm-reassign"));
    expect(h.contact).toHaveBeenCalledOnce();
    resolve({ ...contact, accountId: "a2" });
    await waitFor(() => expect(screen.getByTestId("button-cancel-reassign")).not.toBeDisabled());
  });
});
