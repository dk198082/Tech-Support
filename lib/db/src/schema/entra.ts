import { index, pgTable, primaryKey, timestamp, varchar } from "drizzle-orm/pg-core";

/**
 * Stable binding between a Microsoft Entra principal and one TechDesk user.
 * Email and UPN are mutable, so they are intentionally not identity keys.
 */
export const entraIdentitiesTable = pgTable(
  "entra_identities",
  {
    tenantId: varchar("tenant_id").notNull(),
    objectId: varchar("object_id").notNull(),
    userId: varchar("user_id").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.objectId] }),
    index("entra_identities_user_id_idx").on(table.userId),
  ],
);