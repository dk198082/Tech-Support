/**
 * Read-only reconciliation for the shadow DB. No timestamp, sequence, xmin or
 * statistics watermark is assumed to cover imports, corrections and deletes.
 * A complete ID/content manifest detects those changes at the cost of a source
 * scan; only changed rows cross the wire in full. SHA-256 is PostgreSQL core
 * (no extension/DDL required). Cache state is process-local, never authoritative.
 */
import { getD365CrmPool, type PoolClient } from "./d365crm-db.js";

type Row = Record<string, unknown>;
export interface SnapshotTable {
  query: string;
  orderBy: string;
  idColumn: string;
  optional?: boolean;
}
export interface TableSnapshot {
  rows: Row[];
  fingerprints: Map<string, string>;
  absent?: boolean;
}

function pageSize(): number {
  const value = Number(process.env["D365_PAGE_SIZE"] ?? "2000");
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("D365_PAGE_SIZE must be a positive integer");
  return value;
}

/** Shared unique-ID completeness gate for both full rows and change manifests. */
async function readPages(client: PoolClient, query: string, orderBy: string, idColumn: string, size = pageSize()): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; ; offset += size) {
    const result = await client.query<Row>(`${query} ORDER BY ${orderBy} LIMIT $1 OFFSET $2`, [size, offset]);
    rows.push(...result.rows);
    if (result.rows.length < size) break;
  }
  await verifyRows(client, query, idColumn, rows);
  return rows;
}

async function verifyRows(client: PoolClient, query: string, idColumn: string, rows: Row[]): Promise<void> {
  const result = await client.query<{ total: string; distinct_ids: string }>(
    `SELECT COUNT(*) AS total, COUNT(DISTINCT ${idColumn}) AS distinct_ids FROM (${query}) AS source`,
  );
  const total = Number(result.rows[0]?.total);
  const distinct = Number(result.rows[0]?.distinct_ids);
  const ids = rows.map(row => String(row[idColumn] ?? "").trim());
  const loadedDistinct = new Set(ids).size;
  const missing = ids.filter(id => !id).length;
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(distinct) ||
      total !== distinct || rows.length !== total || loadedDistinct !== distinct || missing) {
    throw new Error(
      `D365 DB snapshot integrity failed for ${query}: source total=${total}, source distinct IDs=${distinct}, ` +
      `loaded total=${rows.length}, loaded distinct IDs=${loadedDistinct}, missing IDs=${missing}`,
    );
  }
}

export async function fetchAllRows(
  query: string, orderBy: string, idColumn: string, size = pageSize(),
): Promise<Row[]> {
  // Keep the exported helper's explicit page-size argument for existing callers.
  if (!Number.isSafeInteger(size) || size < 1) throw new Error("D365 page size must be a positive integer");
  return inSnapshot(client => readPages(client, query, orderBy, idColumn, size));
}

async function inSnapshot<T>(read: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getD365CrmPool();
  if (!pool) throw new Error("D365CRM_DATABASE_URL not configured");
  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await read(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function refreshTable(table: SnapshotTable, previous?: TableSnapshot, force = false): Promise<TableSnapshot> {
  try {
    return await inSnapshot(async client => {
      const manifestQuery = `SELECT ${table.idColumn}, encode(sha256(convert_to(to_jsonb(source)::text, 'UTF8')), 'hex') AS fingerprint FROM (${table.query}) AS source`;
      // One compact manifest query avoids OFFSET re-hashing all preceding rows
      // on every page. Its ID map is needed in memory either way.
      const manifest = (await client.query<Row>(`${manifestQuery} ORDER BY ${table.idColumn}`)).rows;
      await verifyRows(client, manifestQuery, table.idColumn, manifest);
      const fingerprints = new Map<string, string>();
      for (const row of manifest) {
        if (typeof row.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(row.fingerprint)) {
          throw new Error("D365 DB snapshot integrity failed: invalid content fingerprint");
        }
        fingerprints.set(String(row[table.idColumn]).trim(), row.fingerprint);
      }
      const changed = [...fingerprints.keys()].filter(id => previous?.fingerprints.get(id) !== fingerprints.get(id));
      // A full read is also the recovery path, with the original pagination and
      // total/distinct completeness checks. The manifest uses the same snapshot.
      // A large change set is cheaper to hydrate as ordered pages than as many
      // text-ID predicates over a UUID primary key.
      if (!previous || previous.absent || force || changed.length >= pageSize()) {
        const rows = await readPages(client, table.query, table.orderBy, table.idColumn);
        return { rows, fingerprints };
      }
      if (!changed.length && fingerprints.size === previous.fingerprints.size) return previous;

      const replacements = new Map<string, Row>();
      for (let start = 0; start < changed.length; start += pageSize()) {
        const ids = changed.slice(start, start + pageSize());
        const result = await client.query<Row>(
          `SELECT * FROM (${table.query}) AS source WHERE ${table.idColumn}::text = ANY($1::text[]) ORDER BY ${table.idColumn}`,
          [ids],
        );
        const expected = new Set(ids);
        for (const row of result.rows) {
          const id = String(row[table.idColumn] ?? "").trim();
          if (!expected.delete(id)) throw new Error("D365 DB snapshot integrity failed: unexpected or duplicate changed ID");
          replacements.set(id, row);
        }
        if (expected.size) throw new Error("D365 DB snapshot integrity failed: missing changed IDs");
      }
      const retained = new Map(previous.rows.map(row => [String(row[table.idColumn]).trim(), row]));
      const rows = [...fingerprints.keys()].map(id => {
        const row = replacements.get(id) ?? retained.get(id);
        if (!row) throw new Error("D365 DB snapshot integrity failed: missing retained ID");
        return row;
      });
      return { rows, fingerprints };
    });
  } catch (error) {
    // Table disappearance is an error once observed: never publish an empty
    // collection because of a schema outage. Absent optional modules at startup
    // remain supported, and will be discovered on a later refresh.
    if (table.optional && (!previous || previous.absent) && (error as { code?: string }).code === "42P01") {
      return { rows: [], fingerprints: new Map(), absent: true };
    }
    throw error;
  }
}
