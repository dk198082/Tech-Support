/**
 * Idempotent one-time migration script: provisions TechDesk auth, token,
 * quick-step, and email-workspace tables in Azure PostgreSQL (AZURE_PG_SCHEMA)
 * and copies existing rows from Replit's local PostgreSQL (DATABASE_URL) using
 * ON CONFLICT DO NOTHING / DO UPDATE so re-running is always safe.
 *
 * Existing non-TechDesk tables in the shared Azure schema (such as crm.sessions)
 * are never touched; TechDesk sessions are stored in techdesk_sessions.
 */
import pg from "pg";
import { activeSchema, isAzurePostgresActive, pool as azurePool } from "@workspace/db";
import { ensureEntraIdentitiesTable } from "../lib/entra-identity-store.js";
import { ensureMicrosoftTokensTable } from "../lib/microsoft-auth.js";
import { ensureQuickStepShortcutsTable } from "../lib/quick-steps-store.js";
import { ensureEmailWorkspaceSchema } from "../lib/email-workspace-store.js";

async function main() {
  if (!isAzurePostgresActive) {
    throw new Error("AZURE_PG_* secrets are not configured — refusing to migrate.");
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set — no local source database to migrate from.");
  }

  console.log(`Provisioning TechDesk tables in Azure PostgreSQL schema "${activeSchema}"...`);
  await ensureEntraIdentitiesTable();
  await ensureMicrosoftTokensTable();
  await ensureQuickStepShortcutsTable();
  await ensureEmailWorkspaceSchema();

  const localClient = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await localClient.connect();

  try {
    // 1. users
    const users = await localClient.query(
      "SELECT id, email, first_name, last_name, profile_image_url, created_at, updated_at FROM public.users",
    );
    for (const r of users.rows) {
      await azurePool.query(
        `INSERT INTO users (id, email, first_name, last_name, profile_image_url, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [r.id, r.email, r.first_name, r.last_name, r.profile_image_url, r.created_at, r.updated_at],
      );
    }

    // 2. sessions -> techdesk_sessions
    const sessions = await localClient.query(
      "SELECT sid, sess, expire FROM public.sessions",
    );
    for (const r of sessions.rows) {
      await azurePool.query(
        `INSERT INTO techdesk_sessions (sid, sess, expire)
         VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (sid) DO NOTHING`,
        [r.sid, JSON.stringify(r.sess), r.expire],
      );
    }

    // 3. entra_identities
    const entra = await localClient.query(
      "SELECT tenant_id, object_id, user_id, created_at, updated_at FROM public.entra_identities",
    );
    for (const r of entra.rows) {
      await azurePool.query(
        `INSERT INTO entra_identities (tenant_id, object_id, user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, object_id) DO NOTHING`,
        [r.tenant_id, r.object_id, r.user_id, r.created_at, r.updated_at],
      );
    }

    // 4. microsoft_tokens
    const msTokens = await localClient.query(
      "SELECT agent_id, access_token_enc, refresh_token_enc, expires_at, email, display_name, created_at, updated_at FROM public.microsoft_tokens",
    );
    for (const r of msTokens.rows) {
      await azurePool.query(
        `INSERT INTO microsoft_tokens (agent_id, access_token_enc, refresh_token_enc, expires_at, email, display_name, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (agent_id) DO NOTHING`,
        [r.agent_id, r.access_token_enc, r.refresh_token_enc, r.expires_at, r.email, r.display_name, r.created_at, r.updated_at],
      );
    }

    // 5. quick_step_preferences
    const qsPrefs = await localClient.query(
      "SELECT owner_user_id, initialized_at FROM public.quick_step_preferences",
    );
    for (const r of qsPrefs.rows) {
      await azurePool.query(
        `INSERT INTO quick_step_preferences (owner_user_id, initialized_at)
         VALUES ($1, $2)
         ON CONFLICT (owner_user_id) DO NOTHING`,
        [r.owner_user_id, r.initialized_at],
      );
    }

    // 6. quick_steps
    const qs = await localClient.query(
      "SELECT id, owner_user_id, name, shortcut, enabled, position, action, created_at, updated_at FROM public.quick_steps",
    );
    for (const r of qs.rows) {
      await azurePool.query(
        `INSERT INTO quick_steps (id, owner_user_id, name, shortcut, enabled, position, action, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        [r.id, r.owner_user_id, r.name, r.shortcut, r.enabled, r.position, JSON.stringify(r.action), r.created_at, r.updated_at],
      );
    }

    // 7. email_workspace_preferences
    const ewPrefs = await localClient.query(
      "SELECT user_id, mode, mailbox_email, preferences FROM public.email_workspace_preferences",
    );
    for (const r of ewPrefs.rows) {
      await azurePool.query(
        `INSERT INTO email_workspace_preferences (user_id, mode, mailbox_email, preferences)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (user_id, mode, mailbox_email) DO NOTHING`,
        [r.user_id, r.mode, r.mailbox_email, JSON.stringify(r.preferences)],
      );
    }

    // 8. email_workspace_signatures
    const ewSigs = await localClient.query(
      "SELECT id, user_id, mode, mailbox_email, name, html, plain_text, revision FROM public.email_workspace_signatures",
    );
    for (const r of ewSigs.rows) {
      await azurePool.query(
        `INSERT INTO email_workspace_signatures (id, user_id, mode, mailbox_email, name, html, plain_text, revision)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [r.id, r.user_id, r.mode, r.mailbox_email, r.name, r.html, r.plain_text, r.revision],
      );
    }

    // 9. email_workspace_drafts
    const ewDrafts = await localClient.query(
      "SELECT id, user_id, mode, mailbox_email, context_key, graph_id, graph_etag, status, revision, metadata, pending_metadata, preparation, updated_at FROM public.email_workspace_drafts",
    );
    for (const r of ewDrafts.rows) {
      await azurePool.query(
        `INSERT INTO email_workspace_drafts (id, user_id, mode, mailbox_email, context_key, graph_id, graph_etag, status, revision, metadata, pending_metadata, preparation, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13)
         ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.user_id, r.mode, r.mailbox_email, r.context_key, r.graph_id, r.graph_etag,
          r.status, r.revision, JSON.stringify(r.metadata),
          r.pending_metadata ? JSON.stringify(r.pending_metadata) : null,
          r.preparation ? JSON.stringify(r.preparation) : null,
          r.updated_at,
        ],
      );
    }

    // 10. email_workspace_signature_images
    const ewImgs = await localClient.query(
      "SELECT id, user_id, mode, mailbox_email, upload_path, object_path, size_bytes, content_type, created_at FROM public.email_workspace_signature_images",
    );
    for (const r of ewImgs.rows) {
      await azurePool.query(
        `INSERT INTO email_workspace_signature_images (id, user_id, mode, mailbox_email, upload_path, object_path, size_bytes, content_type, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        [r.id, r.user_id, r.mode, r.mailbox_email, r.upload_path, r.object_path, r.size_bytes, r.content_type, r.created_at],
      );
    }

    // Verify counts in Azure PostgreSQL
    const pairs: Array<[string, string, number]> = [
      ["public.users", "users", users.rows.length],
      ["public.sessions", "techdesk_sessions", sessions.rows.length],
      ["public.entra_identities", "entra_identities", entra.rows.length],
      ["public.microsoft_tokens", "microsoft_tokens", msTokens.rows.length],
      ["public.quick_step_preferences", "quick_step_preferences", qsPrefs.rows.length],
      ["public.quick_steps", "quick_steps", qs.rows.length],
      ["public.email_workspace_preferences", "email_workspace_preferences", ewPrefs.rows.length],
      ["public.email_workspace_signatures", "email_workspace_signatures", ewSigs.rows.length],
      ["public.email_workspace_drafts", "email_workspace_drafts", ewDrafts.rows.length],
      ["public.email_workspace_signature_images", "email_workspace_signature_images", ewImgs.rows.length],
    ];

    console.log(`\nMigration verification (target schema: ${activeSchema}):`);
    for (const [src, dst, srcCount] of pairs) {
      const dstRes = await azurePool.query<{ count: string }>(`SELECT count(*) FROM ${activeSchema}.${dst}`);
      const dstCount = Number(dstRes.rows[0].count);
      console.log(`  ${src} (${srcCount}) -> ${activeSchema}.${dst} (${dstCount})`);
      if (dstCount < srcCount) {
        throw new Error(`Row count mismatch for ${dst}: expected >= ${srcCount}, got ${dstCount}`);
      }
    }
    console.log("Migration completed cleanly.");
  } finally {
    await localClient.end();
    await azurePool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
