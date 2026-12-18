import { getD365CrmPool } from "./d365crm-db";
import { mapCrmRows } from "./crm-d365db";
import { loadAccountOverrides } from "./crm-reassignment";

type Row = Record<string, unknown>;
type Reference = { accountId: string; contactId?: string | null; assetId?: string | null };
type Kind = "account" | "contact" | "asset" | "directory" | "location";
const LIMIT = 100;
let columnsPromise: Promise<Map<string, Set<string>>> | undefined;

/** Inspect schema once; build predicates from verified columns, not whole-row
 * to_jsonb for every candidate field of every record in a large table. */
async function searchColumns() {
  if (!columnsPromise) {
    const pool = getD365CrmPool();
    if (!pool) throw new Error("CRM database unavailable");
    columnsPromise = pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'crm' AND table_name = ANY($1::text[])`,
      [["account", "contact", "customerasset", "techdesk_contact", "techdesk_asset", "cf_servicelocation"]],
    ).then(result => {
      const tables = new Map<string, Set<string>>();
      for (const row of result.rows) {
        if (!tables.has(row.table_name)) tables.set(row.table_name, new Set());
        tables.get(row.table_name)!.add(row.column_name);
      }
      return tables;
    }).catch(error => { columnsPromise = undefined; throw error; });
  }
  return columnsPromise;
}

// Columns are server-owned constants; values are always bound parameters. Text
// comparisons preserve native UUIDs and opaque TechDesk IDs without UUID casts.
const ids = {
  account: "r.accountid::text",
  contact: "r.contactid::text",
  asset: "r.msdyn_customerassetid::text",
};
const text = (row: Row, ...keys: string[]) => keys.map(key => String(row[key] ?? "").trim()).find(Boolean) ?? "";

async function rows(table: string, where: string, params: unknown[], optional = false, order = "", alias = "r"): Promise<Row[]> {
  const pool = getD365CrmPool();
  if (!pool) throw new Error("CRM database unavailable");
  try {
    return (await pool.query<Row>(`SELECT ${alias}.* FROM crm.${table} ${alias} WHERE ${where} ${order}`, params)).rows;
  } catch (error) {
    if (optional && (error as { code?: string }).code === "42P01") return [];
    throw error;
  }
}

/** No provider/readiness gate: query the existing shadow DB, never warm its bulk cache. */
export async function readWorkspaceCrm(references: Reference[]) {
  const contactIds = [...new Set(references.flatMap(r => r.contactId ? [r.contactId] : []))];
  const assetIds = [...new Set(references.flatMap(r => r.assetId ? [r.assetId] : []))];
  const [contacts, localContacts, assets, localAssets] = await Promise.all([
    contactIds.length ? rows("contact", `${ids.contact} = ANY($1::text[])`, [contactIds]) : [],
    contactIds.length ? rows("techdesk_contact", "r.id = ANY($1::text[])", [contactIds], true) : [],
    assetIds.length ? rows("customerasset", `${ids.asset} = ANY($1::text[])`, [assetIds]) : [],
    assetIds.length ? rows("techdesk_asset", "r.id = ANY($1::text[])", [assetIds], true) : [],
  ]);
  return complete(references.map(r => r.accountId), contacts, localContacts, assets, localAssets, false);
}

export async function searchWorkspaceCrm(kind: Kind, query: string, accountId?: string, offset = 0, recordId?: string) {
  // Literal substring search: % and _ typed by an agent are not SQL wildcards.
  const pattern = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
  const metadata = await searchColumns();
  const column = (key: string) => `r."${key}"::text`;
  const match = (table: string, keys: string[]) => {
    const supported = keys.filter(key => metadata.get(table)?.has(key));
    if (!supported.length) return "FALSE";
    return `(${supported.map(key => `${column(key)} ILIKE $1 ESCAPE '\\'`).join(" OR ")})`;
  };
  const accountMatch = match("account", ["name", "accountid", "accountnumber", "cf_accountnumberus", "cf_accountnumberuk"]);
  const pool = getD365CrmPool();
  if (!pool) throw new Error("CRM database unavailable");
  const paging = (length: number) => ({ truncated: length > LIMIT, nextOffset: length > LIMIT ? offset + LIMIT : null });
  // A stable union order (source, opaque ID) makes both native and TechDesk
  // records reachable without requesting or downloading either full collection.
  const sources = (recordKind: "contact" | "asset") => {
    const native = recordKind === "contact" ? "contact" : "customerasset";
    const relationshipKeys = recordKind === "contact" ? ["parentcustomerid", "accountid", "parentaccountid"] : ["accountid", "parentaccountid", "_msdyn_account_value"];
    const supported = relationshipKeys.filter(key => metadata.get(native)?.has(key));
    const relation = supported.length ? `COALESCE(${supported.map(key => `NULLIF(BTRIM(${column(key)}), '')`).join(", ")}, '')` : "''";
    const effective = (id: string, original: string) =>
      `COALESCE((SELECT a.account_id FROM crm.techdesk_crm_assignment a WHERE a.kind = '${recordKind}' AND a.record_id = ${id}), ${original})`;
    const nativeMatch = match(native, recordKind === "contact"
      ? ["fullname", "firstname", "lastname", "telephone1", "mobilephone", "emailaddress1", "emailaddress2", "contactid"]
      : ["name", "msdyn_name", "cf_serialnumber", "serialnumber", "msdyn_serialnumber", "msdyn_customerassetid"]);
    const local = `techdesk_${recordKind}`;
    return [
      { table: native, id: ids[recordKind], account: effective(ids[recordKind], relation), match: nativeMatch, source: 0 },
      ...(metadata.has(local) ? [{ table: local, id: "r.id", account: effective("r.id", "r.account_id"),
        match: match(local, recordKind === "contact" ? ["id", "name", "phone", "email"] : ["id", "name", "serial_number"]), source: 1 }] : []),
    ];
  };
  if (kind === "account" || kind === "directory") {
    const related = kind === "directory" && query.trim() ? (["contact", "asset"] as const).flatMap(k => sources(k)).map(s =>
      `EXISTS (SELECT 1 FROM crm.${s.table} r WHERE ${s.match} AND ${s.account} = outer_account.accountid::text)`,
    ) : [];
    const where = recordId ? "$1::text IS NOT NULL AND outer_account.accountid::text = $2" : [accountMatch.replaceAll('r.', 'outer_account.'), ...related].join(" OR ");
    // Use a distinct outer alias for correlated relationship matching.
    const found = await rows("account", where,
      recordId ? [pattern, recordId] : [pattern], false,
      `ORDER BY outer_account.name, outer_account.accountid LIMIT ${LIMIT + 1} OFFSET ${offset}`, "outer_account");
    const accounts = found.slice(0, LIMIT);
    const result = await mapCrmRows(accounts, [], [], [], [], [], []);
    const accountIds = result.accounts.map(a => a.id);
    const counts = new Map(accountIds.map(id => [id, { id, contacts: 0, assets: 0 }]));
    if (kind === "directory" && accountIds.length) {
      const unions = (["contact", "asset"] as const).flatMap(k => sources(k).map(s =>
        `SELECT ${s.account} AS id, '${k}' AS kind FROM crm.${s.table} r WHERE ${s.account} = ANY($1::text[])`));
      const values = await pool.query<{ id: string; kind: "contact" | "asset"; count: string }>(
        `SELECT id, kind, COUNT(*) AS count FROM (${unions.join(" UNION ALL ")}) records GROUP BY id, kind`, [accountIds]);
      for (const value of values.rows) counts.get(value.id)![value.kind === "contact" ? "contacts" : "assets"] = Number(value.count);
    }
    const recordCounts = kind === "directory" ? [...counts.values()] : undefined;
    return { ...result, ...paging(found.length), recordCounts };
  }
  if (kind === "location") {
    if (!accountId) throw new Error("Location lookup requires an account.");
    const found = await rows("cf_servicelocation",
      "r.cf_account::text = $1 AND r.is_deleted IS NOT TRUE" + (metadata.get("cf_servicelocation")?.has("statecode") ? " AND COALESCE(r.statecode, 0) = 0" : ""),
      [accountId], true, `ORDER BY r.cf_servicelocationid LIMIT ${LIMIT + 1} OFFSET ${offset}`);
    const accounts = await rows("account", `${ids.account} = $1`, [accountId]);
    return { ...(await mapCrmRows(accounts, [], [], [], [], found.slice(0, LIMIT), [])), ...paging(found.length) };
  }
  const params = [pattern, accountId ?? null, recordId ?? null, offset];
  const queries = sources(kind).map(s => `SELECT ${s.id} AS id, ${s.source} AS source FROM crm.${s.table} r
    WHERE (($3::text IS NULL AND (${s.match} OR EXISTS (
      SELECT 1 FROM crm.account matched_account WHERE matched_account.accountid::text = ${s.account}
      AND ${accountMatch.replaceAll("r.", "matched_account.")}
    ))) OR ${s.id} = $3)
    AND ($2::text IS NULL OR ${s.account} = $2)
    AND EXISTS (SELECT 1 FROM crm.account account WHERE account.accountid::text = ${s.account})`);
  const found = (await pool.query<{ id: string; source: number }>(
    `SELECT * FROM (${queries.join(" UNION ALL ")}) matches ORDER BY source, id LIMIT ${LIMIT + 1} OFFSET $4`, params,
  )).rows;
  const page = found.slice(0, LIMIT);
  const [native, local] = await Promise.all([
    page.some(r => r.source === 0) ? rows(kind === "contact" ? "contact" : "customerasset", `${ids[kind]} = ANY($1::text[])`, [page.filter(r => r.source === 0).map(r => r.id)]) : [],
    page.some(r => r.source === 1) ? rows(`techdesk_${kind}`, "r.id = ANY($1::text[])", [page.filter(r => r.source === 1).map(r => r.id)], true) : [],
  ]);
  return { ...(await complete([], kind === "contact" ? native : [], kind === "contact" ? local : [],
    kind === "asset" ? native : [], kind === "asset" ? local : [], found.length > LIMIT)), ...paging(found.length) };
}

async function complete(accountIds: string[], contacts: Row[], localContacts: Row[], assets: Row[], localAssets: Row[], truncated: boolean) {
  const selectedContacts = new Set([...contacts.map(r => text(r, "contactid", "id")), ...localContacts.map(r => text(r, "id"))]);
  const selectedAssets = new Set([...assets.map(r => text(r, "msdyn_customerassetid", "customerassetid", "assetid", "id")), ...localAssets.map(r => text(r, "id"))]);
  const overrides = await loadAccountOverrides([
    ...[...selectedContacts].map(id => ({ kind: "contact" as const, id })),
    ...[...selectedAssets].map(id => ({ kind: "asset" as const, id })),
  ]);
  const accounts = [...new Set([
    ...accountIds,
    ...contacts.map(r => text(r, "parentcustomerid", "accountid", "parentaccountid")),
    ...assets.map(r => text(r, "accountid", "parentaccountid", "_msdyn_account_value")),
    ...localContacts.map(r => text(r, "account_id")), ...localAssets.map(r => text(r, "account_id")),
    ...overrides.filter(r => (r.kind === "contact" ? selectedContacts : selectedAssets).has(r.record_id)).map(r => r.account_id),
  ].filter(Boolean))];
  const accountRows = accounts.length ? await rows("account", `${ids.account} = ANY($1::text[])`, [accounts]) : [];
  const locationIds = assets.map(r => text(r, "servicelocationid", "_servicelocationid_value")).filter(Boolean);
  const locations = locationIds.length
    ? await rows("cf_servicelocation", "r.cf_servicelocationid::text = ANY($1::text[]) AND r.is_deleted IS NOT TRUE", [locationIds], true)
    : [];
  return { ...(await mapCrmRows(accountRows, contacts, localContacts, assets, localAssets, locations, overrides)), truncated };
}
