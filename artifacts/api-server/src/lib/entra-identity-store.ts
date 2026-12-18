import { pool } from "@workspace/db";

/**
 * Provision the core TechDesk auth/session tables (users, techdesk_sessions,
 * and entra_identities) idempotently in the active schema at server startup.
 */
export async function ensureEntraIdentitiesTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      email varchar UNIQUE,
      first_name varchar,
      last_name varchar,
      profile_image_url varchar,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS techdesk_sessions (
      sid varchar PRIMARY KEY,
      sess jsonb NOT NULL,
      expire timestamp NOT NULL
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS "IDX_techdesk_session_expire"
    ON techdesk_sessions (expire)
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS entra_identities (
      tenant_id varchar NOT NULL,
      object_id varchar NOT NULL,
      user_id varchar NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (tenant_id, object_id)
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS entra_identities_user_id_idx
    ON entra_identities (user_id)
  `);
}
