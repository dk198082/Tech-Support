/**
 * email-case-intake.ts
 *
 * Orchestrates the email → case pipeline:
 *   1. Parse the email (email-parser.ts)
 *   2. Match CRM entities (account, contact, asset) via D365 PostgreSQL
 *   3. Create a case (insertCase)
 *   4. Add two case log entries: "email" (original thread) and "created" (intake record)
 *
 * Deduplication:
 *   - processedEmailIds is an in-memory Set seeded from recent case log entries on startup.
 *   - Each auto-created case's first log entry embeds the source Graph message ID so
 *     the Set can be repopulated after a server restart without a dedicated DB table.
 */

import { logger } from "./logger.js";
import { parseEmail } from "./email-parser.js";
import { isInternalEmail } from "./email-contact-identity.js";
import { extractMachineSerials } from "./email-serials.js";
import {
  searchAccounts,
  getContactsByAccount,
  getD365CrmPool,
} from "./d365crm-db.js";
import {
  insertCaseLog,
  insertCase,
  insertCaseWithRecords,
  type CreatedTechDeskAsset,
  type CreatedTechDeskContact,
} from "./crm-d365db-cases.js";
import { upsertAttachment } from "./email-attach-store.js";
import { archiveGraphEmailAttachments, ensureEmailAttachmentRecord } from "./case-email-attachment-store.js";
import { getGraphToken } from "./graph-client.js";
import { summariseEmail } from "./ai-summarizer.js";
import type { ContactRow, CustomerAssetRow, AccountRow } from "./d365crm-db.js";
import { getSupportMailboxEmail } from "./support-mailbox.js";
import { getCrmProvider } from "./crm-store.js";

export interface InboundCaseReview {
  title: string;
  accountId: string;
  contactId: string | null;
  assetId: string | null;
  priority: string;
  category: string;
  description: string;
  owner?: string;
  assignedTo?: string;
  newContact?: {
    accountId: string;
    name: string;
    phone?: string;
    email?: string;
  };
  newAsset?: {
    accountId: string;
    name: string;
    serialNumber: string;
  };
}

export interface InboundCaseSuggestion {
  title: string;
  accountId: string;
  contactId: string | null;
  assetId: string | null;
  assetSerialNumber?: string | null;
  priority: "MEDIUM";
  category: string;
  description: string;
  assignedTo?: string;
  matchedAccount: string;
  matchedContact: string | null;
  matchedAsset: string | null;
  suggestedContact: {
    name: string;
    email: string | null;
    phone: string | null;
  } | null;
}

type AnalyzedInboundEmail = InboundCaseSuggestion & {
  aiSummary: string | null;
  usedFallback: boolean;
  parsed: ReturnType<typeof parseEmail>;
  account: AccountRow;
  contact: ContactRow | null;
  asset: CustomerAssetRow | null;
};

// ---------------------------------------------------------------------------
// Internal domain exclusion
// ---------------------------------------------------------------------------

/**
 * Email domains that belong to Tinius Olsen staff.
 * These are never used as the customer address for CRM matching — they are
 * always the forwarder/handler, not the end customer.
 */
/**
 * Legacy header-only lookup. Intake uses the parser's complete identity tuple
 * instead; a bare address in a body is not evidence of sender identity.
 *
 * Looks inside Outlook-style quoted headers:
 *   From: BS Chen <giss@gisstech.com.tw>
 *   From: Gisstech [mailto:giss@gisstech.com.tw]
 */
