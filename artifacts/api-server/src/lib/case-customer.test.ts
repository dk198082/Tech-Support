import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyAssetCustomer } from "./case-customer.js";

const h = vi.hoisted(() => ({ provider: vi.fn() }));
vi.mock("./crm-store.js", () => ({ getCrmProvider: h.provider }));
const input = {
  title: "Repair", accountId: "customer-a", contactId: "contact-a", assetId: "asset-b",
  priority: "MEDIUM", category: "Other", description: "Issue",
  phone: "old-phone", email: "old@example.test",
};

describe("asset customer precedence", () => {
  beforeEach(() => {
    h.provider.mockReturnValue({
      listAccounts: () => [{ id: "customer-a" }, { id: "customer-b" }],
      listAssets: () => [{ id: "asset-b", accountId: "customer-b" }],
      listContacts: () => [{ id: "contact-a", accountId: "customer-a" }, { id: "contact-b", accountId: "customer-b" }],
    });
  });

  it("uses the asset's effective account and clears a conflicting contact and its details", () => {
    expect(applyAssetCustomer(input)).toMatchObject({
      accountId: "customer-b", assetId: "asset-b", contactId: null, phone: undefined, email: undefined,
    });
  });

  it("retains a contact who belongs to the asset's account", () => {
    expect(applyAssetCustomer({ ...input, contactId: "contact-b" })).toMatchObject({
      accountId: "customer-b", contactId: "contact-b",
    });
  });

  it("leaves a case without a selected asset unchanged", () => {
    const withoutAsset = { ...input, assetId: null };
    expect(applyAssetCustomer(withoutAsset)).toBe(withoutAsset);
  });

  it("requires an authoritative asset instead of trusting submitted account information", () => {
    h.provider.mockReturnValue(null);
    expect(() => applyAssetCustomer(input)).toThrow("CRM is not ready");
  });

  it("does not create a new contact under a conflicting account", () => {
    expect(() => applyAssetCustomer({ ...input, newContact: { accountId: "customer-a", name: "A Person" } }))
      .toThrow("new contact must belong");
  });
});
