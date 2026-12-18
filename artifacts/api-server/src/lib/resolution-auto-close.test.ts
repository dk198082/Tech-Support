import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeInactiveResolutions, recordResolutionActivity } from "./resolution-auto-close.js";
import { resolveCase, resolveCaseWithEmailClaim } from "./crm-d365db-cases.js";

const h = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn(), reconcile: vi.fn() }));
vi.mock("./case-email-reconciliation.js", () => ({ reconcileCaseEmailReplies: h.reconcile }));
vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: () => ({ connect: async () => ({ query: h.query, release: h.release }) }),
}));

describe("resolution lifecycle", () => {
  beforeEach(() => {
    h.query.mockReset().mockResolvedValue({ rows: [] });
    h.release.mockReset();
    h.reconcile.mockReset().mockResolvedValue("2026-10-15T00:00:00.000Z");
  });

  it.each(["confirmed", "no_response"] as const)("persists the %s stage and timer with and without email", async type => {
    const resolution = { type, summary: "Done", steps: [], confirmedAt: "2026-10-12T00:00:00Z", saveToKB: false, sendEmail: false, rootCause: "Hardware" };
    for (const withEmail of [false, true]) {
      h.query.mockResolvedValueOnce({ rows: [{ id: "CASE-1", status: type === "confirmed" ? "Closed" : "Pending Resolution" }] });
      const input = { category: "Hardware", resolvedInMinutes: 10, confirmedResolution: resolution, resolutionEmailHash: "reviewed" };
      const result = withEmail ? (await resolveCaseWithEmailClaim("CASE-1", input))?.case : await resolveCase("CASE-1", input);
      expect(result?.status).toBe(type === "confirmed" ? "Closed" : "Pending Resolution");
      const [sql, params] = h.query.mock.calls.at(-1)!;
      expect(sql).toContain("CASE WHEN $3::jsonb->>'type' = 'confirmed' THEN 'Closed' ELSE 'Pending Resolution' END");
      expect(sql).toContain("CASE WHEN $3::jsonb->>'type' = 'no_response' THEN NOW() + INTERVAL '7 days' ELSE NULL END");
      expect(JSON.parse(params[2]).type).toBe(type);
    }
  });

  it("closes only expired No Response cases and records closure in the same statement", async () => {
    h.query.mockResolvedValueOnce({ rows: [{ case_id: "CASE-1" }] });
    expect(await closeInactiveResolutions()).toBe(1);
    const sql = h.query.mock.calls[0][0];
    expect(sql).toContain("status = 'Pending Resolution'");
    expect(sql).toContain("resolution_data->>'type' = 'no_response'");
    expect(sql).toContain("resolution_auto_close_at <= $1::timestamptz");
    expect(h.query.mock.calls[0][1]).toEqual(["2026-10-15T00:00:00.000Z"]);
    expect(sql).toContain("INSERT INTO crm.techdesk_case_log");
    expect(h.release).toHaveBeenCalledOnce();
  });

  it("activity resets the window only for pending No Response cases", async () => {
    await recordResolutionActivity("CASE-1");
    expect(h.query).toHaveBeenCalledWith(expect.stringContaining("resolution_auto_close_at = NOW() + INTERVAL '7 days'"), ["CASE-1"]);
    expect(h.query.mock.calls[0][0]).toContain("status = 'Pending Resolution'");
    expect(h.query.mock.calls[0][0]).toContain("resolution_data->>'type' = 'no_response'");
  });

  it("defers closure when background reply scans are incomplete or unavailable", async () => {
    h.reconcile.mockResolvedValue(null);
    expect(await closeInactiveResolutions()).toBe(0);
    expect(h.query).not.toHaveBeenCalled();
  });
});
