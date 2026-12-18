import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const source = readFileSync(new URL("../../public/send-check.js", import.meta.url), "utf8");

function load() {
  let handler!: (event: { completed: ReturnType<typeof vi.fn> }) => void;
  const forbidden = vi.fn(() => { throw new Error("Emergency pause must not access dependencies"); });
  const office = {
    actions: {
      associate: vi.fn((name: string, callback: typeof handler) => {
        expect(name).toBe("techdeskCheckSendSubject");
        handler = callback;
      }),
    },
    get context() { return forbidden(); },
    get auth() { return forbidden(); },
  };
  runInNewContext(source, {
    Office: office,
    get OfficeRuntime() { return forbidden(); },
    fetch: forbidden,
    setTimeout: forbidden,
    clearTimeout: forbidden,
    AbortController: forbidden,
  });
  return { handler, forbidden, associate: office.actions.associate };
}

it("retains the action used by existing manifests", () => {
  const { associate } = load();
  expect(associate).toHaveBeenCalledTimes(1);
});

it.each(["new mail", "reply", "reply all", "forward", "missing metadata", "expired login", "unavailable backend"])(
  "immediately permits %s without inspecting or changing the message",
  () => {
    // Any attempt to inspect a message, authenticate, fetch or start a timer
    // throws. Thus this also covers unavailable/hanging dependencies.
    const { handler, forbidden } = load();
    const completed = vi.fn();
    expect(handler({ completed })).toBeUndefined();
    expect(completed).toHaveBeenCalledExactlyOnceWith({ allowEvent: true });
    expect(forbidden).not.toHaveBeenCalled();
  },
);

it("completes each separate send attempt exactly once", () => {
  const { handler, forbidden } = load();
  const first = vi.fn();
  const second = vi.fn();
  handler({ completed: first });
  handler({ completed: second });
  expect(first).toHaveBeenCalledExactlyOnceWith({ allowEvent: true });
  expect(second).toHaveBeenCalledExactlyOnceWith({ allowEvent: true });
  expect(forbidden).not.toHaveBeenCalled();
});
