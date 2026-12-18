import { afterEach, describe, expect, it, vi } from "vitest";
import { D365DbCrmProvider } from "./crm-d365db";
import { createHash } from "node:crypto";

type Row = Record<string, unknown>;
const tables = {
  "crm.account": [{ accountid: "a1", name: "Acme" }],
  "crm.contact": [{ contactid: "c1", parentcustomerid: "a1", fullname: "Customer" }],
  "crm.techdesk_contact": [{ id: "tc1", account_id: "a1", name: "Local customer" }],
  "crm.customerasset": [{ msdyn_customerassetid: "s1", accountid: "a1", name: "Machine" }],
  "crm.techdesk_asset": [{ id: "ts1", account_id: "a1", name: "Local machine" }],
  "crm.cf_servicelocation": [{ cf_servicelocationid: "l1", cf_account: "a1" }],
} satisfies Record<string, Row[]>;

let source: Record<string, Row[]> = {};
let countOverrides: Record<string, { total: number; distinct: number }> = {};
let accountOverrides: { kind: "contact" | "asset"; record_id: string; account_id: string }[] = [];
let queries: string[] = [];
let fault: Error | null = null;
let pause: (() => Promise<void>) | null = null;

vi.mock("./d365crm-db", () => ({
  getD365CrmPool: () => ({
    query: async () => ({ rows: accountOverrides }),
    connect: async () => ({
      release: () => {},
      query: async (sql: string, params?: unknown[]) => {
        queries.push(sql);
        if (sql.includes("AS fingerprint") && pause) {
          const wait = pause;
          pause = null;
          await wait();
        }
        if (sql.startsWith("SELECT") && fault) throw fault;
        const table = Object.keys(tables).find(name => sql.includes(name));
        if (!table) return { rows: [] };
        if (sql.startsWith("INSERT INTO crm.techdesk_contact")) {
          const row = { id: "tc-new", account_id: params?.[0], name: params?.[1], phone: params?.[2], email: params?.[3] };
          source[table].push(row);
          return { rows: [row] };
        }
        const rows = source[table] ?? [];
        if (sql.startsWith("SELECT COUNT(*)")) {
          const id = /COUNT\(DISTINCT (\w+)\)/.exec(sql)?.[1] ?? "";
          return { rows: [{
            total: String(countOverrides[table]?.total ?? rows.length),
            distinct_ids: String(countOverrides[table]?.distinct ??
              new Set(rows.map(row => row[id]).filter(value => value != null)).size),
          }] };
        }
        if (sql.includes("AS fingerprint")) {
          return { rows: rows.slice(Number(params?.[1] ?? 0), Number(params?.[1] ?? 0) + Number(params?.[0] ?? rows.length)).map(row => ({
            ...row, fingerprint: createHash("sha256").update(JSON.stringify(row)).digest("hex"),
          })) };
        }
        if (sql.includes("ANY($1::text[])")) {
          const id = /WHERE (\w+)::text/.exec(sql)?.[1] ?? "";
          return { rows: rows.filter(row => (params?.[0] as string[]).includes(String(row[id]))) };
        }
        return { rows: rows.slice(Number(params?.[1] ?? 0), Number(params?.[1] ?? 0) + Number(params?.[0] ?? rows.length)) };
      },
    }),
  }),
}));

