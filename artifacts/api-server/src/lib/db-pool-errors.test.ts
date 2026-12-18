import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { handleIdleDatabaseErrors } from "./db-pool-errors";

describe("idle database connection errors", () => {
  it("handles a terminated idle connection without crashing or logging client secrets", () => {
    const pool = new EventEmitter();
    const warn = vi.fn();
    handleIdleDatabaseErrors(pool as unknown as Pool, { warn });
    const error = Object.assign(new Error("connection terminated"), { code: "57P01" });
    expect(() => pool.emit("error", error, { password: "test-only-do-not-log" })).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      { errorName: "Error", databaseErrorCode: "57P01" },
      expect.stringContaining("replace it on demand"),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("test-only-do-not-log");
  });

  it("continues handling subsequent idle connection errors", () => {
    const pool = new EventEmitter();
    const warn = vi.fn();
    handleIdleDatabaseErrors(pool as unknown as Pool, { warn });
    expect(() => {
      pool.emit("error", new Error("idle disconnect"));
      pool.emit("error", new Error("another idle disconnect"));
    }).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