export function extractExternalEmailFromBody(body: string): string | null {
  // Prefer addresses on "From:" lines inside the quoted chain
  const fromLineRe = /^>?\s*from\s*:.*?([a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,})/gim;
  let m: RegExpExecArray | null;
  while ((m = fromLineRe.exec(body)) !== null) {
    const addr = m[1]!.trim().toLowerCase();
    if (!isInternalEmail(addr)) return addr;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Fallback entities — "Technical Support (TO)" account + assigned-to user
// ---------------------------------------------------------------------------

/** Lazily resolved and cached after first successful DB lookup. */
let fallbackCache: {
  account: AccountRow;
  contact: ContactRow | null;
  assignedTo: string;
} | null = null;

/**
 * Resolves the fallback account/contact/assignee used when no CRM match is
 * found for an inbound email.  Results are cached for the lifetime of the
 * process — a server restart resets the cache, prompting a fresh lookup.
 */
async function resolveFallbackEntities(): Promise<{
  account: AccountRow | null;
  contact: ContactRow | null;
  assignedTo: string;
}> {
  if (fallbackCache) return fallbackCache;

  const pool = getD365CrmPool();
  if (!pool) return { account: null, contact: null, assignedTo: "Technicalsupport@tiniusolsen.com" };

  const client = await pool.connect();
  try {
    // 1 — Find the "Technical Support (TO)" account.
    //     Try exact name first, then a broad LIKE so minor naming variations still match.
    const accountResult = await client.query<AccountRow>(
      `SELECT * FROM crm.account
       WHERE name = 'Technical Support (TO)'
          OR name = 'Technical Support'
          OR LOWER(name) LIKE '%technical support%'
       ORDER BY
         CASE WHEN name = 'Technical Support (TO)' THEN 0
              WHEN name = 'Technical Support'       THEN 1
              ELSE 2
         END
       LIMIT 1`,
    );
    const account = accountResult.rows[0] ?? null;

    // A holding account does not establish the identity of the sender.
    const contact: ContactRow | null = null;

    // 3 — Resolve display name for TechnicalSupport@tiniusolsen.com
    //     Column stores mixed case so we LOWER() both sides.
    const userResult = await client.query<{ fullname: string | null }>(
      `SELECT fullname FROM crm.systemuser
       WHERE LOWER(internalemailaddress) = LOWER('TechnicalSupport@tiniusolsen.com')
         AND isdisabled = false
       LIMIT 1`,
    );
    const assignedTo =
      userResult.rows[0]?.fullname ?? "TechnicalSupport@tiniusolsen.com";

    if (account) {
      fallbackCache = { account, contact, assignedTo };
    }

    logger.info(
      { account: account?.name ?? null, contact: null, assignedTo },
      "email-case-intake: fallback entities resolved",
    );

    return { account, contact, assignedTo };
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface InboundEmailAttachment {
  id: string;
  name: string;
  sizeBytes?: number;
  contentType?: string;
}

export interface InboundEmailMessage {
  /** Microsoft Graph message ID */
  id: string;
  subject: string;
  body: string;           // may be HTML
  from: string;           // display name
  fromEmail: string;
  receivedAt: string;     // ISO 8601
  hasAttachments: boolean;
  /** Outlook read state at the point the message entered the triage queue. */
  isRead?: boolean;
  attachments: InboundEmailAttachment[];
  /** Real Graph message ID when the deduplication ID is mailbox-scoped. */
  sourceGraphMessageId?: string;
  /** Server-resolved source mailbox for personal-folder intake. */
  mailboxEmail?: string;
  /** Ephemeral delegated token used only while archiving personal-folder bytes. */
  sourceAccessToken?: string;
}

export interface IntakeResult {
  emailId: string;
  caseId: string | null;
  skipped: boolean;
  skipReason?: string;
  matchedAccount: string | null;
  matchedContact: string | null;
  matchedAsset: string | null;
  contact?: CreatedTechDeskContact | null;
  asset?: CreatedTechDeskAsset | null;
}

// ---------------------------------------------------------------------------
// In-memory deduplication set
// ---------------------------------------------------------------------------

/** Graph message IDs that have already been turned into cases this server session. */
const processedEmailIds = new Set<string>();

/** Mark a Graph message ID as processed so it is never retried. */
export function markEmailProcessed(emailId: string): void {
  processedEmailIds.add(emailId);
}

/** Check if a Graph message ID has already been processed. */
export function isEmailProcessed(emailId: string): boolean {
  return processedEmailIds.has(emailId);
}

/**
 * Seed the in-memory Set from recent case log entries.
 * Called once on startup so that server restarts do not re-process emails.
 *
 * Log entries for auto-intake cases contain:
 *   type = "system"
 *   description starting with "Auto-intake source email ID: <graphId>"
 */
export async function seedProcessedEmailIds(): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;

  const client = await pool.connect();
  try {
    const result = await client.query<{ description: string }>(
      `SELECT description
       FROM crm.techdesk_case_log
       WHERE type = 'system'
         AND description LIKE 'Auto-intake source email ID:%'
       ORDER BY id DESC
       LIMIT 1000`,
    );
    for (const row of result.rows) {
      const m = row.description.match(/Auto-intake source email ID:\s*(\S+)/);
      if (m?.[1]) processedEmailIds.add(m[1]);
    }
    logger.info({ seeded: processedEmailIds.size }, "email-case-intake: seeded processedEmailIds");
  } catch (err) {
    logger.warn({ err }, "email-case-intake: could not seed processedEmailIds — will rely on in-memory set");
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// CRM matching helpers
// ---------------------------------------------------------------------------

/** Search contacts by email address (exact, case-insensitive). */
async function findContactByEmail(email: string): Promise<ContactRow | null> {
  const pool = getD365CrmPool();
  if (!pool) return null;
  const client = await pool.connect();
  try {
    const result = await client.query<ContactRow>(
      `SELECT * FROM crm.contact
       WHERE LOWER(emailaddress1) = LOWER($1)
       LIMIT 1`,
      [email],
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

/** Search assets by serial number (cf_serialnumber only — the org's actual serial column). */
async function findAssetBySerials(serials: string[]): Promise<CustomerAssetRow | null> {
  if (!serials.length) return null;
  const serialSet = new Set(serials.map(serial => serial.trim().toUpperCase()));
  const provider = getCrmProvider();
  if (provider) {
    // This snapshot includes TechDesk-created records and reassignment overrides.
    const matches = provider.listAssets().filter(asset => serialSet.has(asset.serialNumber?.trim().toUpperCase() ?? ""));
    if (matches.length !== 1) return null;
    const asset = matches[0]!;
    return { customerassetid: asset.id, accountid: asset.accountId, cf_serialnumber: asset.serialNumber, name: asset.name };
  }
  const pool = getD365CrmPool();
  if (!pool) return null;
  const client = await pool.connect();
  try {
    const result = await client.query<CustomerAssetRow>(
      `SELECT * FROM crm.customerasset
       WHERE UPPER(TRIM(COALESCE(cf_serialnumber, ''))) = ANY($1::text[])`,
      [[...serialSet]],
    );
    return result.rows.length === 1 ? result.rows[0]! : null;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// CRM entity resolution
// ---------------------------------------------------------------------------

interface ResolvedEntities {
  account: AccountRow | null;
  contact: ContactRow | null;
  asset: CustomerAssetRow | null;
}

/**
 * Attempt to resolve CRM account + contact + asset from parsed email data.
 *
 * Priority:
 *   1. Serial number → asset → account (contact only on exact email match)
 *   2. Customer email (non-internal) → contact → account
 *   3. Sender name / domain → account name match (external only, no contact)
 *
 * Internal Tinius Olsen email addresses (@tiniusolsen.com / .co.uk) are NEVER
 * used for customer matching — they identify the forwarder/handler, not the
 * end customer. The parser selects an external authored section, if available.
 */
async function resolveCrmEntities(
  senderName: string | null,
  senderEmail: string | null,
  serialNumbers: string[],
): Promise<ResolvedEntities> {
  let account: AccountRow | null = null;
  let contact: ContactRow | null = null;
  let asset: CustomerAssetRow | null = null;

  // The parser owns the complete identity tuple. Never replace its email alone.
  const customerEmail = isInternalEmail(senderEmail) ? null : senderEmail;
  const customerName = customerEmail ? senderName : null;

  // 1. Serial number match
  if (serialNumbers.length) {
    asset = await findAssetBySerials(serialNumbers);
    if (asset) {
      const provider = getCrmProvider();
      const effectiveAccount = provider?.listAccounts().find(candidate => candidate.id === asset!.accountid);
      if (effectiveAccount) account = { accountid: effectiveAccount.id, name: effectiveAccount.name };
      const pool = getD365CrmPool();
      if (!provider && pool) {
        const client = await pool.connect();
        try {
          const r = await client.query<AccountRow>(
            `SELECT * FROM crm.account WHERE accountid = $1 LIMIT 1`,
            [asset.accountid],
          );
          account = r.rows[0] ?? null;
        } finally {
          client.release();
        }
      }
      if (account) {
        const contacts: ContactRow[] = provider
          ? provider.listContacts().filter(candidate => candidate.accountId === account!.accountid).map(candidate => ({
              contactid: candidate.id, parentcustomerid: candidate.accountId, fullname: candidate.name,
              emailaddress1: candidate.email, telephone1: candidate.phone,
            }))
          : await getContactsByAccount(account.accountid);
        contact = contacts.find(candidate => customerEmail && candidate.emailaddress1?.toLowerCase() === customerEmail.toLowerCase()) ?? null;
        // Asset ownership is authoritative even when that account has no contact.
        return { account, contact, asset };
      }
      // Never carry an orphaned asset into an unrelated email-derived account.
      asset = null;
    }
  }

  // 2. Customer email → contact → account
  if (!contact && customerEmail) {
    contact = await findContactByEmail(customerEmail);
    if (contact) {
      const pool = getD365CrmPool();
      if (pool) {
        const client = await pool.connect();
        try {
          const r = await client.query<AccountRow>(
            `SELECT * FROM crm.account WHERE accountid = $1 LIMIT 1`,
            [contact.parentcustomerid],
          );
          account = r.rows[0] ?? null;
        } finally {
          client.release();
        }
      }
    }
  }

  // 4. Customer name → account name match
  if (!account && customerName) {
    const accounts = await searchAccounts(customerName, 1);
    account = accounts[0] ?? null;
  }

  // 4b. Company name from external email domain
  if (!account && customerEmail) {
    const domain = customerEmail.split("@")[1]?.split(".")[0] ?? "";
    if (domain && domain.length > 2) {
      const accounts = await searchAccounts(domain, 1);
      account = accounts[0] ?? null;
    }
  }

  return { account, contact, asset };
}

// ---------------------------------------------------------------------------
// Category inference
// ---------------------------------------------------------------------------

const CATEGORY_KEYWORDS: Array<[string, string]> = [
  ["network|wifi|ethernet|connectivity|vpn|internet", "Network"],
  ["software|application|app|install|crash|error|bug|update|upgrade", "Software"],
  ["hardware|device|machine|unit|power|printer|scanner|sensor|serial", "Hardware"],
  ["login|password|access|sso|authentication|locked|account", "Software"],
  ["email|outlook|calendar|teams|office|365", "Software"],
];

function inferCategory(text: string): string {
  const lower = text.toLowerCase();
  for (const [pattern, category] of CATEGORY_KEYWORDS) {
    if (new RegExp(pattern).test(lower)) return category;
  }
  return "General";
}

export async function analyzeInboundEmail(msg: InboundEmailMessage): Promise<AnalyzedInboundEmail> {
  const parsed = parseEmail(msg.subject, msg.body, msg.from, msg.fromEmail);

  logger.info({
    emailId: msg.id,
    subject: parsed.originatingSubject,
    isForward: parsed.isForward,
    senderName: parsed.senderName,
    senderEmail: parsed.senderEmail,
    serialNumber: parsed.serialNumber,
  }, "email-case-intake: parsed email for review");

  let { account, contact, asset } = await resolveCrmEntities(
    parsed.senderName,
    parsed.senderEmail,
    [...new Set([...extractMachineSerials(`${msg.subject}\n${parsed.fullPlainBody}`), ...(parsed.serialNumber ? [parsed.serialNumber] : [])])],
  );
  let assignedTo: string | undefined;
  let usedFallback = false;

  if (!account) {
    const fallback = await resolveFallbackEntities();
    if (!fallback.account) {
      throw new Error(
        `No customer email found in this message and the fallback account ("Technical Support (TO)") ` +
        `could not be located in CRM. Please select an account manually or ask your admin to ` +
        `ensure "Technical Support (TO)" exists in Dynamics 365.`,
      );
    }
    account = fallback.account;
    contact = fallback.contact;
    assignedTo = fallback.assignedTo;
    usedFallback = true;
  }

  const combinedText = `${parsed.originatingSubject} ${parsed.cleanBody}`;
  const category = inferCategory(combinedText);
  const { prose, entities } = await summariseEmail({
    subject: parsed.originatingSubject || msg.subject,
    bodyText: parsed.cleanBody,
  });
  // Internal-only or unresolved authors must not become a customer suggestion.
  const internalContactSender = isInternalEmail(parsed.senderEmail);
  const suggestedEmail = internalContactSender ? null : parsed.senderEmail;
  const suggestedName = suggestedEmail ? parsed.senderName : null;
  const suggestedPhone = suggestedEmail ? parsed.phone : null;

  return {
    title: parsed.originatingSubject || msg.subject,
    accountId: account.accountid,
    contactId: contact?.contactid ?? null,
    assetId: asset?.customerassetid ?? null,
    assetSerialNumber: asset?.cf_serialnumber ?? parsed.serialNumber,
    priority: "MEDIUM",
    category,
    description: entities ?? parsed.summary,
    assignedTo,
    matchedAccount: account.name,
    matchedContact: contact?.fullname ?? null,
    matchedAsset: asset?.cf_serialnumber ?? null,
    // Keep the email-derived candidate even after a CRM match: agents can
    // explicitly choose New Contact during review without retyping the signature.
    suggestedContact: !suggestedName && !suggestedEmail && !suggestedPhone
      ? null
      : {
          name: suggestedName ?? "",
          email: suggestedEmail,
          phone: suggestedPhone ?? null,
        },
    aiSummary: prose,
    usedFallback,
    parsed,
    account,
    contact,
    asset,
  };
}

// ---------------------------------------------------------------------------
// Main intake function
// ---------------------------------------------------------------------------

/**
 * Process a single inbound email message and auto-create a support case.
 *
 * Returns an IntakeResult describing what happened.
 * Never throws — errors are caught and returned as skipped with reason.
 */
export async function processInboundEmail(
  msg: InboundEmailMessage,
  reviewed?: InboundCaseReview,
): Promise<IntakeResult> {
  const base: IntakeResult = {
    emailId: msg.id,
    caseId: null,
    skipped: false,
    matchedAccount: null,
    matchedContact: null,
    matchedAsset: null,
  };

  try {
    // Deduplication guard
    if (isEmailProcessed(msg.id)) {
      return { ...base, skipped: true, skipReason: "already processed" };
    }

    const analysis = await analyzeInboundEmail(msg);
    const { parsed, account, contact, asset, usedFallback } = analysis;

    // Step 4 — Create or resume the case. sourceEmailKey is unique, so a
    // delegated attachment archival retry returns the same case instead of
    // creating a duplicate.
    const caseInput = {
      title: reviewed?.title ?? analysis.title,
      accountId: reviewed?.accountId ?? analysis.accountId,
      contactId: reviewed ? reviewed.contactId : analysis.contactId,
      assetId: reviewed ? reviewed.assetId : analysis.assetId,
      priority: reviewed?.priority ?? analysis.priority,
      category: reviewed?.category ?? analysis.category,
      // Keep the persisted description focused on structured key fields.
      // Latest thread updates are derived dynamically in the cockpit so the
      // one-time AI Summary remains stable as replies arrive.
      description: reviewed?.description ?? analysis.description,
      owner: reviewed?.owner,
      assignedTo: reviewed?.assignedTo ?? analysis.assignedTo,
      aiSummary: analysis.aiSummary,
      sourceEmailKey: msg.id,
      newContact: reviewed?.newContact,
      newAsset: reviewed?.newAsset,
    };
    const created = reviewed?.newContact || reviewed?.newAsset
      ? await insertCaseWithRecords(caseInput)
      : {
          case: await insertCase(caseInput),
          contact: null,
          asset: null,
        };
    const newCase = created.case;
    if (created.contact || created.asset) {
      void getCrmProvider()?.forceRefresh?.().catch(err => {
        logger.warn({ err }, "CRM cache refresh after atomic intake creation failed");
      });
    }

    // Step 5 — Add case log entries
    const nowIso = new Date().toISOString();

    // Log entry 1: provenance record (first line kept for dedup seeding on restart — see seedProcessedEmailIds)
    const systemNote = usedFallback
      ? ` No CRM match for "${parsed.senderName ?? parsed.senderEmail ?? "unknown sender"}" — please update the customer account.`
      : (parsed.isForward ? " Original sender extracted from forwarded email." : "");
    await insertCaseLog(newCase.id, {
      type: "system",
      actor: "System",
      timestamp: nowIso,
      description:
        `Auto-intake source email ID: ${msg.id}\n` +
        `Case auto-created from email by ${msg.from}.${systemNote}`,
    }, `${msg.id}:provenance`);

    // Log entry 2: one-line email summary for the case log
    const cleanSubject = parsed.originatingSubject.replace(/\.+$/, "");
    await insertCaseLog(newCase.id, {
      type: "email",
      actor: parsed.senderName ?? parsed.senderEmail ?? "Unknown Sender",
      timestamp: msg.receivedAt,
      description:
        `Inbound email from ${parsed.senderName ?? parsed.senderEmail ?? "unknown sender"}. Subject: ${cleanSubject}.`,
    }, `${msg.id}:inbound-summary`);

    // Step 5c — Attach the source email to the case so it appears in the
    // "Attach Email" tab with all file attachments listed.
    try {
      const attachedAt = new Date().toLocaleString("en-US", {
        month: "short", day: "numeric", year: "numeric",
        hour: "numeric", minute: "2-digit",
      });
      // Build an EmailMessage-compatible snapshot from the polled message data.
      // This is stored as JSONB and remains readable even if Graph later expires the message.
      // The scoped msg.id remains the deduplication/provenance key, while the
      // source Graph ID is the canonical identity exposed by the case.
      const sourceMessageId = msg.sourceGraphMessageId ?? msg.id;
      const snapshot = {
        id: sourceMessageId,
        from: msg.from,
        fromEmail: msg.fromEmail,
        direction: "inbound" as const,
        timestamp: attachedAt,
        subject: msg.subject,
        body: parsed.cleanBody,
        isRead: true,
        hasAttachment: msg.hasAttachments,
        attachments: msg.attachments.map(a => ({
          id: a.id,
          name: a.name,
          ...(a.sizeBytes !== undefined ? { sizeBytes: a.sizeBytes } : {}),
          ...(a.contentType !== undefined ? { contentType: a.contentType } : {}),
          source: "email" as const,
           emailId: sourceMessageId,
        })),
      };
      await upsertAttachment({
        caseId: newCase.id,
        graphMessageId: sourceMessageId,
        mailboxEmail: msg.mailboxEmail ?? getSupportMailboxEmail(),
        attachedBy: "System (auto-intake)",
        attachedAt,
        snapshot,
      });
      const archiveToken = msg.sourceAccessToken ?? await getGraphToken();
      if (archiveToken && msg.attachments.length > 0) {
        await archiveGraphEmailAttachments({
          caseId: newCase.id,
          graphMessageId: sourceMessageId,
          graphOwner: msg.sourceAccessToken
            ? "me"
            : `users/${encodeURIComponent(msg.mailboxEmail ?? getSupportMailboxEmail())}`,
          token: archiveToken,
          attachments: snapshot.attachments,
          throwOnFailure: Boolean(msg.sourceAccessToken),
        });
      } else if (msg.attachments.length > 0) {
        await Promise.all(snapshot.attachments.map(attachment => ensureEmailAttachmentRecord({
          caseId: newCase.id,
          graphMessageId: sourceMessageId,
          attachmentId: attachment.id,
          name: attachment.name,
          ...(attachment.sizeBytes !== undefined ? { sizeBytes: attachment.sizeBytes } : {}),
          contentType: attachment.contentType ?? "application/octet-stream",
        })));
      }
    } catch (attachErr) {
      if (msg.sourceAccessToken) throw attachErr;
      // Non-fatal — the case was already created; log and continue.
      logger.warn({ attachErr, caseId: newCase.id, emailId: msg.id },
        "email-case-intake: failed to attach email to case — case still created");
    }

    // Step 6 — Mark as processed
    markEmailProcessed(msg.id);

    logger.info({
      emailId: msg.id,
      caseId: newCase.id,
      account: account.name,
      contact: contact?.fullname ?? null,
      asset: asset?.cf_serialnumber ?? null,
      usedFallback,
    }, "email-case-intake: case created");

    return {
      emailId: msg.id,
      caseId: newCase.id,
      skipped: false,
      matchedAccount: account.name,
      matchedContact: created.contact?.name ?? contact?.fullname ?? null,
      matchedAsset: created.asset?.name ?? asset?.cf_serialnumber ?? null,
      contact: created.contact,
      asset: created.asset,
    };
  } catch (err) {
    logger.error({ err, emailId: msg.id }, "email-case-intake: unexpected error");
    return {
      ...base,
      skipped: true,
      skipReason: err instanceof Error ? err.message : String(err),
    };
  }
}