describe("D365 snapshot integrity before publication", () => {
  afterEach(() => {
    delete process.env["D365_PAGE_SIZE"];
    source = {};
    countOverrides = {};
    accountOverrides = [];
    queries = [];
    fault = null;
    pause = null;
    vi.useRealTimers();
  });

  it("serves complete Dynamics and TechDesk collections", async () => {
    source = structuredClone(tables);
    const provider = await D365DbCrmProvider.create();
    expect(provider.listAccounts()).toHaveLength(1);
    expect(provider.listContacts().map(row => row.id)).toEqual(["c1", "tc1"]);
    expect(provider.listAssets().map(row => row.id)).toEqual(["s1", "ts1"]);
    expect(provider.listServiceLocations().map(row => row.id)).toEqual(["l1"]);
  });

  it("does not publish a refresh with missing source records", async () => {
    source = structuredClone(tables);
    const provider = await D365DbCrmProvider.create();
    countOverrides["crm.contact"] = { total: 2, distinct: 2 };
    await expect(provider.forceRefresh()).rejects.toThrow(/snapshot integrity failed.*crm.contact/);
    expect(provider.listContacts().map(row => row.id)).toEqual(["c1", "tc1"]);
    expect(provider.liveInfo().error).toMatch(/source total=2/);
  });

  it("retains native and TechDesk-only moves through a full CRM refresh", async () => {
    source = structuredClone(tables);
    source["crm.account"].push({ accountid: "a2", name: "New Account" });
    accountOverrides = [
      { kind: "contact", record_id: "c1", account_id: "a2" },
      { kind: "asset", record_id: "ts1", account_id: "a2" },
    ];
    const provider = await D365DbCrmProvider.create();
    expect(provider.listContacts().find(r => r.id === "c1")?.accountId).toBe("a2");
    expect(provider.listAssets().find(r => r.id === "ts1")?.accountId).toBe("a2");
    await provider.forceRefresh();
    expect(provider.listContacts().find(r => r.id === "c1")?.accountId).toBe("a2");
    expect(source["crm.contact"][0].parentcustomerid).toBe("a1");
    expect(source["crm.techdesk_asset"][0].account_id).toBe("a1");
  });

  it.each([
    ["crm.techdesk_contact", "tc1"],
    ["crm.techdesk_asset", "ts1"],
  ])("rejects duplicate TechDesk IDs in %s rather than treating the table as absent", async (table, id) => {
    source = structuredClone(tables);
    source[table] = [...source[table], { ...source[table][0], id }];
    await expect(D365DbCrmProvider.create()).rejects.toThrow(/snapshot integrity failed/);
  });

  it.each([
    ["crm.techdesk_contact", "c1", "contacts"],
    ["crm.techdesk_asset", "s1", "assets"],
  ])("rejects a %s ID collision with Dynamics", async (table, id, label) => {
    source = structuredClone(tables);
    source[table] = [{ ...source[table][0], id }];
    await expect(D365DbCrmProvider.create()).rejects.toThrow(
      `snapshot integrity failed for ${label}: loaded total=2, loaded distinct IDs=1`,
    );
  });

  it("checks stale data without reloading unchanged full rows or rebuilding served collections", async () => {
    vi.useFakeTimers();
    source = structuredClone(tables);
    const provider = await D365DbCrmProvider.create();
    const contacts = provider.listContacts();
    const fetchedAt = provider.liveInfo().fetchedAt;
    queries = [];
    vi.advanceTimersByTime(5 * 60_000 + 1);
    provider.listContacts();
    provider.listAccounts(); // Coalesces with the existing background check.
    await vi.waitFor(() => expect(provider.liveInfo().fetchedAt).not.toBe(fetchedAt));
    expect(provider.listContacts()).toBe(contacts);
    expect(queries.filter(sql => sql.startsWith("SELECT *"))).toHaveLength(0);
    expect(provider.liveInfo().error).toBeNull();
  });

  it("refreshes TechDesk creations, other-instance moves and account/location dependencies", async () => {
    vi.useFakeTimers();
    source = structuredClone(tables);
    source["crm.customerasset"][0].servicelocationid = "l1";
    const provider = await D365DbCrmProvider.create();
    source["crm.account"].push({ accountid: "a2", name: "New account" });
    source["crm.techdesk_contact"].push({ id: "tc2", account_id: "a2", name: "External creation" });
    accountOverrides = [{ kind: "asset", record_id: "s1", account_id: "a2" }];
    const fetchedAt = provider.liveInfo().fetchedAt;
    vi.advanceTimersByTime(5 * 60_000 + 1);
    provider.listAccounts();
    await vi.waitFor(() => expect(provider.liveInfo().fetchedAt).not.toBe(fetchedAt));
    expect(provider.listContacts().find(row => row.id === "tc2")?.accountId).toBe("a2");
    expect(provider.listAssets().find(row => row.id === "s1")).toMatchObject({ accountId: "a2", serviceLocationId: undefined });
    // Removing an override must restore source relationships, not apply a move
    // onto the previously overridden normalized record.
    accountOverrides = [];
    const movedAt = provider.liveInfo().fetchedAt;
    vi.advanceTimersByTime(5 * 60_000 + 1);
    provider.listAssets();
    await vi.waitFor(() => expect(provider.liveInfo().fetchedAt).not.toBe(movedAt));
    expect(provider.listAssets().find(row => row.id === "s1")).toMatchObject({ accountId: "a1", serviceLocationId: "l1" });
  });

  it("keeps old freshness on failure, backs off repeated reads, hard-fails, and recovers with a full refresh", async () => {
    vi.useFakeTimers();
    source = structuredClone(tables);
    const provider = await D365DbCrmProvider.create();
    const fetchedAt = provider.liveInfo().fetchedAt;
    fault = new Error("source offline");
    vi.advanceTimersByTime(5 * 60_000 + 1);
    provider.listContacts();
    await vi.waitFor(() => expect(provider.liveInfo().error).toBe("source offline"));
    const count = queries.length;
    provider.listContacts();
    provider.listAssets();
    expect(queries).toHaveLength(count);
    expect(provider.liveInfo().fetchedAt).toBe(fetchedAt);
    vi.advanceTimersByTime(11 * 60_000);
    expect(() => provider.listContacts()).toThrow(/unavailable/);
    fault = null;
    await provider.forceRefresh();
    expect(provider.listContacts()).toHaveLength(2);
    expect(provider.liveInfo().error).toBeNull();
  });

  it("does not overwrite a local creation or advance freshness when a refresh races it", async () => {
    vi.useFakeTimers();
    source = structuredClone(tables);
    const provider = await D365DbCrmProvider.create();
    const fetchedAt = provider.liveInfo().fetchedAt;
    let resume!: () => void;
    pause = () => new Promise<void>(resolve => { resume = resolve; });
    vi.advanceTimersByTime(5 * 60_000 + 1);
    provider.listContacts();
    await vi.waitFor(() => expect(resume).toBeTypeOf("function"));
    await provider.createContact({ accountId: "a1", name: "Local creation" });
    resume();
    await vi.waitFor(() => expect(provider.liveInfo().error).toMatch(/changed during refresh/));
    expect(provider.listContacts().some(row => row.id === "tc-new")).toBe(true);
    expect(provider.liveInfo().fetchedAt).toBe(fetchedAt);
    await provider.forceRefresh();
    expect(provider.listContacts().filter(row => row.id === "tc-new")).toHaveLength(1);
  });

  it("propagates failures to concurrent forced-refresh callers rather than reporting false success", async () => {
    source = structuredClone(tables);
    const provider = await D365DbCrmProvider.create();
    fault = new Error("refresh unavailable");
    const outcomes = await Promise.allSettled([provider.forceRefresh(), provider.forceRefresh()]);
    expect(outcomes.every(result => result.status === "rejected")).toBe(true);
  });
});