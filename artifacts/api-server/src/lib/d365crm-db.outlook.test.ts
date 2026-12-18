import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  connect: vi.fn(), warn: vi.fn(),
}));
vi.mock("pg", () => ({
  Pool: class {
    connect = h.connect;
    totalCount = 5;
    idleCount = 0;
    waitingCount = 2;
    on() {}
  },
}));
vi.mock("./logger.js", () => ({ logger: { warn: h.warn, info: vi.fn(), error: vi.fn() } }));
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  // Synthetic value only: this suite must never connect to the app database.
  vi.stubEnv("D365CRM_DATABASE_URL", "postgresql://test:fake@database.invalid/test");
});
afterEach(() => vi.unstubAllEnvs());

it("classifies pool/connection failures and logs only safe acquisition metrics", async () => {
  h.connect.mockRejectedValueOnce(new Error("timeout exceeded when trying to connect: private diagnostics"));
  const { acquireOutlookCaseClient } = await import("./d365crm-db.js");
  await expect(acquireOutlookCaseClient()).rejects.toThrow("The case database is temporarily unavailable");
  expect(h.warn).toHaveBeenCalledWith({
    dependency: "case_database", phase: "outlook_acquire", elapsedMs: expect.any(Number),
    total: 5, idle: 0, waiting: 2,
  }, "Outlook database connection unavailable");
  expect(JSON.stringify(h.warn.mock.calls)).not.toMatch(/private|fake|database.invalid/);
});

it("fails explicitly when the database is not configured", async () => {
  vi.stubEnv("AZURE_PG_HOST", "");
  vi.stubEnv("D365CRM_DATABASE_URL", "");
  const { acquireOutlookCaseClient } = await import("./d365crm-db.js");
  await expect(acquireOutlookCaseClient()).rejects.toThrow("case database");
  expect(h.connect).not.toHaveBeenCalled();
});
