import { Case, CaseRecord, CrmAccount, CrmAsset, CrmContact, CrmServiceLocation } from "./types";

/**
 * CRM lookup layer.
 *
 * The CRM is the system of record for Accounts, Contacts, and Customer
 * Assets (see documents/data-model.md). The cockpit stores only IDs on
 * each case and resolves display data through this layer. The records
 * themselves are served by the API server's read-only CRM endpoints
 * (/api/crm/*); this module only resolves case references against the
 * fetched data. Swapping in a real CRM API happens behind the server
 * without touching the UI.
 */

export interface CrmData {
  accounts: CrmAccount[];
  contacts: CrmContact[];
  assets: CrmAsset[];
  serviceLocations: CrmServiceLocation[];
  /** Available in the lightweight workspace; pickers fetch bounded matches on demand. */
  lookup?: (kind: "account" | "contact" | "asset", query: string, accountId?: string) => Promise<{
    options: { id: string; label: string; sublabel?: string }[];
    truncated: boolean;
  }>;
  /** Advanced workflows search the shadow DB instead of filtering a full snapshot. */
  remote?: boolean;
}

/**
 * Pre-built O(1) index over a CrmData snapshot.
 * Build once per CRM dataset and share across all lookups in a render pass.
 */
export interface CrmIndex {
  accountMap:        Map<string, CrmAccount>;
  contactMap:        Map<string, CrmContact>;
  assetMap:          Map<string, CrmAsset>;
  contactsByAccount: Map<string, CrmContact[]>;
  assetsByAccount:   Map<string, CrmAsset[]>;
}

export function buildCrmIndex(crm: CrmData): CrmIndex {
  const accountMap = new Map(crm.accounts.map(a => [a.id, a]));
  const contactMap = new Map(crm.contacts.map(c => [c.id, c]));
  const assetMap   = new Map(crm.assets.map(a => [a.id, a]));

  const contactsByAccount = new Map<string, CrmContact[]>();
  for (const c of crm.contacts) {
    let arr = contactsByAccount.get(c.accountId);
    if (!arr) { arr = []; contactsByAccount.set(c.accountId, arr); }
    arr.push(c);
  }

  const assetsByAccount = new Map<string, CrmAsset[]>();
  for (const a of crm.assets) {
    let arr = assetsByAccount.get(a.accountId);
    if (!arr) { arr = []; assetsByAccount.set(a.accountId, arr); }
    arr.push(a);
  }

  return { accountMap, contactMap, assetMap, contactsByAccount, assetsByAccount };
}

function resolveCaseWithIndex(record: CaseRecord, idx: CrmIndex): Case {
  // Graceful fallback: a case whose CRM reference no longer exists in the
  // cached snapshot (e.g. a DB record referencing a deleted account) is still
  // surfaced in the queue with placeholder labels rather than crashing the app.
  const account = idx.accountMap.get(record.accountId);
  const contact = record.contactId ? idx.contactMap.get(record.contactId) : undefined;
  let asset: CrmAsset | undefined;
  if (record.assetId !== null) {
    asset = idx.assetMap.get(record.assetId!);
  }

  return {
    ...record,
    customer: account?.name ?? `Unknown Account (${record.accountId})`,
    contact: contact?.name ?? (record.contactId ? `Unknown Contact (${record.contactId})` : "No contact selected"),
    phone: contact?.phone ?? "",
    asset: asset?.name ?? (record.assetId ? `Unknown Asset (${record.assetId})` : "N/A"),
    serialNumber: asset?.serialNumber ?? "N/A",
  };
}

/** Kept for one-off callers that pass a full CrmData. */
export function resolveCase(record: CaseRecord, crm: CrmData): Case {
  return resolveCaseWithIndex(record, buildCrmIndex(crm));
}

/** Build index once and resolve all records in O(n) total. */
export function resolveCases(records: CaseRecord[], crm: CrmData, idx?: CrmIndex): Case[] {
  const index = idx ?? buildCrmIndex(crm);
  return records.map(record => resolveCaseWithIndex(record, index));
}

/**
 * Deterministically remap the demo cases onto a different CRM dataset.
 *
 * Used when real data is imported via CSV: the demo case records reference
 * seed CRM IDs that no longer exist, so each case is reassigned round-robin
 * across the imported accounts that have at least one contact (contact =
 * first for that account, asset = first for that account or none). Fails
 * loudly if the imported dataset has no account with a contact.
 */
