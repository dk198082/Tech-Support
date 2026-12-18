import { pgTable, timestamp, varchar, text } from 'drizzle-orm/pg-core';

/**
 * Per-agent Microsoft delegated OAuth tokens (Teams integration).
 * Keyed by the Replit user id. Access/refresh tokens are stored encrypted
 * (AES-256-GCM, key derived from SESSION_SECRET) — never in plaintext.
 */
export const microsoftTokensTable = pgTable('microsoft_tokens', {
  agentId: varchar('agent_id').primaryKey(),
  accessTokenEnc: text('access_token_enc').notNull(),
  refreshTokenEnc: text('refresh_token_enc').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  email: varchar('email'),
  displayName: varchar('display_name'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type MicrosoftTokenRow = typeof microsoftTokensTable.$inferSelect;
