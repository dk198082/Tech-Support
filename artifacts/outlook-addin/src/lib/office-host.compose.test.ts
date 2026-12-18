// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("./office-runtime", () => ({ loadOfficeRuntime: async () => {} }));
vi.mock("./companion-api", () => ({ api: vi.fn(), setSessionToken: vi.fn() }));
import { getComposeSession, getSelectedMessage } from "./office-host";

const setSubject = vi.fn();
let currentSubject = "Re: Service";
beforeEach(() => {
  setSubject.mockReset();
  currentSubject = "Re: Service";
  setSubject.mockImplementation((value, done) => { currentSubject = value; done({ status: "succeeded" }); });
  Object.assign(window, { Office: {
    onReady: (done: (info: unknown) => void) => done({ host: "Outlook" }),
    context: { mailbox: {
      userProfile: { emailAddress: "agent@example.com" },
      item: {
        itemId: undefined, inReplyTo: "<source@example.com>", conversationId: "thread",
        subject: {
          getAsync: (done: (result: unknown) => void) => done({ status: "succeeded", value: currentSubject }),
          setAsync: setSubject,
        },
        from: { getAsync: (done: (result: unknown) => void) => done({ status: "succeeded", value: { emailAddress: "agent@example.com" } }) },
      },
    } },
  } });
});

it("updates only the captured compose draft and verifies the result", async () => {
  const session = (await getComposeSession())!;
  await session.applySubject("Re: Service", "Re: [CASE-01069] Service");
  expect(setSubject).toHaveBeenCalledOnce();
  expect(await session.readSubject()).toBe("Re: [CASE-01069] Service");
});
it("refuses overlong subjects", async () => {
  const session = (await getComposeSession())!;
  await expect(session.applySubject("Re: Service", "x".repeat(256))).rejects.toThrow("Shorten");
  expect(setSubject).not.toHaveBeenCalled();
});
it("leaves a subsequently edited subject untouched", async () => {
  const session = (await getComposeSession())!;
  currentSubject = "My edited subject";
  await expect(session.applySubject("Re: Service", "[CASE-01069] Service")).rejects.toThrow("subject changed");
  expect(setSubject).not.toHaveBeenCalled();
});
it("does not modify another draft after selection changes", async () => {
  const session = (await getComposeSession())!;
  window.Office!.context.mailbox!.item = { subject: "Another email" };
  await expect(session.applySubject("Re: Service", "[CASE-01069] Service")).rejects.toThrow("reply changed");
  expect(setSubject).not.toHaveBeenCalled();
});
it("does not apply a verified case after From changes", async () => {
  const session = (await getComposeSession())!;
  window.Office!.context.mailbox!.item!.from!.getAsync = done => done({ status: "succeeded", value: { emailAddress: "other@example.com" } });
  await expect(session.applySubject("Re: Service", "[CASE-01069] Service")).rejects.toThrow("From address changed");
  expect(setSubject).not.toHaveBeenCalled();
});
it("does not rewrite already-correct subjects", async () => {
  const session = (await getComposeSession())!;
  await session.applySubject("Re: Service", "Re: Service");
  expect(setSubject).not.toHaveBeenCalled();
});
it("bounds a missing native callback without claiming success", async () => {
  vi.useFakeTimers();
  try {
    const session = (await getComposeSession())!;
    setSubject.mockImplementation(() => {});
    const assertion = expect(session.applySubject("Re: Service", "[CASE-01069] Service")).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(5001);
    await assertion;
  } finally { vi.useRealTimers(); }
});
it("cancels a write when the pane closes while the final subject read is pending", async () => {
  const session = (await getComposeSession())!;
  const ctrl = new AbortController();
  const item = window.Office!.context.mailbox!.item!;
  if (typeof item.subject === "object") {
    item.subject.getAsync = done => { ctrl.abort(); done({ status: "succeeded", value: "Re: Service" }); };
  }
  await expect(session.applySubject("Re: Service", "[CASE-01069] Service", ctrl.signal)).rejects.toThrow("cancelled");
  expect(setSubject).not.toHaveBeenCalled();
});

it("does not treat even a saved compose draft as admissible read-mode email", async () => {
  window.Office!.context.mailbox!.item!.itemId = "saved-draft";
  expect(await getSelectedMessage()).toBeNull();
});
