/**
 * Controlled one-time migration for legacy TechDesk identities.
 *
 * The Azure Entra login flow never links users by mutable email/UPN. Before
 * switching an existing deployment to Entra-only access, an administrator can
 * export verified employee identities from Entra and run:
 *
 *   pnpm exec tsx artifacts/api-server/src/scripts/migrate-entra-identities.ts \
 *     --input ./entra-identities.json
 *
 * Review the dry-run counts, then repeat with --apply to write bindings:
 *
 *   pnpm exec tsx artifacts/api-server/src/scripts/migrate-entra-identities.ts \
 *     --input ./entra-identities.json --apply
 *
 * The JSON file must be an array of:
 *   { "tenantId": "<Entra tenant GUID>", "objectId": "<Entra object GUID>", "email": "<current TechDesk email>" }
 *
 * This script is intentionally not an HTTP endpoint. It must be run by an
 * administrator with a trusted Entra export; no browser user can migrate an
 * identity just by presenting an email address.
 */
import { readFile } from "node:fs/promises";
import { db, entraIdentitiesTable, microsoftTokensTable, usersTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { ensureEntraIdentitiesTable } from "../lib/entra-identity-store.js";
import { ENTRA_TENANT_ID } from "../lib/auth.js";

interface IdentityMapping {
  tenantId: string;
  objectId: string;
  email: string;
}

interface ParsedArgs {
  input: string | null;
  apply: boolean;
}

function parseArgs(args: string[]): ParsedArgs {
  const inputIndex = args.indexOf("--input");
  return {
    input: inputIndex >= 0 ? args[inputIndex + 1] ?? null : null,
    apply: args.includes("--apply"),
  };
}

function isMapping(value: unknown): value is IdentityMapping {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return ["tenantId", "objectId", "email"].every(key =>
    typeof record[key] === "string" && record[key].trim().length > 0,
  );
}

async function loadMappings(path: string): Promise<IdentityMapping[]> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every(isMapping)) {
    throw new Error("The input must be a JSON array of tenantId, objectId, and email records");
  }
  return parsed.map(mapping => ({
    tenantId: mapping.tenantId.trim(),
    objectId: mapping.objectId.trim(),
    email: mapping.email.trim().toLowerCase(),
  }));
}

async function main() {
  const { input, apply } = parseArgs(process.argv.slice(2));
  if (!input) {
    throw new Error("Usage: --input <trusted-entra-export.json> [--apply]");
  }
  if (!ENTRA_TENANT_ID) {
    throw new Error("GRAPH_TENANT_ID must be configured before migrating Entra identities");
  }

  const mappings = await loadMappings(input);
  await ensureEntraIdentitiesTable();

  let matched = 0;
  let alreadyBound = 0;
  let applied = 0;
  let unresolved = 0;
  let conflicts = 0;
  let delegatedTokenUsers = 0;
  const seenPrincipals = new Set<string>();
  const seenEmails = new Set<string>();

  for (const mapping of mappings) {
    const principalKey = `${mapping.tenantId}:${mapping.objectId}`;
    if (
      mapping.tenantId !== ENTRA_TENANT_ID ||
      seenPrincipals.has(principalKey) ||
      seenEmails.has(mapping.email)
    ) {
      conflicts++;
      continue;
    }
    seenPrincipals.add(principalKey);
    seenEmails.add(mapping.email);

    const [user] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.email, mapping.email))
      .limit(1);
    if (!user) {
      unresolved++;
      continue;
    }
    matched++;

    const [principalBinding] = await db
      .select()
      .from(entraIdentitiesTable)
      .where(and(
        eq(entraIdentitiesTable.tenantId, mapping.tenantId),
        eq(entraIdentitiesTable.objectId, mapping.objectId),
      ))
      .limit(1);
    const [userBinding] = await db
      .select()
      .from(entraIdentitiesTable)
      .where(eq(entraIdentitiesTable.userId, user.id))
      .limit(1);
    if (
      (principalBinding && principalBinding.userId !== user.id) ||
      (userBinding && (
        userBinding.tenantId !== mapping.tenantId ||
        userBinding.objectId !== mapping.objectId
      ))
    ) {
      conflicts++;
      continue;
    }
    if (principalBinding || userBinding) {
      alreadyBound++;
      continue;
    }

    const [delegatedToken] = await db
      .select({ agentId: microsoftTokensTable.agentId })
      .from(microsoftTokensTable)
      .where(eq(microsoftTokensTable.agentId, user.id))
      .limit(1);
    if (delegatedToken) delegatedTokenUsers++;

    if (apply) {
      await db.insert(entraIdentitiesTable).values({
        tenantId: mapping.tenantId,
        objectId: mapping.objectId,
        userId: user.id,
      });
      applied++;
    }
  }

  console.log(JSON.stringify({
    mode: apply ? "applied" : "dry-run",
    inputRecords: mappings.length,
    matched,
    alreadyBound,
    applied,
    unresolved,
    conflicts,
    delegatedTokenUsers,
  }, null, 2));

  if (unresolved || conflicts) {
    process.exitCode = 2;
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});