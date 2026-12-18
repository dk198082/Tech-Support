import { describe, expect, it, vi } from "vitest";
import { registerComposeGuard, runWithComposeGuard } from "./compose-guard";

describe("compose navigation guard", () => {
  it("navigates immediately when nothing is dirty", () => {
    const go = vi.fn();
    const off = registerComposeGuard({ isDirty: () => false, confirm: vi.fn() });
    runWithComposeGuard(go);
    expect(go).toHaveBeenCalledTimes(1);
    off();
  });
  it("hands navigation to the dirty composer instead of running it", () => {
    const go = vi.fn();
    const confirm = vi.fn();
    const off = registerComposeGuard({ isDirty: () => true, confirm });
    runWithComposeGuard(go);
    expect(go).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(go);
    off();
    runWithComposeGuard(go);
    expect(go).toHaveBeenCalledTimes(1);
  });
});
