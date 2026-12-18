import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import type { PoolClient } from "pg";

export type QuickStepAction =
  | { type: "navigate"; target: "home" | "triage" | "personal" | "dashboard" }
  | { type: "setStatus"; status: "New/Unassigned" | "In Progress" | "Solution Identified" | "Pending Resolution" | "Closed" }
  | { type: "assign"; to: "self" | "unassigned" }
  | { type: "addNote"; content: string }
  | { type: "openWorkspace"; workspace: "email" | "teams" | "kb" };

export type QuickStep = {
  id: string;
  name: string;
  shortcut: string | null;
  enabled: boolean;
  position: number;
  action: QuickStepAction;
};
export type QuickStepInput = Omit<QuickStep, "id" | "position"> & { position?: number };
export type QuickStepPatch = Partial<QuickStepInput>;

// System bindings are deliberately not personal Quick Steps: the cockpit owns
// them globally and a saved step must never shadow them.
export const DEFAULT_QUICK_STEPS: readonly QuickStep[] = [
  { id: "default-go-home", name: "Go to Home", shortcut: "Shift+H", enabled: true, position: 0, action: { type: "navigate", target: "home" } },
  { id: "default-in-progress", name: "Set Status: In Progress", shortcut: "Shift+P", enabled: true, position: 1, action: { type: "setStatus", status: "In Progress" } },
  { id: "default-assign-self", name: "Assign to Me", shortcut: "Shift+A", enabled: true, position: 2, action: { type: "assign", to: "self" } },
];

const navigationTargets = new Set(["home", "triage", "personal", "dashboard"]);
const statuses = new Set(["New/Unassigned", "In Progress", "Solution Identified", "Pending Resolution", "Closed"]);
const assignmentTargets = new Set(["self", "unassigned"]);
const workspaces = new Set(["email", "teams", "kb"]);
const modifierAliases: Record<string, string> = { alt: "Alt", control: "CmdOrCtrl", ctrl: "CmdOrCtrl", command: "CmdOrCtrl", cmd: "CmdOrCtrl", meta: "CmdOrCtrl", cmdorctrl: "CmdOrCtrl", option: "Alt", shift: "Shift" };
const modifierOrder = ["CmdOrCtrl", "Alt", "Shift"];

export class QuickStepValidationError extends Error {}
export class QuickStepConflictError extends Error {
  constructor(readonly shortcut: string, readonly stepId: string) { super(`Shortcut ${shortcut} is already assigned to ${stepId}.`); }
}

export function normalizeShortcut(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 64) throw new QuickStepValidationError("shortcut must be a string no longer than 64 characters.");
  const parts = value.trim().split("+").map(part => part.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 4) throw new QuickStepValidationError("A shortcut must include a modifier and one key.");
  const modifiers = new Set<string>();
  let key: string | undefined;
  for (const part of parts) {
    const modifier = modifierAliases[part.toLowerCase()];
    if (modifier) {
      if (modifiers.has(modifier)) throw new QuickStepValidationError("A modifier may only appear once.");
      modifiers.add(modifier);
    } else {
      if (key) throw new QuickStepValidationError("A shortcut must contain exactly one non-modifier key.");
      const normalized = part.length === 1 ? part.toUpperCase() : part[0]?.toUpperCase() + part.slice(1).toLowerCase();
      if (!/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Enter|Escape|Space|Tab|Backspace|Delete|Arrow(?:Up|Down|Left|Right))$/.test(normalized)) throw new QuickStepValidationError("The shortcut key is not supported.");
      key = normalized;
    }
  }
  if (!key || modifiers.size === 0) throw new QuickStepValidationError("A shortcut must include at least one modifier and one key.");
  return [...modifierOrder.filter(modifier => modifiers.has(modifier)), key].join("+");
}

function assertShortcutIsNotReserved(shortcut: string | null): void {
  // Personal Ctrl/Cmd chords are never safe to intercept: beyond the known
  // browser commands, browsers and operating systems add platform-specific
  // chords over time. All aliases normalize to CmdOrCtrl, making this policy
  // comprehensive rather than an inevitably incomplete key enumeration.
  if (shortcut?.split("+").includes("CmdOrCtrl")) {
    throw new QuickStepValidationError("Personal Quick Step shortcuts cannot use Ctrl, Cmd, or Meta. Use Alt and/or Shift instead.");
  }
}

