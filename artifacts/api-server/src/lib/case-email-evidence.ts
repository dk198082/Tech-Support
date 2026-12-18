import { getD365CrmPool, type PoolClient } from "./d365crm-db.js";
import { getAttachRecords, upsertAttachment, type AttachRecord } from "./email-attach-store.js";
import { assignOwnerAfterCustomerReply, assignCustomerAfterOutlookSend, recordCaseActivity } from "./case-store.js";
import type { SharedEmailSnapshot } from "./case-email-history.js";

// Match the organization's two email domains; a forward to another external
// recipient is a customer handoff too, not just mail to the CRM contact.
const isExternal = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  && !/@tiniusolsen\.(com|co\.uk)$/i.test(email.trim());

export function isNewOutlookCustomerSend(record: Omit<AttachRecord, "id">, records: AttachRecord[]): boolean {
  const snapshot = record.snapshot as SharedEmailSnapshot | undefined;
  if (!snapshot || snapshot.direction !== "outbound" || snapshot.sharedDeliveryState === "pending"
    || !snapshot.sentAt || ![...(snapshot.toRecipients ?? []), ...(snapshot.ccRecipients ?? [])].some(r => isExternal(r.address))) return false;
  const sent = Date.parse(snapshot.sentAt);
  if (!Number.isFinite(sent) || sent > Date.now()) return false;
  // A later captured customer reply/send wins even when paging returns older
  // messages later. Missing/legacy display timestamps are never treated as now.
  return !records.some(saved => {
    const previous = saved.snapshot as SharedEmailSnapshot | undefined;
    if (!previous || previous.sharedDeliveryState === "pending") return false;
    const time = Date.parse(previous.sentAt ?? previous.timestamp);
    return Number.isFinite(time) && time >= sent;
  });
}

/**
 * Receipt, customer handoff and inactivity clock commit together. Case-row
 * locking deduplicates mailbox copies and competing browser/background scans.
 */
export async function saveCaseEmailEvidence(record: Omit<AttachRecord, "id">, existingClient?: PoolClient): Promise<AttachRecord> {
  const pool = getD365CrmPool();
  // Borrowed clients must not already be in a transaction.
  const client = existingClient ?? (pool ? await pool.connect() : undefined);
  try {
    if (client) {
      await client.query("BEGIN");
      await client.query("SELECT id FROM crm.techdesk_case WHERE id = $1 FOR UPDATE", [record.caseId]);
    }
    const saved = await save(record, client);
    if (client) await client.query("COMMIT");
    return saved;
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    if (!existingClient) client?.release();
  }
}

async function save(record: Omit<AttachRecord, "id">, client?: PoolClient): Promise<AttachRecord> {
  const records = await getAttachRecords(record.caseId, client);
  const snapshot = record.snapshot as SharedEmailSnapshot | undefined;
  const existing = records.find(saved => saved.graphMessageId === record.graphMessageId);
  const duplicate = snapshot?.smtpMessageId && records.some(saved =>
    (saved.snapshot as SharedEmailSnapshot | undefined)?.smtpMessageId === snapshot.smtpMessageId
    && (saved.snapshot as SharedEmailSnapshot | undefined)?.sharedDeliveryState !== "pending");
  const result = await upsertAttachment(record, client);
  if (!existing && !duplicate) {
    if (snapshot?.direction === "inbound") {
      // Keep the public two-argument contract in mock mode.
      if (client) await assignOwnerAfterCustomerReply(record.caseId, snapshot.fromEmail, client);
      else await assignOwnerAfterCustomerReply(record.caseId, snapshot.fromEmail);
    }
    if (isNewOutlookCustomerSend(record, records)) {
      if (client) await assignCustomerAfterOutlookSend(record.caseId, snapshot!.sentAt!, client);
      else await assignCustomerAfterOutlookSend(record.caseId, snapshot!.sentAt!);
    }
    if (client) await recordCaseActivity(record.caseId, client);
    else await recordCaseActivity(record.caseId);
  }
  return result;
}
