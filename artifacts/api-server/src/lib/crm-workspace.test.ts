import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  query: vi.fn(),
  data: {} as Record<string, Record<string, unknown>[]>,
  overrides: [] as { kind: string; record_id: string; account_id: string }[],
}));
vi.mock("./d365crm-db", () => ({ getD365CrmPool: () => ({ query: f.query }) }));
import { readWorkspaceCrm, searchWorkspaceCrm } from "./crm-workspace";

beforeEach(() => {
  f.overrides = [];
  f.data = {
    account: [{ accountid: "a1", name: "Customer" }],
    contact: [{ contactid: "contact:opaque", parentcustomerid: "a1", fullname: "Contact", telephone1: "123", emailaddress1: "contact@example.test" }],
    customerasset: [{ msdyn_customerassetid: "asset:opaque", accountid: "a1", name: "Machine", cf_serialnumber: "SN-42" }],
  };
  f.query.mockReset().mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes("information_schema.columns")) return { rows: [
      ...["name", "accountid"].map(column_name => ({ table_name: "account", column_name })),
      ...["fullname", "parentcustomerid", "contactid"].map(column_name => ({ table_name: "contact", column_name })),
      ...["name", "accountid", "cf_serialnumber", "msdyn_customerassetid"].map(column_name => ({ table_name: "customerasset", column_name })),
      ...["name", "id", "email", "phone"].map(column_name => ({ table_name: "techdesk_contact", column_name })),
      ...["name", "id", "serial_number"].map(column_name => ({ table_name: "techdesk_asset", column_name })),
    ] };
    if (sql.startsWith("SELECT kind, record_id")) return { rows: f.overrides };
    if (sql.startsWith("SELECT * FROM (SELECT")) {
      const kind = sql.includes("FROM crm.customerasset") ? "asset" : "contact";
      const nativeKey = kind === "asset" ? "msdyn_customerassetid" : "contactid";
      const source = [
        ...(f.data[kind === "asset" ? "customerasset" : "contact"] ?? []).map(r => ({ id: r[nativeKey], source: 0 })),
        ...(f.data[`techdesk_${kind}`] ?? []).map(r => ({ id: r.id, source: 1 })),
      ];
      return { rows: source.slice(Number(params[3]), Number(params[3]) + 101) };
    }
    const table = /FROM crm\.(\w+) r/.exec(sql)?.[1];
    if (!table) throw new Error(`Unexpected query: ${sql}`);
    const data = f.data[table] ?? [];
    if (sql.includes("= ANY($1::text[])")) {
      const idKey = table === "account" ? "accountid" : table === "contact" ? "contactid" : table === "customerasset" ? "msdyn_customerassetid" : "id";
      return { rows: data.filter(r => (params[0] as string[]).includes(String(r[idKey]))) };
    }
    return { rows: data };
  });
});

describe("bounded shadow CRM reads", () => {
  it("reads only server-supplied case references without acquiring bulk snapshot clients", async () => {
    const result = await readWorkspaceCrm([{ accountId: "a1", contactId: "contact:opaque", assetId: "asset:opaque" }]);
    expect(result.contacts[0]).toMatchObject({ id: "contact:opaque", name: "Contact", email: "contact@example.test" });
    expect(result.assets[0]).toMatchObject({ id: "asset:opaque", serialNumber: "SN-42" });
    const calls = f.query.mock.calls as [string, unknown[]][];
    for (const [sql] of calls.filter(([sql]) => sql.includes(" r WHERE"))) {
      expect(sql).toContain("ANY($1::text[])");
      expect(sql).not.toContain("::uuid");
      expect(sql).not.toContain("contact:opaque");
    }
    expect(calls.find(([sql]) => sql.includes("FROM crm.contact r"))?.[1]).toEqual([["contact:opaque"]]);
  });

  it("hydrates reassigned and TechDesk-owned records without changing historical case account", async () => {
    f.data.account = [{ accountid: "a1", name: "Original" }, { accountid: "a2", name: "Reassigned" }];
    f.data.techdesk_contact = [{ id: "local-contact", account_id: "a1", name: "Local contact" }];
    f.overrides = [{ kind: "contact", record_id: "local-contact", account_id: "a2" }];
    const result = await readWorkspaceCrm([{ accountId: "a1", contactId: "local-contact" }]);
    expect(result.contacts.find(r => r.id === "local-contact")?.accountId).toBe("a2");
    const accountRead = f.query.mock.calls.find(([sql]) => String(sql).includes("FROM crm.account r"));
    expect(accountRead?.[1][0]).toContain("a1");
    expect(accountRead?.[1][0]).toContain("a2");
  });

  it("bounds searches, escapes wildcard characters, and binds account scope", async () => {
    f.data.customerasset = Array.from({ length: 101 }, (_, i) => ({ msdyn_customerassetid: `m${i}`, accountid: "a1", name: "Machine" }));
    const result = await searchWorkspaceCrm("asset", "SN%_'", "a1");
    expect(result.assets).toHaveLength(100);
    expect(result.truncated).toBe(true);
    const search = f.query.mock.calls.find(([sql]) => String(sql).includes("FROM crm.customerasset r"));
    expect(search?.[0]).toContain("LIMIT 101");
    expect(search?.[0]).toContain("a.kind = 'asset'");
    expect(search?.[0]).toContain("= $2");
    expect(search?.[1]).toEqual(["%SN\\%\\_'%", "a1", null, 0]);
    expect(result.nextOffset).toBe(100);
    const next = await searchWorkspaceCrm("asset", "", undefined, result.nextOffset!);
    expect(next.assets).toHaveLength(1);
    expect(next.nextOffset).toBeNull();
  });
  it("makes TechDesk records reachable beyond the native pages", async () => {
    f.data.customerasset = Array.from({ length: 100 }, (_, i) => ({ msdyn_customerassetid: `native-${i}`, accountid: "a1", name: "Machine" }));
    f.data.techdesk_asset = [{ id: "local-machine", account_id: "a1", name: "Local machine", serial_number: "ST-AFR-12345GB" }];
    const first = await searchWorkspaceCrm("asset", "");
    const next = await searchWorkspaceCrm("asset", "", undefined, first.nextOffset!);
    expect(first.assets).toHaveLength(100);
    expect(next.assets).toEqual([expect.objectContaining({ id: "local-machine", serialNumber: "ST-AFR-12345GB" })]);
    expect(next.nextOffset).toBeNull();
  });

  it("does not hide database failures as empty search results", async () => {
    f.query.mockRejectedValue(new Error("Database unreachable"));
    await expect(searchWorkspaceCrm("account", "Customer")).rejects.toThrow("Database unreachable");
  });
});