export function validateAction(value: unknown): QuickStepAction {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new QuickStepValidationError("action must be an object.");
  const action = value as Record<string, unknown>;
  const only = (...keys: string[]) => Object.keys(action).every(key => keys.includes(key));
  if (action.type === "navigate" && only("type", "target") && typeof action.target === "string" && navigationTargets.has(action.target)) return { type: "navigate", target: action.target as "home" | "triage" | "personal" | "dashboard" };
  if (action.type === "setStatus" && only("type", "status") && typeof action.status === "string" && statuses.has(action.status)) return { type: "setStatus", status: action.status as "New/Unassigned" | "In Progress" | "Solution Identified" | "Pending Resolution" | "Closed" };
  if (action.type === "assign" && only("type", "to") && typeof action.to === "string" && assignmentTargets.has(action.to)) return { type: "assign", to: action.to as "self" | "unassigned" };
  if (action.type === "addNote" && only("type", "content") && typeof action.content === "string" && action.content.trim().length > 0 && action.content.length <= 2000) return { type: "addNote", content: action.content.trim() };
  if (action.type === "openWorkspace" && only("type", "workspace") && typeof action.workspace === "string" && workspaces.has(action.workspace)) return { type: "openWorkspace", workspace: action.workspace as "email" | "teams" | "kb" };
  throw new QuickStepValidationError("action is not an allowed Quick Steps action payload.");
}

function validateInput(input: unknown, partial = false): QuickStepPatch {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new QuickStepValidationError("Request body must be an object.");
  const body = input as Record<string, unknown>;
  const output: QuickStepPatch = {};
  if ("name" in body) {
    if (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.trim().length > 100) throw new QuickStepValidationError("name must be between 1 and 100 characters.");
    output.name = body.name.trim();
  }
  if ("enabled" in body) {
    if (typeof body.enabled !== "boolean") throw new QuickStepValidationError("enabled must be a boolean.");
    output.enabled = body.enabled;
  }
  if ("shortcut" in body) output.shortcut = normalizeShortcut(body.shortcut);
  if ("action" in body) output.action = validateAction(body.action);
  if ("position" in body) {
    if (!Number.isInteger(body.position) || (body.position as number) < 0 || (body.position as number) > 1000) throw new QuickStepValidationError("position must be an integer between 0 and 1000.");
    output.position = body.position as number;
  }
  if (!partial && (!output.name || output.enabled === undefined || !("shortcut" in output) || !output.action)) throw new QuickStepValidationError("name, enabled, shortcut, and action are required.");
  if (Object.keys(output).length === 0) throw new QuickStepValidationError("Provide at least one editable field.");
  return output;
}

function rowToStep(row: Record<string, unknown>): QuickStep {
  const storedAction = row.action as Record<string, unknown>;
  const action = storedAction?.type === "setStatus" && storedAction.status === "Assigned"
    ? { type: "setStatus" as const, status: "In Progress" as const }
    : storedAction as QuickStepAction;
  return { id: String(row.id), name: String(row.name), shortcut: row.shortcut === null ? null : String(row.shortcut), enabled: Boolean(row.enabled), position: Number(row.position), action };
}

export async function ensureQuickStepShortcutsTable(): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS quick_steps (
    id varchar PRIMARY KEY, owner_user_id varchar NOT NULL, name varchar(100) NOT NULL,
    shortcut varchar(64), enabled boolean NOT NULL DEFAULT true, position integer NOT NULL,
    action jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query("CREATE INDEX IF NOT EXISTS quick_steps_owner_position_idx ON quick_steps (owner_user_id, position, id)");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS quick_steps_owner_shortcut_idx ON quick_steps (owner_user_id, shortcut) WHERE shortcut IS NOT NULL");
  await pool.query("CREATE TABLE IF NOT EXISTS quick_step_preferences (owner_user_id varchar PRIMARY KEY, initialized_at timestamptz NOT NULL DEFAULT now())");
}

async function seedDefaults(client: PoolClient, ownerUserId: string): Promise<void> {
  for (const step of DEFAULT_QUICK_STEPS) {
    await client.query("INSERT INTO quick_steps (id, owner_user_id, name, shortcut, enabled, position, action) VALUES ($1,$2,$3,$4,$5,$6,$7)", [`${step.id}:${ownerUserId}`, ownerUserId, step.name, step.shortcut, step.enabled, step.position, step.action]);
  }
}

