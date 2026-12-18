/**
 * One-shot migration: create crm.techdesk_case and crm.techdesk_case_log
 * in the D365 Azure PostgreSQL database and seed them with the TechDesk
 * in-memory case store data.
 *
 * Run once from repo root:
 *   node scripts/migrate-techdesk-tables.mjs
 */

// pg lives in the pnpm store; path confirmed from workspace root
import pg from "./node_modules/.pnpm/pg@8.20.0/node_modules/pg/lib/index.js";

const { Pool } = pg;

// ---------------------------------------------------------------------------
// Connect to D365 CRM database (manual URL parsing — special-char passwords)
// ---------------------------------------------------------------------------
function parsePoolConfig(urlStr) {
  const protoEnd = urlStr.indexOf("://");
  const afterProto = urlStr.slice(protoEnd + 3);
  const lastAt = afterProto.lastIndexOf("@");
  const userInfo = afterProto.slice(0, lastAt);
  const hostPath = afterProto.slice(lastAt + 1);

  const colonInUser = userInfo.indexOf(":");
  const user = colonInUser >= 0 ? userInfo.slice(0, colonInUser) : userInfo;
  const password = colonInUser >= 0 ? userInfo.slice(colonInUser + 1) : "";

  const qIdx = hostPath.indexOf("?");
  const pathPart = qIdx >= 0 ? hostPath.slice(0, qIdx) : hostPath;

  const slashIdx = pathPart.indexOf("/");
  const hostPort = slashIdx >= 0 ? pathPart.slice(0, slashIdx) : pathPart;
  const database = slashIdx >= 0 ? pathPart.slice(slashIdx + 1) : "";

  const colonInHost = hostPort.lastIndexOf(":");
  const host = colonInHost >= 0 ? hostPort.slice(0, colonInHost) : hostPort;
  const port = colonInHost >= 0 ? parseInt(hostPort.slice(colonInHost + 1), 10) : 5432;

  return { host, port, database, user, password, ssl: { rejectUnauthorized: false } };
}

