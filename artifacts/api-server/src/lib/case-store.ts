/**
 * Authoritative server-side case store — D365CRM PostgreSQL edition.
 *
 * Every function delegates to the Azure PostgreSQL CRM database via
 * crm-d365db-cases.ts.  The exported function signatures are unchanged from
 * the previous in-memory implementation so all routes compile without edits.
 *
 * Follows the same provider pattern as email-store.ts and teams-store.ts.
 */

export type { StoredCase, CreateCaseInput, CaseLogEntry, ConfirmedResolution } from "./crm-d365db-cases.js";
export { recordResolutionActivity as recordCaseActivity } from "./resolution-auto-close.js";
import {
  listCases,
  getCaseById,
  assignCaseOwnerAfterCustomerReply,
  assignCustomerAfterOutlookSend,
  patchCase,
  resolveCase,
  insertCase,
  insertCaseWithRecords,
  listCaseLog,
  insertCaseLog,
  searchSimilarCases,
  claimResolutionEmail,
  markResolutionEmailSent,
  markResolutionEmailFailed,
  resolveCaseWithEmailClaim,
} from "./crm-d365db-cases.js";
export { claimResolutionEmail, markResolutionEmailSent, markResolutionEmailFailed, resolveCaseWithEmailClaim };
export { assignCustomerAfterOutlookSend };

// ---------------------------------------------------------------------------
// Public API — mirrors the previous in-memory interface (now async)
// ---------------------------------------------------------------------------

/** Return all cases, newest first. */
export async function getCases() {
  return listCases();
}

/** Return a single case by ID, or undefined if not found. */
export async function getCase(id: string, client?: import("./d365crm-db.js").PoolClient) {
  return getCaseById(id, client);
}

export async function assignOwnerAfterCustomerReply(caseId: string, senderEmail: string, client?: import("./d365crm-db.js").PoolClient) {
  return assignCaseOwnerAfterCustomerReply(caseId, senderEmail, client);
}

/**
 * Apply a partial update to a case.
 * Returns the updated record, or null if the case was not found.
 */
export async function updateCase(
  id: string,
  patch: {
    accountId?: string;
    contactId?: string | null;
    assetId?: string | null;
    priority?: string;
    status?: string;
    category?: string;
    owner?: string;
    assignedTo?: string;
    nextActionBy?: string;
    aiSummary?: string;
    latestUpdate?: string;
    latestUpdateEmailId?: string;
    latestUpdateEmailAt?: string;
  },
) {
  return patchCase(id, patch);
}

/**
 * Record a case resolution: sets resolvedAt and resolvedInMinutes.
 * Returns the updated record, or null if the case was not found.
 */
export async function recordResolution(
  id: string,
  data: { category: string; resolvedInMinutes: number; confirmedResolution?: import("./crm-d365db-cases.js").ConfirmedResolution; resolutionEmailHash?: string },
) {
  return resolveCase(id, data);
}

/** Create a new case. Returns the created record. */
export async function createCase(input: import("./crm-d365db-cases.js").CreateCaseInput) {
  return insertCase(input);
}

export async function createCaseWithRecords(input: import("./crm-d365db-cases.js").CreateCaseWithRecordsInput, client?: import("./d365crm-db.js").PoolClient) {
  return insertCaseWithRecords(input, client);
}

/** Return all log entries for a case, newest first. */
export async function getCaseLog(caseId: string) {
  return listCaseLog(caseId);
}

/** Persist a single log entry for a case. */
export async function addCaseLog(
  caseId: string,
  entry: { type: string; actor: string; timestamp: string; description: string },
) {
  return insertCaseLog(caseId, entry);
}

/** Find cases similar to the given keywords, with their Teams chat log summaries. */
export async function findSimilarCases(keywords: string, category?: string, limit?: number) {
  return searchSimilarCases(keywords, category, limit);
}
