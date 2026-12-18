import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { refreshTable, type SnapshotTable } from "./crm-snapshot-refresh";

type Row = Record<string, unknown>;
let source: Row[];
let queries: string[];
let missingTable = false;
let duplicateManifest = false;
let incompleteChange = false;
let afterManifest: (() => void) | undefined;
let active = 0;
const table: SnapshotTable = { query: "SELECT * FROM crm.contact", idColumn: "contactid", orderBy: "contactid" };
const fingerprint = (row: Row) => createHash("sha256").update(JSON.stringify(row)).digest("hex");

vi.mock("./d365crm-db", () => ({
  getD365CrmPool: () => ({
    connect: async () => {
      let snapshot: Row[] = [];
      return {
        release: () => { active--; },
        query: async (sql: string, params?: unknown[]) => {
          queries.push(sql);
          if (sql.startsWith("BEGIN")) { active++; snapshot = structuredClone(source); }
          if (!sql.startsWith("SELECT")) return { rows: [] };
          if (missingTable) throw Object.assign(new Error("missing table"), { code: "42P01" });
          const manifest = sql.includes("AS fingerprint");
          if (sql.startsWith("SELECT COUNT(*)")) {
            return { rows: [{ total: String(snapshot.length), distinct_ids: String(new Set(snapshot.map(row => row.contactid)).size) }] };
          }
          if (sql.includes("ANY($1::text[])")) {
            const ids = params?.[0] as string[];
            const rows = snapshot.filter(row => ids.includes(String(row.contactid)));
            return { rows: incompleteChange ? [] : rows };
          }
          let rows = manifest ? snapshot.slice() :
            snapshot.slice(Number(params?.[1] ?? 0), Number(params?.[1] ?? 0) + Number(params?.[0] ?? 2000));
          if (manifest) {
            rows = rows.map(row => ({ contactid: row.contactid, fingerprint: fingerprint(row) }));
            if (duplicateManifest && rows.length > 1) rows[1] = rows[0];
            afterManifest?.();
            afterManifest = undefined;
          }
          return { rows };
        },
      };
    },
  }),
}));

beforeEach(() => {
  source = [
    { contactid: "c1", fullname: "One", modifiedon: "same", is_deleted: false },
    { contactid: "c2", fullname: "Two", modifiedon: "same", is_deleted: false },
  ];
  queries = [];
  missingTable = duplicateManifest = incompleteChange = false;
  active = 0;
});
afterEach(() => { delete process.env["D365_PAGE_SIZE"]; });

describe("shadow DB content reconciliation", () => {
  it("checks complete IDs but transfers no full rows on an unchanged refresh", async () => {
    const initial = await refreshTable(table);
    queries = [];
    expect(await refreshTable(table, initial)).toBe(initial);
    expect(queries.some(sql => sql.startsWith("SELECT *"))).toBe(false);
    expect(queries.some(sql => sql.includes("COUNT(DISTINCT contactid)"))).toBe(true);
    expect(active).toBe(0);
  });

  it("fetches only changed/new IDs, including edits with unchanged or backwards timestamps", async () => {
    const initial = await refreshTable(table);
    source[0] = { ...source[0], fullname: "Corrected", modifiedon: "earlier" };
    source.push({ contactid: "c3", fullname: "New", modifiedon: null });
    queries = [];
    const next = await refreshTable(table, initial);
    expect(next.rows.map(row => row.fullname)).toEqual(["Corrected", "Two", "New"]);
    expect(next.rows[1]).toBe(initial.rows[1]);
    expect(queries.filter(sql => sql.startsWith("SELECT *"))).toHaveLength(1);
    expect(queries.find(sql => sql.startsWith("SELECT *"))).toContain("ANY($1::text[])");
    expect(initial.rows[0].fullname).toBe("One");
  });

  it("handles a same-count ID replacement rather than using counts as a change marker", async () => {
    const initial = await refreshTable(table);
    source[1] = { contactid: "c3", fullname: "Replacement" };
    const next = await refreshTable(table, initial);
    expect(next.rows.map(row => row.contactid)).toEqual(["c1", "c3"]);
    expect(queries.every(sql => !/^(DELETE|UPDATE|INSERT|ALTER)/.test(sql))).toBe(true);
  });

  it("drops physically absent IDs from the cache but retains soft-deleted source records", async () => {
    const initial = await refreshTable(table);
    source = [{ ...source[0], is_deleted: true }];
    const next = await refreshTable(table, initial);
    expect(next.rows).toEqual(source);
    expect(initial.rows).toHaveLength(2);
  });

  it("uses one repeatable-read snapshot for manifest, rows and counts", async () => {
    afterManifest = () => { source[0].fullname = "Changed during scan"; };
    const initial = await refreshTable(table);
    expect(initial.rows[0].fullname).toBe("One");
    expect(queries[0]).toBe("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(queries.at(-1)).toBe("COMMIT");
    expect((await refreshTable(table, initial)).rows[0].fullname).toBe("Changed during scan");
  });

  it("rejects a duplicate manifest even when source and loaded totals match", async () => {
    duplicateManifest = true;
    await expect(refreshTable(table)).rejects.toThrow(/snapshot integrity failed/);
    expect(queries.at(-1)).toBe("ROLLBACK");
    expect(active).toBe(0);
  });

  it("rejects incomplete changed rows without mutating its recovery baseline", async () => {
    const initial = await refreshTable(table);
    source[0].fullname = "Updated";
    incompleteChange = true;
    await expect(refreshTable(table, initial)).rejects.toThrow(/missing changed IDs/);
    expect(initial.rows[0].fullname).toBe("One");
    incompleteChange = false;
    expect((await refreshTable(table, initial)).rows[0].fullname).toBe("Updated");
  });

  it("full recovery ignores the prior fingerprints and hydrates every source row", async () => {
    const initial = await refreshTable(table);
    initial.rows[0].fullname = "Bad local cache";
    queries = [];
    expect((await refreshTable(table, initial, true)).rows[0].fullname).toBe("One");
    expect(queries.some(sql => sql.startsWith(table.query) && sql.includes("LIMIT"))).toBe(true);
  });

  it("switches to full ordered pages for a large change set", async () => {
    process.env["D365_PAGE_SIZE"] = "2";
    const initial = await refreshTable(table);
    source = source.map(row => ({ ...row, fullname: "Updated" }));
    queries = [];
    expect((await refreshTable(table, initial)).rows).toEqual(source);
    expect(queries.some(sql => sql.includes("ANY($1::text[])"))).toBe(false);
    expect(queries.some(sql => sql.startsWith(table.query))).toBe(true);
  });

  it("allows absent optional modules initially, discovers them later, but rejects disappearance", async () => {
    missingTable = true;
    const optional = { ...table, optional: true };
    const initial = await refreshTable(optional);
    expect(initial.absent).toBe(true);
    missingTable = false;
    const next = await refreshTable(optional, initial);
    expect(next.rows).toHaveLength(2);
    missingTable = true;
    await expect(refreshTable(optional, next)).rejects.toThrow("missing table");
    await expect(refreshTable(optional, next, true)).rejects.toThrow("missing table");
  });

  it("rejects missing required modules and invalid page sizes", async () => {
    missingTable = true;
    await expect(refreshTable(table)).rejects.toThrow("missing table");
    missingTable = false;
    process.env["D365_PAGE_SIZE"] = "0";
    await expect(refreshTable(table)).rejects.toThrow("positive integer");
    expect(active).toBe(0);
  });
});
