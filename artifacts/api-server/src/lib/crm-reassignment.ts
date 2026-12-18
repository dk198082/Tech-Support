import { getD365CrmPool } from "./d365crm-db.js";
export type RecordKind = "contact" | "asset";
export interface AccountOverride { kind: RecordKind; record_id: string; account_id: string }
export class CrmReassignmentError extends Error {
  constructor(public status: number, message: string, public currentAccountId?: string) { super(message); }
}
export async function loadAccountOverrides(references?: { kind: RecordKind; id: string }[]): Promise<AccountOverride[]> {
  const pool = getD365CrmPool();
  if (!pool) throw new Error("CRM database unavailable");
  if (references) {
    if (!references.length) return [];
    return (await pool.query<AccountOverride>(
      `SELECT kind, record_id, account_id FROM crm.techdesk_crm_assignment
       WHERE (kind = 'contact' AND record_id = ANY($1::text[]))
          OR (kind = 'asset' AND record_id = ANY($2::text[]))`,
      [references.filter(r => r.kind === "contact").map(r => r.id), references.filter(r => r.kind === "asset").map(r => r.id)],
    )).rows;
  }
  return (await pool.query<AccountOverride>("SELECT kind, record_id, account_id FROM crm.techdesk_crm_assignment")).rows;
}
export function applyAccountOverrides<T extends { id: string; accountId: string; serviceLocationId?: string }>(
  records: T[], kind: RecordKind, overrides: AccountOverride[], accounts: Set<string>,
): T[] {
  const assignments = new Map(overrides.filter(o => o.kind === kind).map(o => [o.record_id, o.account_id]));
  return records.map(record => {
    const accountId = assignments.get(record.id);
    if (!accountId) return record;
    if (!accounts.has(accountId)) throw new Error("A TechDesk reassignment references an unavailable account.");
    return { ...record, accountId, ...(kind === "asset" && accountId !== record.accountId ? { serviceLocationId: undefined } : {}) };
  });
}

/** Only app-owned tables are written; source records and case history remain untouched. */
export async function persistReassignment(kind: RecordKind, id: string, accountId: string, expectedAccountId: string, actor: string) {
  if (accountId === expectedAccountId) throw new CrmReassignmentError(400, "Choose a different account.");
  const pool = getD365CrmPool();
  if (!pool) throw new Error("CRM database unavailable");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`crm-assignment:${kind}:${id}`]);
    const destination = await client.query("SELECT 1 FROM crm.account WHERE accountid::text = $1", [accountId]);
    if (!destination.rows.length) throw new CrmReassignmentError(404, "The destination account no longer exists.");
    const table = kind === "contact" ? "contact" : "customerasset";
    const keys = kind === "contact" ? ["contactid", "id"] : ["customerassetid", "assetid", "msdyn_customerassetid", "id"];
    const sourceId = `COALESCE(${keys.map(key => `NULLIF(BTRIM(to_jsonb(r)->>'${key}'), '')`).join(",")})`;
    const source = await client.query<{ record: Record<string, unknown> }>(
      `SELECT to_jsonb(r) AS record FROM crm.${table} r WHERE ${sourceId} = $1
       UNION ALL SELECT to_jsonb(r) AS record FROM crm.techdesk_${kind} r WHERE id = $1`, [id],
    );
    if (source.rows.length !== 1) throw new CrmReassignmentError(404, "The selected record is missing or ambiguous. Refresh Customer Lookup.");
    const record = source.rows[0].record;
    const accountKeys = kind === "contact" ? ["account_id", "parentcustomerid", "accountid", "parentaccountid"] : ["account_id", "accountid", "parentaccountid", "_msdyn_account_value"];
    const sourceAccountId = accountKeys.map(key => String(record[key] ?? "").trim()).find(Boolean) ?? "";
    const existing = await client.query<{ account_id: string }>(
      "SELECT account_id FROM crm.techdesk_crm_assignment WHERE kind = $1 AND record_id = $2 FOR UPDATE", [kind, id],
    );
    const currentAccountId = existing.rows[0]?.account_id ?? sourceAccountId;
    if (currentAccountId !== accountId) {
      if (currentAccountId !== expectedAccountId) throw new CrmReassignmentError(409, "This record's account changed. Refresh Customer Lookup and review the move again.", currentAccountId);
      await client.query(
        `INSERT INTO crm.techdesk_crm_assignment (kind, record_id, account_id, actor) VALUES ($1,$2,$3,$4)
         ON CONFLICT (kind,record_id) DO UPDATE SET account_id=EXCLUDED.account_id, actor=EXCLUDED.actor, updated_at=NOW()`,
        [kind, id, accountId, actor],
      );
      await client.query(
        `INSERT INTO crm.techdesk_crm_assignment_history (kind,record_id,from_account_id,to_account_id,actor) VALUES ($1,$2,$3,$4,$5)`,
        [kind, id, currentAccountId, accountId, actor],
      );
    }
    await client.query("COMMIT");
    return { record, sourceAccountId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}
