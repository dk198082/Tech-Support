import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const query = vi.fn();
  const release = vi.fn();
  const connect = vi.fn(async () => ({ query, release }));

  return {
    query,
    release,
    connect,
    summariseLatestUpdate: vi.fn(),
  };
});

vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: () => ({ connect: mocks.connect }),
}));

vi.mock("./ai-summarizer.js", () => ({
  summariseEmail: vi.fn(),
  summariseLatestUpdate: mocks.summariseLatestUpdate,
}));

vi.mock("./logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { runLatestUpdateBackfill } from "./ai-backfill.js";

describe("runLatestUpdateBackfill", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.summariseLatestUpdate.mockResolvedValue("The replacement part arrived and testing is underway.");
    mocks.query.mockImplementation(async (sqlValue: unknown) => {
      const sql = String(sqlValue);

      if (sql.includes("FROM crm.techdesk_case_email_attachments")) {
        return {
          rows: [{
            case_id: "CASE-1042",
            message_snapshot: {
              id: "message-1",
              subject: "Replacement part update",
              body: "The replacement part arrived and testing is underway.",
              timestamp: "2026-08-26T18:00:00.000Z",
            },
          }],
        };
      }

      if (sql.includes("JOIN crm.techdesk_case_log")) {
        return { rows: [] };
      }

      if (sql.includes("UPDATE crm.techdesk_case")) {
        return { rows: [{ id: "CASE-1042" }] };
      }

      throw new Error(`Unexpected SQL in test: ${sql}`);
    });
  });

  it("updates Latest Update without creating a Case Log entry", async () => {
    await runLatestUpdateBackfill();

    expect(mocks.summariseLatestUpdate).toHaveBeenCalledWith({
      subject: "Replacement part update",
      bodyText: "The replacement part arrived and testing is underway.",
    });

    const sqlStatements = mocks.query.mock.calls.map(([sql]) => String(sql));
    expect(sqlStatements.some(sql => sql.includes("UPDATE crm.techdesk_case"))).toBe(true);
    expect(sqlStatements.every(sql => !sql.includes("INSERT INTO crm.techdesk_case_log"))).toBe(true);
  });
});