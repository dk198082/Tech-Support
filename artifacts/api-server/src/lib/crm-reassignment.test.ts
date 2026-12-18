import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyAccountOverrides, persistReassignment } from "./crm-reassignment.js";
const h = vi.hoisted(() => ({
  query: vi.fn(), release: vi.fn(), current: null as string | null, destination: true,
  record: { contactid: "r1", parentcustomerid: "a1" } as Record<string, unknown>,
}));
vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: () => ({ connect: async () => ({ query: h.query, release: h.release }) }),
}));
beforeEach(() => {
  h.current = null; h.destination = true; h.record = { contactid: "r1", parentcustomerid: "a1" };
  h.release.mockClear();
  h.query.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes("FROM crm.account")) return { rows: h.destination ? [{}] : [] };
    if (sql.includes("AS record")) return { rows: [{ record: h.record }] };
    if (sql.includes("SELECT account_id")) return { rows: h.current ? [{ account_id: h.current }] : [] };
    return { rows: [] };
  });
});
describe("TechDesk account reassignment", () => {
  it.each(["contact", "asset"] as const)("writes only an app-owned assignment and audit event for a %s", async kind => {
    if (kind === "asset") h.record = { msdyn_customerassetid: "r1", accountid: "a1" };
    await persistReassignment(kind, "r1", "a2", "a1", "agent@example.com");
    const queries = h.query.mock.calls.map(([sql]) => sql as string);
    expect(queries[0]).toBe("BEGIN");
    expect(queries[1]).toContain("pg_advisory_xact_lock");
    expect(queries.at(-1)).toBe("COMMIT");
    expect(queries.filter(sql => /^(UPDATE|INSERT|DELETE)/.test(sql.trim()))).toHaveLength(2);
    expect(queries.filter(sql => /^(UPDATE|INSERT|DELETE)/.test(sql.trim())).every(sql => sql.includes("crm.techdesk_crm_assignment"))).toBe(true);
    expect(h.query).toHaveBeenCalledWith(expect.stringContaining("assignment_history"), [kind, "r1", "a1", "a2", "agent@example.com"]);
    expect(h.release).toHaveBeenCalledOnce();
  });
  it("rejects concurrent changes without overwriting them", async () => {
    h.current = "a3";
    await expect(persistReassignment("contact", "r1", "a2", "a1", "agent")).rejects.toMatchObject({ status: 409, currentAccountId: "a3" });
    expect(h.query).toHaveBeenLastCalledWith("ROLLBACK");
    expect(h.query.mock.calls.some(([sql]) => sql.includes("INSERT"))).toBe(false);
  });
  it("safely treats a repeat after an ambiguous successful response as already moved", async () => {
    h.current = "a2";
    await persistReassignment("contact", "r1", "a2", "a1", "agent");
    expect(h.query.mock.calls.some(([sql]) => sql.includes("INSERT"))).toBe(false);
    expect(h.query).toHaveBeenLastCalledWith("COMMIT");
  });
  it("rejects deleted targets and same-account requests", async () => {
    h.destination = false;
    await expect(persistReassignment("contact", "r1", "gone", "a1", "agent")).rejects.toMatchObject({ status: 404 });
    await expect(persistReassignment("contact", "r1", "a1", "a1", "agent")).rejects.toMatchObject({ status: 400 });
  });
  it("rolls back if the audit write fails", async () => {
    h.query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM crm.account")) return { rows: [{}] };
      if (sql.includes("AS record")) return { rows: [{ record: h.record }] };
      if (sql.includes("assignment_history")) throw new Error("DB unavailable");
      return { rows: [] };
    });
    await expect(persistReassignment("contact", "r1", "a2", "a1", "agent")).rejects.toThrow("DB unavailable");
    expect(h.query).toHaveBeenLastCalledWith("ROLLBACK");
  });
  it("reapplies persisted overrides on fresh source data without changing IDs or source objects", () => {
    const record = { id: "r1", accountId: "a1", name: "Alex" };
    const result = applyAccountOverrides([record], "contact", [{ kind: "contact", record_id: "r1", account_id: "a2" }], new Set(["a2"]));
    expect(result).toEqual([{ ...record, accountId: "a2" }]);
    expect(record.accountId).toBe("a1");
  });
  it("does not carry an old-account service location to another account", () => {
    const asset = { id: "r1", accountId: "a1", serviceLocationId: "loc1" };
    expect(applyAccountOverrides([asset], "asset", [{ kind: "asset", record_id: "r1", account_id: "a2" }], new Set(["a2"]))[0].serviceLocationId).toBeUndefined();
    expect(applyAccountOverrides([asset], "asset", [{ kind: "asset", record_id: "r1", account_id: "a1" }], new Set(["a1"]))[0].serviceLocationId).toBe("loc1");
  });
});
