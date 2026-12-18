/**
 * D365 DB — fetchAllRows pagination regression tests
 *
 * Offset pages must use a unique, stable ordering within one DB snapshot;
 * unordered contact pages previously repeated IDs and omitted other contacts.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { fetchAllRows } from "./crm-d365db";

// ---------------------------------------------------------------------------
// Module-level mock: getD365CrmPool returns whatever `currentPool` points to.
// Each test replaces `currentPool` before calling fetchAllRows.
// ---------------------------------------------------------------------------

let currentPool: ReturnType<typeof makePoolMock> | null = null;

vi.mock("./d365crm-db", () => ({
  getD365CrmPool: () => currentPool,
}));

// ---------------------------------------------------------------------------
// Pool mock factory
// ---------------------------------------------------------------------------

/**
 * Build a minimal pg-style pool mock whose connect() returns a client that
 * answers each query() call with successive pages of rows.
 *
 * Each entry in `pages` is the array of rows returned for that page (in
 * call order). If there are more calls than pages, subsequent pages are empty.
 */
function makePoolMock(pages: Array<Array<Record<string, unknown>>>, counts?: { total: number; distinct: number }) {
  let call = 0;
  const mockClient = {
    query: vi.fn((_sql: string, _params: unknown[]) => {
      if (_sql.startsWith("SELECT COUNT(*)")) {
        const all = pages.flat();
        return Promise.resolve({ rows: [{
          total: String(counts?.total ?? all.length),
          distinct_ids: String(counts?.distinct ?? new Set(all.map(row => Object.values(row)[0])).size),
        }] });
      }
      if (!_sql.startsWith("SELECT")) return Promise.resolve({ rows: [] });
      const page = pages[call] ?? [];
      call++;
      return Promise.resolve({ rows: page });
    }),
    release: vi.fn(),
  };
  return {
    connect: vi.fn().mockResolvedValue(mockClient),
    _mockClient: mockClient,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("fetchAllRows — multi-page collection with duplicate account names", () => {
  beforeEach(() => {
    // Use a page size of 2 so we can exercise pagination without 2000 rows.
    process.env["D365_PAGE_SIZE"] = "2";
  });

  afterEach(() => {
    delete process.env["D365_PAGE_SIZE"];
    currentPool = null;
    vi.restoreAllMocks();
  });

  it("collects all rows across two pages when first page is full", async () => {
    // Page 1: exactly 2 rows (= pageSize) → another page is expected
    // Page 2: 1 row → signals end of data
    const page1 = [
      { accountid: "a1", name: "Acme Corp" },
      { accountid: "a2", name: "Acme Corp" }, // duplicate name, different id
    ];
    const page2 = [{ accountid: "a3", name: "Zeta Inc" }];

    currentPool = makePoolMock([page1, page2]);

    const rows = await fetchAllRows("SELECT * FROM crm.account", "name, accountid", "accountid");
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r["accountid"])).toEqual(["a1", "a2", "a3"]);
  });

  it("does not fetch a third page when the second page is partial", async () => {
    const page1 = [
      { accountid: "a1", name: "Alpha" },
      { accountid: "a2", name: "Alpha" },
    ];
    const page2 = [{ accountid: "a3", name: "Beta" }]; // only 1 row < pageSize

    currentPool = makePoolMock([page1, page2]);

    const rows = await fetchAllRows("SELECT * FROM crm.account", "name, accountid", "accountid");
    // Two SELECT calls: page at OFFSET 0, page at OFFSET 2 — no third page
    expect(currentPool._mockClient.query.mock.calls.filter(([sql]) => sql.startsWith("SELECT *"))).toHaveLength(2);
    expect(rows).toHaveLength(3);
  });

  it("returns an empty array when the first page has no rows", async () => {
    currentPool = makePoolMock([[]]);

    const rows = await fetchAllRows("SELECT * FROM crm.account", "name, accountid", "accountid");
    expect(rows).toHaveLength(0);
    expect(currentPool._mockClient.query.mock.calls.filter(([sql]) => sql.startsWith("SELECT *"))).toHaveLength(1);
  });

  it("passes correct LIMIT and OFFSET parameters to each page query", async () => {
    const page1 = [
      { accountid: "a1", name: "Acme Corp" },
      { accountid: "a2", name: "Acme Corp" },
    ];
    const page2 = [{ accountid: "a3", name: "Zeta Inc" }];

    currentPool = makePoolMock([page1, page2]);

    await fetchAllRows("SELECT * FROM crm.account", "name, accountid", "accountid");

    const calls = currentPool._mockClient.query.mock.calls.filter(([sql]) => sql.startsWith("SELECT"));
    // First page: LIMIT 2 OFFSET 0
    expect(calls[0][1]).toEqual([2, 0]);
    expect(calls[0][0]).toContain("ORDER BY name, accountid");
    // Second page: LIMIT 2 OFFSET 2
    expect(calls[1][1]).toEqual([2, 2]);
    expect(currentPool._mockClient.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      calls[0][0],
      calls[1][0],
      "SELECT COUNT(*) AS total, COUNT(DISTINCT accountid) AS distinct_ids FROM (SELECT * FROM crm.account) AS source",
      "COMMIT",
    ]);
  });

  it("orders contacts by their unique ID, not by repeated display names", async () => {
    currentPool = makePoolMock([
      [{ contactid: "c1", fullname: "Bill Test II" }, { contactid: "c2", fullname: "Bill Test II" }],
      [{ contactid: "c3", fullname: "Other contact" }],
    ]);

    const rows = await fetchAllRows("SELECT * FROM crm.contact", "contactid", "contactid");

    expect(rows.map(row => row["contactid"])).toEqual(["c1", "c2", "c3"]);
    expect(currentPool._mockClient.query.mock.calls[1][0]).toBe(
      "SELECT * FROM crm.contact ORDER BY contactid LIMIT $1 OFFSET $2",
    );
  });

  const entities = [
    ["accounts", "crm.account", "accountid"],
    ["contacts", "crm.contact", "contactid"],
    ["assets", "crm.customerasset", "msdyn_customerassetid"],
    ["service locations", "crm.cf_servicelocation", "cf_servicelocationid"],
    ["TechDesk contacts", "crm.techdesk_contact", "id"],
    ["TechDesk assets", "crm.techdesk_asset", "id"],
  ] as const;

  it.each(entities)("verifies total and distinct IDs for %s in the same transaction", async (_label, table, id) => {
    currentPool = makePoolMock([[{ [id]: "1" }, { [id]: "2" }], [{ [id]: "3" }]]);
    const rows = await fetchAllRows(`SELECT * FROM ${table}`, id, id);
    expect(rows).toHaveLength(3);
    expect(currentPool._mockClient.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      `SELECT * FROM ${table} ORDER BY ${id} LIMIT $1 OFFSET $2`,
      `SELECT * FROM ${table} ORDER BY ${id} LIMIT $1 OFFSET $2`,
      `SELECT COUNT(*) AS total, COUNT(DISTINCT ${id}) AS distinct_ids FROM (SELECT * FROM ${table}) AS source`,
      "COMMIT",
    ]);
  });

  it.each(entities)("rejects repeated %s IDs even when the row total matches the source", async (_label, table, id) => {
    currentPool = makePoolMock([[{ [id]: "1" }, { [id]: "2" }], [{ [id]: "2" }]], { total: 3, distinct: 3 });
    await expect(fetchAllRows(`SELECT * FROM ${table}`, id, id)).rejects.toThrow(
      /source total=3, source distinct IDs=3, loaded total=3, loaded distinct IDs=2/,
    );
    expect(currentPool._mockClient.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(currentPool._mockClient.release).toHaveBeenCalledOnce();
  });

  it("rejects missing pages even when every loaded ID is unique", async () => {
    currentPool = makePoolMock([[{ contactid: "1" }]], { total: 2, distinct: 2 });
    await expect(fetchAllRows("SELECT * FROM crm.contact", "contactid", "contactid")).rejects.toThrow(
      /source total=2, source distinct IDs=2, loaded total=1, loaded distinct IDs=1/,
    );
  });

  it("rejects duplicate or empty IDs already present in the source", async () => {
    currentPool = makePoolMock([[{ contactid: "1" }, { contactid: "1" }]], { total: 2, distinct: 1 });
    await expect(fetchAllRows("SELECT * FROM crm.contact", "contactid", "contactid")).rejects.toThrow(/source distinct IDs=1/);

    currentPool = makePoolMock([[{ contactid: "" }]], { total: 1, distinct: 0 });
    await expect(fetchAllRows("SELECT * FROM crm.contact", "contactid", "contactid")).rejects.toThrow(/missing IDs=1/);
  });
});