async function ensureInitialized(ownerUserId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const marker = await client.query("INSERT INTO quick_step_preferences (owner_user_id) VALUES ($1) ON CONFLICT (owner_user_id) DO NOTHING RETURNING owner_user_id", [ownerUserId]);
    if (marker.rows[0]) {
      await seedDefaults(client, ownerUserId);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

export async function listQuickSteps(ownerUserId: string): Promise<QuickStep[]> {
  await ensureInitialized(ownerUserId);
  const result = await pool.query("SELECT id, name, shortcut, enabled, position, action FROM quick_steps WHERE owner_user_id = $1 ORDER BY position, id", [ownerUserId]);
  return result.rows.map(row => rowToStep(row as Record<string, unknown>));
}

async function assertNoConflict(ownerUserId: string, shortcut: string | null, exceptId?: string): Promise<void> {
  if (!shortcut) return;
  const result = await pool.query<{ id: string }>("SELECT id FROM quick_steps WHERE owner_user_id = $1 AND shortcut = $2 AND id <> $3 LIMIT 1", [ownerUserId, shortcut, exceptId ?? ""]);
  if (result.rows[0]) throw new QuickStepConflictError(shortcut, result.rows[0].id);
}

export async function createQuickStep(ownerUserId: string, input: unknown): Promise<QuickStep> {
  const step = validateInput(input) as Required<QuickStepInput>;
  assertShortcutIsNotReserved(step.shortcut);
  await ensureInitialized(ownerUserId);
  await assertNoConflict(ownerUserId, step.shortcut);
  const position = step.position ?? (await listQuickSteps(ownerUserId)).length;
  const id = randomUUID();
  try {
    const result = await pool.query("INSERT INTO quick_steps (id, owner_user_id, name, shortcut, enabled, position, action) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, shortcut, enabled, position, action", [id, ownerUserId, step.name, step.shortcut, step.enabled, position, step.action]);
    return rowToStep(result.rows[0] as Record<string, unknown>);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new QuickStepConflictError(step.shortcut!, "another-step");
    throw error;
  }
}

export async function updateQuickStep(ownerUserId: string, id: string, input: unknown): Promise<QuickStep | null> {
  const patch = validateInput(input, true);
  if ("shortcut" in patch) assertShortcutIsNotReserved(patch.shortcut ?? null);
  const existing = await pool.query("SELECT id, name, shortcut, enabled, position, action FROM quick_steps WHERE owner_user_id = $1 AND id = $2", [ownerUserId, id]);
  if (!existing.rows[0]) return null;
  const merged = { ...rowToStep(existing.rows[0] as Record<string, unknown>), ...patch };
  await assertNoConflict(ownerUserId, merged.shortcut, id);
  const result = await pool.query("UPDATE quick_steps SET name=$3, shortcut=$4, enabled=$5, position=$6, action=$7, updated_at=now() WHERE owner_user_id=$1 AND id=$2 RETURNING id, name, shortcut, enabled, position, action", [ownerUserId, id, merged.name, merged.shortcut, merged.enabled, merged.position, merged.action]);
  return rowToStep(result.rows[0] as Record<string, unknown>);
}

export async function deleteQuickStep(ownerUserId: string, id: string): Promise<boolean> {
  const result = await pool.query("DELETE FROM quick_steps WHERE owner_user_id = $1 AND id = $2", [ownerUserId, id]);
  return (result.rowCount ?? 0) > 0;
}

export async function restoreQuickStepDefaults(ownerUserId: string): Promise<QuickStep[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO quick_step_preferences (owner_user_id) VALUES ($1) ON CONFLICT (owner_user_id) DO NOTHING", [ownerUserId]);
    await client.query("DELETE FROM quick_steps WHERE owner_user_id = $1", [ownerUserId]);
    await seedDefaults(client, ownerUserId);
    const result = await client.query("SELECT id, name, shortcut, enabled, position, action FROM quick_steps WHERE owner_user_id = $1 ORDER BY position, id", [ownerUserId]);
    await client.query("COMMIT");
    return result.rows.map(row => rowToStep(row as Record<string, unknown>));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    // A concurrent create/update can race the restore's reseed despite the
    // database uniqueness constraint. Roll back the whole reset and expose a
    // regular conflict response rather than leaking a database error.
    if ((error as { code?: string }).code === "23505") {
      throw new QuickStepConflictError("a Quick Step shortcut", "another-step");
    }
    throw error;
  } finally { client.release(); }
}