export function remapCasesToCrm(records: CaseRecord[], crm: CrmData): CaseRecord[] {
  const idx = buildCrmIndex(crm);
  // Accounts that have at least one contact — checked in O(1) via Map.
  const eligible = crm.accounts.filter(a => idx.contactsByAccount.has(a.id));
  if (eligible.length === 0) {
    throw new Error("Imported CRM data has no account with at least one contact — cases cannot be assigned.");
  }
  return records.map((record, i) => {
    const account = eligible[i % eligible.length];
    const contact = idx.contactsByAccount.get(account.id)![0];
    const asset   = idx.assetsByAccount.get(account.id)?.[0];
    return { ...record, accountId: account.id, contactId: contact.id, assetId: asset?.id ?? null };
  });
}

export function getAccount(crm: CrmData, id: string): CrmAccount | undefined {
  return crm.accounts.find(a => a.id === id);
}

export function getContact(crm: CrmData, id: string | null | undefined): CrmContact | undefined {
  return id ? crm.contacts.find(c => c.id === id) : undefined;
}

export function getAsset(crm: CrmData, id: string): CrmAsset | undefined {
  return crm.assets.find(a => a.id === id);
}

export function getContactsForAccount(crm: CrmData, accountId: string): CrmContact[] {
  return crm.contacts.filter(c => c.accountId === accountId);
}

export function getServiceLocationsForAccount(crm: CrmData, accountId: string): CrmServiceLocation[] {
  return crm.serviceLocations.filter(s => s.accountId === accountId && (s.statecode ?? 0) === 0);
}

/** Case-insensitive substring match used by the CRM pickers. */
function matches(query: string, ...fields: string[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some(f => f.toLowerCase().includes(q));
}

export function searchAccounts(crm: CrmData, query: string): CrmAccount[] {
  return crm.accounts.filter(a => matches(query, a.name, a.id));
}

export function searchContacts(crm: CrmData, query: string, accountId?: string | null): CrmContact[] {
  // Build a one-off accountMap so the per-contact account-name lookup is O(1).
  const accountMap = new Map(crm.accounts.map(a => [a.id, a]));
  return crm.contacts.filter(c => {
    if (accountId && c.accountId !== accountId) return false;
    const acctName = accountMap.get(c.accountId)?.name ?? "";
    return matches(query, c.name, c.phone, c.email ?? "", c.id, acctName);
  });
}

export function searchAssets(crm: CrmData, query: string, accountId?: string | null): CrmAsset[] {
  // Same pattern — avoid a nested O(n) scan per asset.
  const accountMap = new Map(crm.accounts.map(a => [a.id, a]));
  return crm.assets.filter(a => {
    if (accountId && a.accountId !== accountId) return false;
    const acctName = accountMap.get(a.accountId)?.name ?? "";
    return matches(query, a.name, a.serialNumber, a.id, acctName);
  });
}

/**
 * Global search across the case list.
 * Matches case ID, title, customer, contact, category, and status.
 */
export function searchCases(cases: Case[], query: string): Case[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return cases.filter(c =>
    c.id.toLowerCase().includes(q) ||
    c.title.toLowerCase().includes(q) ||
    (c.customer ?? "").toLowerCase().includes(q) ||
    (c.contact ?? "").toLowerCase().includes(q) ||
    c.category.toLowerCase().includes(q) ||
    c.status.toLowerCase().includes(q),
  );
}

/**
 * Given a CRM selection (account / contact / asset ID), return the account ID
 * that should be auto-expanded in the CRM Browser, or null if the referenced
 * record no longer exists in the current dataset (e.g. after a reimport that
 * assigned new IDs).
 *
 * Returning null is the graceful fallback: the panel opens without selecting
 * or expanding any row rather than throwing.
 */
export function findTargetAccountId(
  crm: CrmData,
  selection: { kind: "account" | "contact" | "asset"; id: string } | null,
): string | null {
  if (!selection) return null;
  if (selection.kind === "account") {
    return crm.accounts.some(a => a.id === selection.id) ? selection.id : null;
  }
  if (selection.kind === "contact") {
    const contact = crm.contacts.find(c => c.id === selection.id);
    return contact ? contact.accountId : null;
  }
  // asset
  const asset = crm.assets.find(a => a.id === selection.id);
  return asset ? asset.accountId : null;
}
