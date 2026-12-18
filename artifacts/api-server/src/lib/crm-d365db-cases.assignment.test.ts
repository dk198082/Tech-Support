import { beforeEach, describe, expect, it, vi } from "vitest";
import { assignCaseOwnerAfterCustomerReply, assignCustomerAfterOutlookSend } from "./crm-d365db-cases.js";

const h = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
}));
vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: () => ({ connect: async () => ({ query: h.query, release: h.release }) }),
  insertTechDeskAsset: vi.fn(),
  insertTechDeskContact: vi.fn(),
}));

describe("customer reply assignment handoff", () => {
  beforeEach(() => {
    h.query.mockReset().mockResolvedValue({ rows: [] });
    h.release.mockReset();
  });

  it("uses a guarded case-contact match and changes only the assigned person", async () => {
    await expect(assignCaseOwnerAfterCustomerReply("CASE-1069", " Contact@Example.test ")).resolves.toBeNull();
    const [sql, params] = h.query.mock.calls[0] as [string, string[]];
    expect(sql).toContain("LOWER(TRIM(tc.assigned_to)) IN ('customer', 'waiting on customer')");
    expect(sql).toContain("LOWER(TRIM(COALESCE(c.emailaddress1, ''))) = LOWER(TRIM($2))");
    expect(sql).toContain("c.contactid::text = tc.contact_id");
    expect(sql).toContain("FROM crm.techdesk_contact AS c");
    expect(sql).toContain("LOWER(TRIM(COALESCE(c.email, ''))) = LOWER(TRIM($2))");
    expect(sql).toContain("SET assigned_to = tc.owner");
    expect(sql).not.toContain("next_action_by =");
    expect(sql).not.toContain("status =");
    expect(params).toEqual(["CASE-1069", " Contact@Example.test "]);
    expect(h.release).toHaveBeenCalledOnce();
  });

  it("sets Customer and a 48-hour target, advancing only New cases without overwriting newer edits", async () => {
    await assignCustomerAfterOutlookSend("CASE-1069", "2026-01-02T12:00:00Z");
    const [sql, params] = h.query.mock.calls[0];
    expect(sql).toContain("assigned_to = 'Customer'");
    expect(sql).toContain("next_action_by = $3");
    expect(sql).toContain("tc.status <> 'Closed'");
    expect(sql).toContain("to_timestamp(tc.modified_at");
    expect(sql).toContain("status = CASE WHEN tc.status = 'New/Unassigned' THEN 'In Progress' ELSE tc.status END");
    expect(params).toEqual(["CASE-1069", "2026-01-02T12:00:00.000Z", "2026-01-04T12:00:00.000Z"]);
  });

  it.each(["invalid", "2099-01-01T00:00:00Z"])("ignores invalid/future send time %s", async time => {
    expect(await assignCustomerAfterOutlookSend("CASE-1069", time)).toBeNull();
    expect(h.query).not.toHaveBeenCalled();
  });
});
