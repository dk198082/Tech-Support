import { describe, it, expect } from "vitest";
import { findTargetAccountId } from "./crm";
import type { CrmData } from "./crm";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const crm: CrmData = {
  accounts: [
    { id: "A1", name: "Acme Corp" },
    { id: "A2", name: "Globex" },
  ],
  contacts: [
    { id: "C1", accountId: "A1", name: "Alice Smith", phone: "+1 (555) 100-0001" },
    { id: "C2", accountId: "A2", name: "Bob Jones", phone: "+1 (555) 200-0002" },
  ],
  assets: [
    { id: "AS1", accountId: "A1", name: "Laser Cutter", serialNumber: "SN-001" },
    { id: "AS2", accountId: "A2", name: "Drill Press", serialNumber: "SN-002" },
  ],
};

// ---------------------------------------------------------------------------
// findTargetAccountId — happy paths (jump link lands on the right row)
// ---------------------------------------------------------------------------

describe("findTargetAccountId — jump link resolves to the correct account", () => {
  it("returns the account id when selection targets an account that exists", () => {
    expect(findTargetAccountId(crm, { kind: "account", id: "A1" })).toBe("A1");
  });

  it("returns the parent account id when selection targets a contact", () => {
    expect(findTargetAccountId(crm, { kind: "contact", id: "C1" })).toBe("A1");
  });

  it("returns the correct parent when the contact belongs to the second account", () => {
    expect(findTargetAccountId(crm, { kind: "contact", id: "C2" })).toBe("A2");
  });

  it("returns the parent account id when selection targets an asset", () => {
    expect(findTargetAccountId(crm, { kind: "asset", id: "AS1" })).toBe("A1");
  });

  it("returns the correct parent when the asset belongs to the second account", () => {
    expect(findTargetAccountId(crm, { kind: "asset", id: "AS2" })).toBe("A2");
  });
});

// ---------------------------------------------------------------------------
// findTargetAccountId — graceful fallback when IDs no longer exist
// (e.g. CRM reimport assigned new IDs to the same records)
// ---------------------------------------------------------------------------

describe("findTargetAccountId — graceful no-selection fallback after reimport", () => {
  it("returns null when the referenced account id no longer exists in the dataset", () => {
    expect(findTargetAccountId(crm, { kind: "account", id: "OLD-ACCOUNT" })).toBeNull();
  });

  it("returns null when the referenced contact id no longer exists in the dataset", () => {
    expect(findTargetAccountId(crm, { kind: "contact", id: "OLD-CONTACT" })).toBeNull();
  });

  it("returns null when the referenced asset id no longer exists in the dataset", () => {
    expect(findTargetAccountId(crm, { kind: "asset", id: "OLD-ASSET" })).toBeNull();
  });

  it("returns null when selection is null (no jump link was clicked)", () => {
    expect(findTargetAccountId(crm, null)).toBeNull();
  });
});
