import { beforeEach, describe, expect, it, vi } from "vitest";
const query = vi.hoisted(() => vi.fn());
const connect = vi.hoisted(() => vi.fn());
vi.mock("@workspace/db", () => ({ pool: { query, connect } }));
import { DEFAULT_QUICK_STEPS, QuickStepConflictError, createQuickStep, listQuickSteps, restoreQuickStepDefaults, updateQuickStep } from "./quick-steps-store.js";
const input = { name: "Go home", shortcut: "Shift+H", enabled: true, action: { type: "navigate" as const, target: "home" as const } };
describe("Quick Step persistence", () => {
  beforeEach(() => { query.mockReset(); query.mockResolvedValue({ rows: [], rowCount: 1 }); connect.mockReset(); });
  it("lists only a user's rows in persisted position order", async () => {
    connect.mockResolvedValue({ query, release: vi.fn() });
    query.mockImplementation(async (sql: string) => sql.startsWith("SELECT id, name")
      ? { rows: DEFAULT_QUICK_STEPS.map(step => ({ ...step, id: `${step.id}:entra-a` })) } : { rows: [], rowCount: 1 });
    await expect(listQuickSteps("entra-a")).resolves.toHaveLength(3);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("owner_user_id = $1"), ["entra-a"]);
  });
  it("persists full personal model scoped to owner", async () => {
    connect.mockResolvedValue({ query, release: vi.fn() });
    query.mockImplementation(async (sql: string) => sql.startsWith("INSERT INTO quick_steps") && sql.includes("RETURNING")
      ? { rows: [{ id: "id", ...input, position: 0 }] } : { rows: [], rowCount: 1 });
    const result = await createQuickStep("entra-a", input);
    expect(result.name).toBe("Go home");
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("INSERT INTO quick_steps"), expect.arrayContaining(["entra-a", "Go home", "Shift+H", true, 0]));
  });
  it("detects personal shortcut conflicts before writing", async () => {
    connect.mockResolvedValue({ query, release: vi.fn() });
    query.mockImplementation(async (sql: string) => sql.startsWith("SELECT id FROM quick_steps")
      ? { rows: [{ id: "another-step" }] } : { rows: [], rowCount: 1 });
    await expect(createQuickStep("entra-a", input)).rejects.toBeInstanceOf(QuickStepConflictError);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("SELECT id FROM quick_steps"), expect.anything());
  });
  it("rejects reserved system shortcuts before database access", async () => {
    await expect(createQuickStep("entra-a", { ...input, shortcut: "Ctrl+K" })).rejects.toThrow("cannot use Ctrl, Cmd, or Meta");
    expect(query).not.toHaveBeenCalled();
  });
  it.each(["Ctrl+W", "Meta+T", "CmdOrCtrl+R", "Command+L", "ctrl+p", "meta+s", "Ctrl+D", "Meta+F", "Ctrl+X", "Meta+F12", "Alt+Ctrl+Q"])(
    "rejects personal Ctrl/Meta shortcut %s with a clear validation error",
    async shortcut => {
      await expect(createQuickStep("entra-a", { ...input, shortcut })).rejects.toThrow("cannot use Ctrl, Cmd, or Meta");
      expect(query).not.toHaveBeenCalled();
    },
  );
  it("rejects adding a Ctrl/Meta chord during update before reading or writing", async () => {
    await expect(updateQuickStep("entra-a", "step-1", { shortcut: "Meta+D" })).rejects.toThrow("cannot use Ctrl, Cmd, or Meta");
    expect(query).not.toHaveBeenCalled();
  });
  it("resets only the owner's rows then restores defaults", async () => {
    const client = { query, release: vi.fn() }; connect.mockResolvedValue(client);
    await restoreQuickStepDefaults("entra-a");
    expect(query.mock.calls).toContainEqual(["DELETE FROM quick_steps WHERE owner_user_id = $1", ["entra-a"]]);
    expect(query.mock.calls[0]).toEqual(["BEGIN"]);
    expect(query.mock.calls.at(-1)).toEqual(["COMMIT"]);
  });
  it("rolls back a failed restore instead of exposing a partial default set", async () => {
    const client = { query, release: vi.fn() }; connect.mockResolvedValue(client);
    query.mockImplementation(async (sql: string) => {
      if (sql.startsWith("INSERT INTO quick_steps")) throw new Error("insert failed");
      return { rows: [], rowCount: 1 };
    });
    await expect(restoreQuickStepDefaults("entra-a")).rejects.toThrow("insert failed");
    expect(query.mock.calls).toContainEqual(["ROLLBACK"]);
    expect(client.release).toHaveBeenCalledOnce();
  });
});