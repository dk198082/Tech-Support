import { defineConfig } from "drizzle-kit";
import path from "path";

const hasAzurePg = Boolean(
  process.env.AZURE_PG_HOST?.trim() &&
    process.env.AZURE_PG_DATABASE?.trim() &&
    process.env.AZURE_PG_USER?.trim() &&
    process.env.AZURE_PG_PASSWORD,
);

if (!hasAzurePg && !process.env.DATABASE_URL) {
  throw new Error("AZURE_PG_* credentials or DATABASE_URL must be set");
}

const sslMode = (process.env.AZURE_PG_SSLMODE ?? "require").trim().toLowerCase();

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  schemaFilter: [hasAzurePg ? (process.env.AZURE_PG_SCHEMA ?? "crm").trim() : "public"],
  tablesFilter: ["users", "techdesk_sessions", "entra_identities", "microsoft_tokens"],
  dbCredentials: hasAzurePg
    ? {
        host: process.env.AZURE_PG_HOST!.trim(),
        port: Number(process.env.AZURE_PG_PORT || "5432"),
        database: process.env.AZURE_PG_DATABASE!.trim(),
        user: process.env.AZURE_PG_USER!.trim(),
        password: process.env.AZURE_PG_PASSWORD!,
        ssl: sslMode === "disable" ? false : { rejectUnauthorized: false },
      }
    : {
        url: process.env.DATABASE_URL!,
      },
});
