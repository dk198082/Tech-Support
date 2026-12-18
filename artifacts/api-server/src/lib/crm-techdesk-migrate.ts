/**
 * Idempotent migration for the Tech Desk application tables.
 *
 * Creates `crm.techdesk_case` and `crm.techdesk_case_log` if they do not
 * exist. Safe to run on every startup — CREATE TABLE IF NOT EXISTS is a no-op
 * when the tables are already present (as they are in the production D365CRM
 * database).
 *
 * Schema:
 *   crm.techdesk_case       — 18-column app-specific case table
 *   crm.techdesk_case_log   — 6-column activity log linked to cases
 *
 * Both tables sit in the `crm` schema alongside the native Dynamics tables
 * (account, contact, customerasset, etc.). No FKs are added to avoid
 * migration ordering issues across environments.
 */

import { getD365CrmPool } from "./d365crm-db.js";
import { logger } from "./logger.js";

const MIGRATION_SQL = `
  CREATE TABLE IF NOT EXISTS crm.techdesk_contact (
    id         TEXT        PRIMARY KEY DEFAULT ('td-contact-' || gen_random_uuid()::TEXT),
    account_id TEXT        NOT NULL,
    name       TEXT        NOT NULL,
    phone      TEXT        NOT NULL DEFAULT 'N/A',
    email      TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS techdesk_contact_account_id_idx
    ON crm.techdesk_contact (account_id);

  CREATE TABLE IF NOT EXISTS crm.techdesk_asset (
    id            TEXT        PRIMARY KEY DEFAULT ('td-asset-' || gen_random_uuid()::TEXT),
    account_id    TEXT        NOT NULL,
    name          TEXT        NOT NULL,
    serial_number TEXT        NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS techdesk_asset_account_id_idx
    ON crm.techdesk_asset (account_id);

  CREATE TABLE IF NOT EXISTS crm.techdesk_crm_assignment (
    kind TEXT NOT NULL CHECK (kind IN ('contact', 'asset')),
    record_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (kind, record_id)
  );
  CREATE TABLE IF NOT EXISTS crm.techdesk_crm_assignment_history (
    id BIGSERIAL PRIMARY KEY,
    kind TEXT NOT NULL,
    record_id TEXT NOT NULL,
    from_account_id TEXT NOT NULL,
    to_account_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS crm.techdesk_case (
    id                    TEXT        PRIMARY KEY,
    title                 TEXT        NOT NULL,
    account_id            TEXT        NOT NULL,
    contact_id            TEXT        NOT NULL,
    asset_id              TEXT,
    priority              TEXT        NOT NULL DEFAULT 'MEDIUM',
    status                TEXT        NOT NULL DEFAULT 'New/Unassigned',
    sla_seconds_remaining INTEGER     NOT NULL DEFAULT 0,
    description           TEXT        NOT NULL DEFAULT '',
    category              TEXT        NOT NULL DEFAULT '',
    owner                 TEXT        NOT NULL DEFAULT '',
    assigned_to           TEXT        NOT NULL DEFAULT '',
    next_action_by        TEXT,
    created_at            TEXT        NOT NULL,
    modified_at           TEXT        NOT NULL,
    ai_summary            TEXT,
    ai_summary_is_manual  BOOLEAN     NOT NULL DEFAULT FALSE,
    latest_update         TEXT,
    latest_update_is_manual BOOLEAN   NOT NULL DEFAULT FALSE,
    latest_update_email_id TEXT,
    latest_update_email_at TEXT,
    resolved_at           TEXT,
    resolved_in_minutes   INTEGER,
    resolution_data      JSONB,
    source_email_key      TEXT UNIQUE
  );

  UPDATE crm.techdesk_case
  SET status = 'In Progress',
      modified_at = (NOW() AT TIME ZONE 'UTC')::TEXT
  WHERE status IN ('Waiting on Customer', 'Waiting on Internal');

  CREATE TABLE IF NOT EXISTS crm.techdesk_case_log (
    id          TEXT        PRIMARY KEY,
    case_id     TEXT        NOT NULL,
    type        TEXT        NOT NULL,
    actor       TEXT        NOT NULL DEFAULT '',
    timestamp   TEXT        NOT NULL,
    description TEXT        NOT NULL DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS techdesk_case_log_case_id_idx
    ON crm.techdesk_case_log (case_id);

  CREATE TABLE IF NOT EXISTS crm.techdesk_case_email_attachments (
    id               TEXT        PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
    case_id          TEXT        NOT NULL,
    graph_message_id TEXT        NOT NULL,
    mailbox_email    TEXT        NOT NULL,
    attached_by      TEXT        NOT NULL DEFAULT '',
    attached_at      TEXT        NOT NULL,
    message_snapshot JSONB,
    CONSTRAINT uq_case_email_attachment UNIQUE (case_id, graph_message_id)
  );

  CREATE INDEX IF NOT EXISTS techdesk_case_email_attachments_case_id_idx
    ON crm.techdesk_case_email_attachments (case_id);

  CREATE TABLE IF NOT EXISTS crm.techdesk_case_email_attachment_files (
    id                  TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
    case_id             TEXT NOT NULL,
    graph_message_id    TEXT NOT NULL,
    attachment_id       TEXT NOT NULL,
    object_path         TEXT UNIQUE,
    name                TEXT NOT NULL,
    size_bytes          BIGINT,
    content_type        TEXT NOT NULL DEFAULT 'application/octet-stream',
    status              TEXT NOT NULL DEFAULT 'recoverable'
      CHECK (status IN ('available', 'recoverable', 'unavailable')),
    recovery_attempts   INTEGER NOT NULL DEFAULT 0,
    last_recovery_error TEXT,
    archived_at         TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (case_id, graph_message_id, attachment_id)
  );

  CREATE INDEX IF NOT EXISTS techdesk_case_email_attachment_files_case_idx
    ON crm.techdesk_case_email_attachment_files (case_id, graph_message_id);

  CREATE TABLE IF NOT EXISTS crm.techdesk_case_file_attachments (
    id           TEXT        PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
    case_id      TEXT        NOT NULL,
    object_path  TEXT        NOT NULL UNIQUE,
    name         TEXT        NOT NULL,
    size_bytes   BIGINT      NOT NULL,
    content_type TEXT        NOT NULL DEFAULT 'application/octet-stream',
    uploaded_by  TEXT        NOT NULL DEFAULT '',
    uploaded_at  TEXT        NOT NULL,
    status       TEXT        NOT NULL DEFAULT 'pending'
  );

  CREATE INDEX IF NOT EXISTS techdesk_case_file_attachments_case_id_idx
    ON crm.techdesk_case_file_attachments (case_id, uploaded_at DESC);

  CREATE TABLE IF NOT EXISTS crm.techdesk_case_teams_thread (
    id         TEXT        NOT NULL,
    case_id    TEXT        NOT NULL,
    chat_id    TEXT        NOT NULL,
    label      TEXT        NOT NULL,
    is_legacy  BOOLEAN     NOT NULL DEFAULT FALSE,
    created_at TEXT        NOT NULL,
    updated_at TEXT        NOT NULL,
    PRIMARY KEY (case_id, id),
    CONSTRAINT techdesk_case_teams_thread_chat_unique UNIQUE (chat_id)
  );

  CREATE INDEX IF NOT EXISTS techdesk_case_teams_thread_case_id_idx
    ON crm.techdesk_case_teams_thread (case_id, updated_at DESC);

  -- Add message_snapshot column to pre-existing tables that lack it.
  -- CREATE TABLE ... IF NOT EXISTS is idempotent but won't add new columns to existing tables.
  ALTER TABLE crm.techdesk_case_email_attachments
    ADD COLUMN IF NOT EXISTS message_snapshot JSONB;

  -- Allow contact_id to be NULL so auto-intake cases can be created when
  -- no matching CRM contact is found (fallback account flow).
  ALTER TABLE crm.techdesk_case ALTER COLUMN contact_id DROP NOT NULL;

  -- Add latest_update column to store LLM-generated status summary of the
  -- most recent email in the thread.  Populated by the backfill on startup
  -- and refreshed in the background whenever a new email is viewed.
  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS latest_update TEXT;

  -- Preserve agent-edited latest updates until a newer email is summarised.
  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS latest_update_is_manual BOOLEAN NOT NULL DEFAULT FALSE;

  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS latest_update_email_id TEXT;

  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS latest_update_email_at TEXT;

  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS ai_summary_is_manual BOOLEAN NOT NULL DEFAULT FALSE;

  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS source_email_key TEXT;

  -- Store the agent-confirmed resolution separately from the legacy MTTR fields.
  -- Nullable so existing cases and callers remain untouched.
  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS resolution_data JSONB;
  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS resolution_auto_close_at TIMESTAMPTZ;
  UPDATE crm.techdesk_case
     SET resolution_auto_close_at = NOW() + INTERVAL '7 days'
   WHERE status = 'Pending Resolution'
     AND resolution_data->>'type' = 'no_response'
     AND resolution_auto_close_at IS NULL;

  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS resolution_draft JSONB;

  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS recommended_next_step JSONB;

  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS resolution_email_status TEXT
      CHECK (resolution_email_status IN ('claimed', 'sent', 'failed', 'unknown'));
  -- ADD COLUMN IF NOT EXISTS leaves an earlier CHECK untouched. Replace it
  -- so existing databases accept the retryable 'failed' delivery state.
  ALTER TABLE crm.techdesk_case
    DROP CONSTRAINT IF EXISTS techdesk_case_resolution_email_status_check;
  ALTER TABLE crm.techdesk_case
    ADD CONSTRAINT techdesk_case_resolution_email_status_check
      CHECK (resolution_email_status IN ('claimed', 'sent', 'failed', 'unknown'));
  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS resolution_email_hash TEXT;
  ALTER TABLE crm.techdesk_case
    ADD COLUMN IF NOT EXISTS resolution_email_error TEXT;

  CREATE UNIQUE INDEX IF NOT EXISTS techdesk_case_source_email_key_idx
    ON crm.techdesk_case (source_email_key)
    WHERE source_email_key IS NOT NULL;

  -- Record SHA-256 integrity digests on case and email attachment records.
  ALTER TABLE crm.techdesk_case_file_attachments
    ADD COLUMN IF NOT EXISTS sha256 TEXT;

  ALTER TABLE crm.techdesk_case_email_attachment_files
    ADD COLUMN IF NOT EXISTS sha256 TEXT;

  -- Knowledge Base articles stored in Azure PostgreSQL so saving resolved
  -- cases never depends on custom SharePoint list columns.
  CREATE TABLE IF NOT EXISTS crm.techdesk_kb_articles (
    id         TEXT        PRIMARY KEY,
    case_id    TEXT        NOT NULL DEFAULT '',
    case_title TEXT        NOT NULL,
    root_cause TEXT        NOT NULL DEFAULT '',
    category   TEXT        NOT NULL DEFAULT '',
    summary    TEXT        NOT NULL DEFAULT '',
    steps      JSONB       NOT NULL DEFAULT '[]'::jsonb,
    created_by TEXT        NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS techdesk_kb_articles_case_id_idx
    ON crm.techdesk_kb_articles (case_id);

  CREATE INDEX IF NOT EXISTS techdesk_kb_articles_created_at_idx
    ON crm.techdesk_kb_articles (created_at DESC);

  -- Unified flat file-attachment pointer table backing cases, KB articles,
  -- archived email attachments, and signature images. storage_key is indexed
  -- (not UNIQUE) so zero-copy KB promotion can share an existing blob key.
  CREATE TABLE IF NOT EXISTS crm.techdesk_file_attachments (
    id                TEXT        PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
    entity_type       TEXT        NOT NULL
      CHECK (entity_type IN ('case', 'kb_article', 'email_attachment', 'signature_image')),
    entity_id         TEXT        NOT NULL,
    storage_key       TEXT        NOT NULL,
    original_filename TEXT        NOT NULL,
    content_type      TEXT        NOT NULL DEFAULT 'application/octet-stream',
    size_bytes        BIGINT      NOT NULL DEFAULT 0,
    sha256            TEXT,
    uploaded_by       TEXT        NOT NULL DEFAULT '',
    uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status            TEXT        NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'ready', 'archived')),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS techdesk_file_attachments_entity_idx
    ON crm.techdesk_file_attachments (entity_type, entity_id, uploaded_at DESC);

  CREATE INDEX IF NOT EXISTS techdesk_file_attachments_storage_key_idx
    ON crm.techdesk_file_attachments (storage_key);
`;

/**
 * Run the idempotent migration.
 * Returns true if the migration ran (pool available), false if skipped (pool unavailable).
 */
export async function runTechDeskMigration(): Promise<boolean> {
  const pool = getD365CrmPool();
  if (!pool) {
    logger.info("D365CRM pool unavailable — skipping techdesk table migration");
    return false;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(MIGRATION_SQL);
    await client.query("COMMIT");
    logger.info("TechDesk contact, asset, case, and case log tables ensured");
    return true;
  } catch (err) {
    await client.query("ROLLBACK");
    logger.error({ err }, "techdesk table migration failed — case endpoints may be unavailable");
    return false;
  } finally {
    client.release();
  }
}
