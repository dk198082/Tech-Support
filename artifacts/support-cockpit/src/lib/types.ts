export type Priority = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
export type Status =
  | "New/Unassigned"
  | "In Progress"
  | "Solution Identified"
  | "Pending Resolution"
  | "Closed";

export interface ResolutionStep {
  id: string;
  text: string;
}

export type ResolutionType = "confirmed" | "no_response";
export type RootCause = "Hardware" | "Software" | "Configuration" | "User Error" | "Unknown";

export interface ResolutionData {
  type: ResolutionType;
  rootCause: RootCause;
  summary: string;
  steps: ResolutionStep[];
  saveToKB: boolean;
  sendEmail: boolean;
  confirmedAt: string;
}

export interface ResolutionDraft {
  summary: string;
  steps: string[];
  revision: number;
  unavailableSources?: string[];
}

export interface KBEntry {
  id: string;
  caseId: string;
  caseTitle: string;
  rootCause: RootCause;
  category: string;
  summary: string;
  steps: ResolutionStep[];
  createdAt: string;
}

export interface KnowledgeBaseEmailAttachment {
  documentId: string;
  name: string;
}

export interface LogEntry {
  id: string;
  type: "note" | "call" | "email" | "system" | "status_change" | "created";
  actor: string;
  timestamp: string;
  description: string;
  /** ID of the related email message — when present a "View email" link is shown. */
  emailId?: string;
}

export interface TeamsMessage {
  id: string;
  from: string;
  role: string;
  direction: "inbound" | "outbound";
  timestamp: string;
  body: string;
}

export interface InternalDependency {
  dept: string;
  loggedAt: string;
}

export interface EmailMessage {
  caseHistorySaved?: boolean;
  id: string;
  from: string;
  fromEmail: string;
  direction: "inbound" | "outbound";
  timestamp: string;
  subject: string;
  body: string;
  isRead: boolean;
  hasAttachment?: boolean;
  attachments?: EmailAttachment[];
  /** Original message routing metadata, used to prepare Reply All drafts. */
  toRecipients?: EmailRecipient[];
  ccRecipients?: EmailRecipient[];
  /** "tagged" = arrived via [CASE-ID] subject convention; "attached" = manually linked from inbox */
  source?: "tagged" | "attached";
}

export interface EmailRecipient {
  address: string;
  name?: string;
}

export interface EmailAttachment {
  id: string;
  name: string;
  sizeBytes?: number;
  contentType?: string;
  source: "email" | "upload";
  emailId?: string;
  /** Server-owned durability state for attachments originating in Microsoft 365. */
  availability?: "available" | "recoverable" | "unavailable";
}

export type EmailComposeAction = "reply" | "replyAll" | "forward";

export interface EmailComposeDraft {
  requestId: number;
  caseId: string;
  action: EmailComposeAction;
  message: EmailMessage;
  thread: EmailMessage[];
}

/**
 * CRM-owned reference entities (system of record: CRM).
 * The cockpit only reads these — see documents/data-model.md.
 */
export interface CrmAccount {
  id: string;
  name: string;
  accountNumberUs?: string;
  accountNumberUk?: string;
}

export interface CrmContact {
  id: string;
  accountId: string;
  name: string;
  phone: string;
  email?: string;
}

export interface CrmAsset {
  id: string;
  accountId: string;
  name: string;
  serialNumber: string;
  modelNumber?: string;
  /** Canonical CRM service-location record ID. */
  serviceLocationId?: string;
}

export interface CrmServiceLocation {
  id: string;
  accountId: string;
  name: string;
  serviceLocId?: string | null;
  addressName?: string | null;
  street1?: string | null;
  street2?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  country?: string | null;
  specialInstructions?: string | null;
  serviceContactId?: string | null;
  /** 0 = Active, 1 = Inactive */
  statecode?: number | null;
}

/**
 * The stored shape of a case: CRM entities are referenced by ID,
 * never denormalized as flat text.
 */
export interface CaseRecord {
  id: string;
  title: string;
  accountId: string;
  contactId: string | null;
  /** Optional — not every case concerns a customer asset. */
  assetId: string | null;
  priority: Priority;
  status: Status;
  slaSecondsRemaining: number;
  description: string;
  category: string;
  owner: string;
  assignedTo: string;
  nextActionBy: string;
  createdAt: string;
  modifiedAt: string;
  aiSummary: string;
  /** LLM-generated status summary of the most recent email — may be absent for older cases. */
  latestUpdate?: string;
  /** True when an agent has manually saved the latest update. */
  latestUpdateIsManual?: boolean;
  /** ID of the email represented by the saved latest update. */
  latestUpdateEmailId?: string;
  /** Activity log — populated on demand via GET /api/cases/:id/log. */
  log?: LogEntry[];
  /**
   * Text timestamp set the first time the case reaches "Solution Identified".
   * Format: "Mon DD, YYYY HH12:MI AM". Absent for cases that haven't reached that stage.
   */
  solutionIdentifiedAt?: string;
  /**
   * Text timestamp set when the case was resolved (moved to Closed).
   * Format: "Mon DD, YYYY HH12:MI AM". Absent for open cases.
   */
  resolvedAt?: string;
  /** Agent-confirmed resolution, persisted by the case API. */
  resolutionData?: ResolutionData | null;
  resolutionDraft?: ResolutionDraft | null;
}

/** The CRM reference triple stored on a case — what the CRM pickers update. */
export interface CrmRefs {
  accountId: string;
  contactId: string | null;
  assetId: string | null;
}

/** Per-case edits to free-text / picker fields managed outside the CRM. */
export interface CaseFieldEdits {
  owner?: string;
  assignedTo?: string;
  category?: string;
  nextActionBy?: string;
  aiSummary?: string;
  latestUpdate?: string;
  /** Local companion value used to prevent re-summarising the same email after a manual save. */
  latestUpdateSourceEmailId?: string;
  /**
   * True when the agent has manually overridden the auto-calculated Next Action By.
   * While true, stage transitions will not overwrite the value.
   */
  nextActionByIsManual?: boolean;
}

/**
 * A case with its CRM references resolved to display data via the
 * CRM lookup layer (see lib/crm.ts). This is what the UI consumes.
 */
export interface Case extends CaseRecord {
  customer: string;
  contact: string;
  phone: string;
  asset: string;
  serialNumber: string;
}