const connStr = process.env.D365CRM_DATABASE_URL;
if (!connStr) {
  console.error("❌  D365CRM_DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ ...parsePoolConfig(connStr), max: 2 });

// ---------------------------------------------------------------------------
// Seed data — all 8 cases + 22 log entries from mock-data.ts
// ---------------------------------------------------------------------------
const cases = [
  {
    id: "CASE-1042",
    title: "Machine not powering on after firmware update",
    account_id: "acct-001", contact_id: "cont-001", asset_id: "asset-001",
    priority: "CRITICAL", status: "In Progress",
    sla_seconds_remaining: 45 * 60,
    description: "Customer reports that the secondary processing unit stopped powering on following a firmware update pushed last Thursday. The unit emits a steady red light and a repeated beep code. Remote reset attempts have been unsuccessful.",
    category: "Hardware", owner: "J. Martinez", assigned_to: "J. Martinez",
    next_action_by: "2026-06-02T17:00",
    created_at: "Oct 24, 2023 09:12 AM", modified_at: "Oct 25, 2023 11:30 AM",
    ai_summary: "Customer reported a persistent red light on the secondary processing unit following a firmware update on Oct 22. Initial remote troubleshooting and email correspondence did not resolve the issue. Diagnostic logs indicate a potential power supply fault in the B-rail circuit. Awaiting physical inspection approval from the customer's IT director before dispatching a field engineer.",
    resolved_at: null, resolved_in_minutes: null,
  },
  {
    id: "CASE-1038",
    title: "Login error for all users after SSO migration",
    account_id: "acct-002", contact_id: "cont-002", asset_id: "asset-002",
    priority: "HIGH", status: "Waiting on Customer",
    sla_seconds_remaining: 3 * 3600 + 20 * 60,
    description: "Following the SSO migration completed on Oct 20, all Beta Systems users are unable to log in to the portal. Error message reads: 'Authentication token mismatch'. Beta Systems IT admin has not yet provided the updated IdP metadata required to complete the SAML configuration.",
    category: "Authentication", owner: "S. Nguyen", assigned_to: "S. Nguyen",
    next_action_by: "2026-06-03T09:00",
    created_at: "Oct 23, 2023 02:30 PM", modified_at: "Oct 24, 2023 10:15 AM",
    ai_summary: "All Beta Systems users are blocked from accessing the portal due to an SSO SAML configuration mismatch post-migration. The customer's IT team has been contacted twice for updated IdP metadata but has not responded. Case is currently blocked on customer action.",
    resolved_at: null, resolved_in_minutes: null,
  },
  {
    id: "CASE-1035",
    title: "Configuration drift causing intermittent 502 errors",
    account_id: "acct-003", contact_id: "cont-003", asset_id: "asset-003",
    priority: "MEDIUM", status: "In Progress",
    sla_seconds_remaining: 24 * 3600 + 4 * 3600,
    description: "CloudTech reports intermittent 502 Bad Gateway errors on their API gateway, occurring roughly every 2 hours. Errors correlate with a config deployment job that runs on a cron schedule. Root cause appears to be a race condition in the upstream balancer config reload.",
    category: "Network / Infrastructure", owner: "R. Okonkwo", assigned_to: "R. Okonkwo",
    next_action_by: "2026-06-03T12:00",
    created_at: "Oct 22, 2023 11:00 AM", modified_at: "Oct 24, 2023 09:45 AM",
    ai_summary: "Intermittent 502 errors on the CloudTech API gateway are caused by a race condition during config reload in the upstream load balancer. The issue is reproducible. A hotfix patch is being tested in staging and will be deployed pending CloudTech sign-off.",
    resolved_at: null, resolved_in_minutes: null,
  },
  {
    id: "CASE-1031",
    title: "Software installation blocked by group policy",
    account_id: "acct-004", contact_id: "cont-004", asset_id: "asset-004",
    priority: "MEDIUM", status: "Waiting on Internal",
    sla_seconds_remaining: 2 * 24 * 3600,
    description: "User R. Johnson is unable to install the DataSync agent due to a group policy restriction on DataFlow's managed endpoints. The internal security team needs to whitelist the installer signature before installation can proceed.",
    category: "Software", owner: "J. Martinez", assigned_to: "J. Martinez",
    next_action_by: "2026-06-04T10:00",
    created_at: "Oct 21, 2023 03:15 PM", modified_at: "Oct 23, 2023 02:00 PM",
    ai_summary: "Installation of the DataSync agent on DataFlow's managed fleet is blocked by a GPO restriction. A ticket has been raised with our internal security team to review the installer's code signature. Awaiting sign-off before a policy exception can be issued.",
    resolved_at: null, resolved_in_minutes: null,
  },
  {
    id: "CASE-1029",
    title: "Replacement parts request for failed PSU",
    account_id: "acct-005", contact_id: "cont-005", asset_id: "asset-005",
    priority: "LOW", status: "New/Unassigned",
    sla_seconds_remaining: 2 * 24 * 3600 + 6 * 3600,
    description: "EnergyPlus is requesting two replacement power supply units (PSU-2000W) for their server room. The units failed during a power surge event. Customer has on-site spares policy and needs parts shipped within 5 business days.",
    category: "Hardware", owner: "Unassigned", assigned_to: "Unassigned",
    next_action_by: "2026-06-05T17:00",
    created_at: "Oct 20, 2023 10:45 AM", modified_at: "Oct 20, 2023 10:45 AM",
    ai_summary: "Customer requests two replacement PSU-2000W units following a power surge event. No troubleshooting required — this is a parts fulfilment request. Case needs to be assigned to the hardware logistics team.",
    resolved_at: null, resolved_in_minutes: null,
  },
  {
    id: "CASE-1025",
    title: "Training request: Advanced reporting module",
    account_id: "acct-006", contact_id: "cont-006", asset_id: "asset-006",
    priority: "LOW", status: "Pending Resolution",
    sla_seconds_remaining: 4 * 24 * 3600 + 2 * 3600,
    description: "FusionWare's analytics team has requested a 2-hour walkthrough of the Advanced Reporting module. Session has been scheduled for Oct 30. Pre-work materials have been sent. Case will be closed upon session completion.",
    category: "Training", owner: "P. Adams", assigned_to: "P. Adams",
    next_action_by: "2026-06-06T14:00",
    created_at: "Oct 18, 2023 09:00 AM", modified_at: "Oct 24, 2023 04:00 PM",
    ai_summary: "Training session for FusionWare's analytics team is scheduled for Oct 30. Pre-work materials delivered. Case pending closure after session sign-off.",
    resolved_at: null, resolved_in_minutes: null,
  },
  {
    id: "CASE-1021",
    title: "Firmware update deployment for edge devices",
    account_id: "acct-007", contact_id: "cont-007", asset_id: "asset-007",
    priority: "LOW", status: "In Progress",
    sla_seconds_remaining: 5 * 24 * 3600 + 3600,
    description: "GlobalTech has 47 edge devices requiring firmware update to v4.2.1 to address a known CVE. A phased rollout is underway. 12 of 47 devices completed successfully. 3 devices are showing update failures and require manual intervention.",
    category: "Firmware", owner: "T. Osei", assigned_to: "T. Osei",
    next_action_by: "2026-06-07T11:00",
    created_at: "Oct 17, 2023 01:00 PM", modified_at: "Oct 24, 2023 03:30 PM",
    ai_summary: "Firmware rollout to GlobalTech's 47 edge devices is 25% complete. 3 devices are failing update with error code E-FWUP-12 (storage validation failure). Manual intervention required on those 3 units before phase 2 can continue.",
    resolved_at: null, resolved_in_minutes: null,
  },
  {
    id: "CASE-1018",
    title: "General query: Billing cycle clarification",
    account_id: "acct-008", contact_id: "cont-008", asset_id: null,
    priority: "LOW", status: "Closed",
    sla_seconds_remaining: 6 * 24 * 3600,
    description: "Customer D. Okafor requested clarification on the billing cycle change communicated in the Oct newsletter. Specifically asked about the pro-rated charge for the partial month. Resolved via email with a billing breakdown attached.",
    category: "Billing", owner: "J. Martinez", assigned_to: "J. Martinez",
    next_action_by: "2026-06-08T09:00",
    created_at: "Oct 15, 2023 11:30 AM", modified_at: "Oct 16, 2023 02:00 PM",
    ai_summary: "Customer requested a breakdown of the pro-rated billing charge following the billing cycle change. Resolved via email with a detailed billing statement. Customer confirmed resolution.",
    resolved_at: "Oct 16, 2023 02:00 PM", resolved_in_minutes: 1470,
  },
];

const logs = [
  // CASE-1042
  { id: "CASE-1042-l1", case_id: "CASE-1042", type: "call",          actor: "J. Martinez", timestamp: "Today 10:15 AM",     description: "Customer called to follow up on status. Advised that we are awaiting approval to dispatch field engineer." },
  { id: "CASE-1042-l2", case_id: "CASE-1042", type: "email",         actor: "System",       timestamp: "Today 09:02 AM",     description: "Customer replied with diagnostic logs attached. Logs forwarded to hardware team." },
  { id: "CASE-1042-l3", case_id: "CASE-1042", type: "status_change", actor: "System",       timestamp: "Yesterday 4:20 PM", description: "Priority escalated to CRITICAL based on SLA risk threshold breach." },
  { id: "CASE-1042-l4", case_id: "CASE-1042", type: "note",          actor: "J. Martinez", timestamp: "Yesterday 2:05 PM", description: "Reviewed diagnostic output — B-rail voltage reading is below spec. Flagged for hardware replacement." },
  { id: "CASE-1042-l5", case_id: "CASE-1042", type: "created",       actor: "System",       timestamp: "Oct 24 09:12 AM",   description: "Case created via email intake from jsmith@acmecorp.com." },
  // CASE-1038
  { id: "CASE-1038-l1", case_id: "CASE-1038", type: "email",         actor: "S. Nguyen",   timestamp: "Today 08:45 AM",    description: "Sent follow-up email to A. Patel requesting IdP metadata. Second reminder sent." },
  { id: "CASE-1038-l2", case_id: "CASE-1038", type: "note",          actor: "S. Nguyen",   timestamp: "Yesterday 3:00 PM", description: "SAML config reviewed — our side is correct. Blockage is on customer's IdP metadata not being updated post-migration." },
  { id: "CASE-1038-l3", case_id: "CASE-1038", type: "created",       actor: "System",       timestamp: "Oct 23 02:30 PM",   description: "Case created via phone intake." },
  // CASE-1035
  { id: "CASE-1035-l1", case_id: "CASE-1035", type: "note",          actor: "R. Okonkwo",  timestamp: "Today 11:30 AM",    description: "Hotfix patch deployed to staging. Running soak test — no 502s in the last 90 minutes." },
  { id: "CASE-1035-l2", case_id: "CASE-1035", type: "status_change", actor: "System",       timestamp: "Yesterday 5:00 PM", description: "Status changed to In Progress after root cause confirmed." },
  { id: "CASE-1035-l3", case_id: "CASE-1035", type: "created",       actor: "System",       timestamp: "Oct 22 11:00 AM",   description: "Case opened via monitoring alert." },
  // CASE-1031
  { id: "CASE-1031-l1", case_id: "CASE-1031", type: "note",          actor: "J. Martinez", timestamp: "Yesterday 1:00 PM", description: "Internal security ticket #SEC-4421 raised. Awaiting review — ETA 2 business days." },
  { id: "CASE-1031-l2", case_id: "CASE-1031", type: "created",       actor: "System",       timestamp: "Oct 21 03:15 PM",   description: "Case created via support portal." },
  // CASE-1029
  { id: "CASE-1029-l1", case_id: "CASE-1029", type: "created",       actor: "System",       timestamp: "Oct 20 10:45 AM",   description: "Case created via email. Awaiting assignment." },
  // CASE-1025
  { id: "CASE-1025-l1", case_id: "CASE-1025", type: "email",         actor: "P. Adams",    timestamp: "Oct 24 04:00 PM",   description: "Pre-work materials and calendar invite sent to L. Chen and 3 team members." },
  { id: "CASE-1025-l2", case_id: "CASE-1025", type: "created",       actor: "System",       timestamp: "Oct 18 09:00 AM",   description: "Training request submitted via customer success portal." },
  // CASE-1021
  { id: "CASE-1021-l1", case_id: "CASE-1021", type: "note",          actor: "T. Osei",     timestamp: "Oct 24 03:30 PM",   description: "Devices GT-E-031, GT-E-038, GT-E-044 failing with E-FWUP-12. Requesting remote console access." },
  { id: "CASE-1021-l2", case_id: "CASE-1021", type: "status_change", actor: "System",       timestamp: "Oct 22 09:00 AM",   description: "Phase 1 rollout started. 12/47 devices completed." },
  { id: "CASE-1021-l3", case_id: "CASE-1021", type: "created",       actor: "System",       timestamp: "Oct 17 01:00 PM",   description: "Case created for CVE remediation rollout tracking." },
  // CASE-1018
  { id: "CASE-1018-l1", case_id: "CASE-1018", type: "status_change", actor: "J. Martinez", timestamp: "Oct 16 02:00 PM",   description: "Case closed. Customer confirmed resolution via email reply." },
  { id: "CASE-1018-l2", case_id: "CASE-1018", type: "email",         actor: "J. Martinez", timestamp: "Oct 15 04:30 PM",   description: "Sent billing breakdown PDF to D. Okafor with pro-rated calculation explained." },
  { id: "CASE-1018-l3", case_id: "CASE-1018", type: "created",       actor: "System",       timestamp: "Oct 15 11:30 AM",   description: "Case created via email." },
];

// ---------------------------------------------------------------------------
// Run migration
// ---------------------------------------------------------------------------
const client = await pool.connect();
try {
  await client.query("BEGIN");

  // 1. Create tables
  console.log("→ Creating crm.techdesk_case ...");
  await client.query(`
    CREATE TABLE IF NOT EXISTS crm.techdesk_case (
      id                    varchar(50)  PRIMARY KEY,
      title                 text         NOT NULL,
      account_id            text,
      contact_id            text,
      asset_id              text,
      priority              text,
      status                text,
      sla_seconds_remaining integer,
      description           text,
      category              text,
      owner                 text,
      assigned_to           text,
      next_action_by        text,
      created_at            text,
      modified_at           text,
      ai_summary            text,
      resolved_at           text,
      resolved_in_minutes   integer
    )
  `);

  console.log("→ Creating crm.techdesk_case_log ...");
  await client.query(`
    CREATE TABLE IF NOT EXISTS crm.techdesk_case_log (
      id          varchar(100) PRIMARY KEY,
      case_id     varchar(50)  NOT NULL REFERENCES crm.techdesk_case(id) ON DELETE CASCADE,
      type        text,
      actor       text,
      timestamp   text,
      description text
    )
  `);

  // 2. Insert cases
  console.log(`→ Inserting ${cases.length} cases ...`);
  for (const c of cases) {
    await client.query(
      `INSERT INTO crm.techdesk_case
         (id, title, account_id, contact_id, asset_id, priority, status,
          sla_seconds_remaining, description, category, owner, assigned_to,
          next_action_by, created_at, modified_at, ai_summary,
          resolved_at, resolved_in_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (id) DO NOTHING`,
      [
        c.id, c.title, c.account_id, c.contact_id, c.asset_id,
        c.priority, c.status, c.sla_seconds_remaining, c.description,
        c.category, c.owner, c.assigned_to, c.next_action_by,
        c.created_at, c.modified_at, c.ai_summary,
        c.resolved_at, c.resolved_in_minutes,
      ]
    );
  }

  // 3. Insert log entries
  console.log(`→ Inserting ${logs.length} log entries ...`);
  for (const l of logs) {
    await client.query(
      `INSERT INTO crm.techdesk_case_log (id, case_id, type, actor, timestamp, description)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO NOTHING`,
      [l.id, l.case_id, l.type, l.actor, l.timestamp, l.description]
    );
  }

  await client.query("COMMIT");
  console.log("✅  Migration complete.");

  // 4. Verify
  const caseCount = await pool.query("SELECT count(*) FROM crm.techdesk_case");
  const logCount  = await pool.query("SELECT count(*) FROM crm.techdesk_case_log");
  console.log(`   techdesk_case:     ${caseCount.rows[0].count} rows`);
  console.log(`   techdesk_case_log: ${logCount.rows[0].count} rows`);
} catch (err) {
  await client.query("ROLLBACK");
  console.error("❌  Migration failed — rolled back:", err.message);
  process.exit(1);
} finally {
  client.release();
  await pool.end();
}
