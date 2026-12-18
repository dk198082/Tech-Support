// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@workspace/api-client-react", () => ({ setAuthTokenGetter: vi.fn() }));
import { api } from "./companion-api";
afterEach(() => vi.unstubAllGlobals());
it("retains actionable case-choice metadata from a conflict response", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    error: "Choose case", code: "CASE_CHOICE_REQUIRED", caseIds: ["CASE-01069", "CASE-02000"],
  }), { status: 409 })));
  await expect(api("/outlook/compose/subject")).rejects.toMatchObject({
    status: 409, message: "Choose case", code: "CASE_CHOICE_REQUIRED", caseIds: ["CASE-01069", "CASE-02000"],
  });
});
it("filters malformed candidate metadata without inventing case IDs", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    error: "Choose case", caseIds: [null, 3, "CASE-01069", "x".repeat(101)],
  }), { status: 409 })));
  await expect(api("/outlook/compose/subject")).rejects.toMatchObject({ caseIds: ["CASE-01069"] });
});
