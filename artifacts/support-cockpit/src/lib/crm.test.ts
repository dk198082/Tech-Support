/**
 * crm.ts unit tests — CRM reference resolution and resilience
 *
 * Key scenarios:
 *  - A case with all valid CRM references resolves correctly
 *  - A case referencing an unknown account/contact/asset shows fallback labels
 *    instead of crashing the app (regression guard: previously threw, which
 *    rendered the entire cockpit as "CRM data error" for every user)
 *  - resolveCases processes a mixed batch (some valid, some stale) without error
 */

import { describe, it, expect } from "vitest";
import { resolveCases, resolveCase, buildCrmIndex, searchContacts } from "./crm";
import type { CrmData } from "./crm";
import type { CaseRecord } from "./types";

// ── Fixtures ──────────────────────────────────────────────────────────────

const crm: CrmData = {
  accounts: [
    { id: "ACC-1", name: "Acme Corp", address: "", phone: "", contacts: [], assets: [], serviceLocations: [] },
  ],
  contacts: [
    { id: "CON-1", name: "Jane Smith", accountId: "ACC-1", email: "jane@acme.com", phone: "555-0100" },
  ],
  assets: [
    { id: "AST-1", name: "Pump X100", accountId: "ACC-1", serialNumber: "SN-999", modelNumber: "", location: "", status: "active", serviceLocations: [] },
  ],
  serviceLocations: [],
};

const baseRecord: CaseRecord = {
  id:                 "CASE-100",
  title:              "Pump failure",
  accountId:          "ACC-1",
  contactId:          "CON-1",
  assetId:            "AST-1",
  priority:           "HIGH",
  status:             "In Progress",
  slaSecondsRemaining: 3600,
  description:        "Pump makes a grinding noise",
  category:           "Hardware",
  owner:              "agent@example.com",
  assignedTo:         "J. Smith",
  nextActionBy:       null,
  createdAt:          "Jan 01, 2026 09:00 AM",
  modifiedAt:         "Jan 01, 2026 10:00 AM",
  aiSummary:          null,
  resolvedAt:         null,
  resolvedInMinutes:  null,
  // Display fields (resolved at runtime)
  customer:           "",
  contact:            "",
  phone:              "",
  asset:              "",
  serialNumber:       "",
  log:                [],
};

// ── Tests ─────────────────────────────────────────────────────────────────

describe("resolveCase — valid CRM references", () => {
  it("populates customer, contact, phone, asset, and serialNumber", () => {
    const resolved = resolveCase(baseRecord, crm);
    expect(resolved.customer).toBe("Acme Corp");
    expect(resolved.contact).toBe("Jane Smith");
    expect(resolved.phone).toBe("555-0100");
    expect(resolved.asset).toBe("Pump X100");
    expect(resolved.serialNumber).toBe("SN-999");
  });

  it("sets asset/serialNumber to N/A when assetId is null", () => {
    const resolved = resolveCase({ ...baseRecord, assetId: null }, crm);
    expect(resolved.asset).toBe("N/A");
    expect(resolved.serialNumber).toBe("N/A");
  });
});

describe("searchContacts — email lookup", () => {
  it.each(["jane@acme.com", "JANE@ACME", "@acme.com"])(
    "finds a contact by case-insensitive email query %s",
    query => {
      expect(searchContacts(crm, query)).toEqual([
        expect.objectContaining({ id: "CON-1" }),
      ]);
    },
  );

  it("keeps email matches scoped to the selected account", () => {
    expect(searchContacts(crm, "jane@acme.com", "ACC-OTHER")).toEqual([]);
  });
});

describe("resolveCase — stale/missing CRM references (resilience)", () => {
  it("does NOT throw when account is missing — uses a fallback label", () => {
    expect(() => resolveCase({ ...baseRecord, accountId: "ACC-DELETED" }, crm)).not.toThrow();
    const resolved = resolveCase({ ...baseRecord, accountId: "ACC-DELETED" }, crm);
    expect(resolved.customer).toContain("Unknown");
    expect(resolved.customer).toContain("ACC-DELETED");
  });

  it("does NOT throw when contact is missing — uses a fallback label", () => {
    expect(() => resolveCase({ ...baseRecord, contactId: "CON-GONE" }, crm)).not.toThrow();
    const resolved = resolveCase({ ...baseRecord, contactId: "CON-GONE" }, crm);
    expect(resolved.contact).toContain("Unknown");
    expect(resolved.contact).toContain("CON-GONE");
    expect(resolved.phone).toBe("");
  });

  it("does NOT throw when asset is missing — uses a fallback label", () => {
    expect(() => resolveCase({ ...baseRecord, assetId: "AST-OLD" }, crm)).not.toThrow();
    const resolved = resolveCase({ ...baseRecord, assetId: "AST-OLD" }, crm);
    expect(resolved.asset).toContain("Unknown");
    expect(resolved.asset).toContain("AST-OLD");
  });
});

describe("resolveCases — mixed valid and stale records", () => {
  it("resolves all cases without throwing even when some have unknown references", () => {
    const records: CaseRecord[] = [
      baseRecord,                                               // fully valid
      { ...baseRecord, id: "CASE-101", accountId: "ACC-X" },  // unknown account
      { ...baseRecord, id: "CASE-102", contactId: "CON-X" },  // unknown contact
      { ...baseRecord, id: "CASE-103", assetId:   "AST-X" },  // unknown asset
    ];

    let result: ReturnType<typeof resolveCases>;
    expect(() => { result = resolveCases(records, crm); }).not.toThrow();
    expect(result!.length).toBe(4);

    // Valid case should have correct display data
    expect(result![0].customer).toBe("Acme Corp");

    // Stale cases should have placeholder display labels
    expect(result![1].customer).toContain("Unknown");
    expect(result![2].contact).toContain("Unknown");
    expect(result![3].asset).toContain("Unknown");
  });

  it("builds the index once for efficiency (shared index path)", () => {
    const idx = buildCrmIndex(crm);
    const records = [baseRecord, { ...baseRecord, id: "CASE-200" }];
    const result = resolveCases(records, crm, idx);
    expect(result.length).toBe(2);
    result.forEach(r => expect(r.customer).toBe("Acme Corp"));
  });
});
