// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ api: vi.fn(), session: vi.fn(), home: vi.fn() }));
vi.mock("@/lib/companion-api", () => {
  class CompanionApiError extends Error {
    constructor(public status: number, message: string, public code?: string, public caseIds?: string[]) { super(message); }
  }
  return { api: f.api, CompanionApiError };
});
vi.mock("@/lib/office-host", () => ({ getComposeSession: f.session, openHomePage: f.home }));
vi.mock("./shared", () => ({ Wordmark: () => <span>TechDesk</span> }));
import { CompanionApiError } from "@/lib/companion-api";
import { ComposeSubjectPanel } from "./ComposeSubjectPanel";

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

function makeSession(over: Partial<{ subject: string; inReplyTo?: string }> = {}) {
  let subject = over.subject ?? "RE: Printer down";
  let current = true;
  const s = {
    item: {}, mailboxEmail: "agent@x.com", inReplyTo: "inReplyTo" in over ? over.inReplyTo : "<m1>", conversationId: "c1",
    isCurrent: vi.fn(() => current),
    readSubject: vi.fn(async () => subject),
    applySubject: vi.fn(async (_e: string, v: string) => { subject = v; }),
    switchAway: () => { current = false; },
  };
  return s;
}
type Route = (path: string, init?: RequestInit) => unknown;
function routeApi(handler: Route) {
  f.api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/cases") return [{ id: "CASE-101", title: "Printer" }, { id: "CASE-202", title: "VPN" }];
    return handler(path, init);
  });
}
const body = (init?: RequestInit) => JSON.parse(String(init?.body));

it("automatically applies a verified case number to a reply exactly once", async () => {
  const s = makeSession(); f.session.mockResolvedValue(s);
  routeApi(() => ({ caseId: "CASE-101", subject: "RE: [CASE-101] Printer down" }));
  render(<ComposeSubjectPanel />);
  await screen.findByText(/Added CASE-101/);
  expect(s.applySubject).toHaveBeenCalledWith("RE: Printer down", "RE: [CASE-101] Printer down", expect.any(AbortSignal));
  expect(body(f.api.mock.calls.find(c => c[0] === "/outlook/compose/subject")![1]))
    .toEqual({ mailboxEmail: "agent@x.com", inReplyTo: "<m1>", conversationId: "c1", subject: "RE: Printer down" });
  cleanup();
  // Reopening the pane after the agent edits the subject never re-applies.
  s.readSubject.mockResolvedValue("RE: Printer down");
  render(<ComposeSubjectPanel />);
  await screen.findByText(/will not change it again automatically/);
  expect(s.applySubject).toHaveBeenCalledOnce();
});

it("without a compose identity, makes no lookup or write and explains fallback", async () => {
  f.session.mockResolvedValue(null);
  render(<ComposeSubjectPanel />);
  await screen.findByText(/Nothing was changed/);
  expect(f.api).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
});

it("new message with no verified case previews manually and writes only on click", async () => {
  const s = makeSession({ subject: "Hello", inReplyTo: undefined }); f.session.mockResolvedValue(s);
  routeApi((_p, init) => body(init).caseId
    ? { caseId: body(init).caseId, subject: `[${body(init).caseId}] Hello` }
    : { caseId: null, subject: "Hello" });
  render(<ComposeSubjectPanel />);
  await screen.findByText(/No verified case/);
  fireEvent.change(screen.getByTestId("select-case"), { target: { value: "CASE-202" } });
  await screen.findByText("[CASE-202] Hello");
  expect(s.applySubject).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Apply Case Number" }));
  await screen.findByText(/Applied CASE-202/);
  expect(s.applySubject).toHaveBeenCalledWith("Hello", "[CASE-202] Hello", expect.any(AbortSignal));
});

it("conflicting existing tag requires a reviewed manual click", async () => {
  const s = makeSession({ subject: "RE: [CASE-9] Printer" }); f.session.mockResolvedValue(s);
  routeApi(() => ({ caseId: "CASE-101", subject: "RE: [CASE-101] Printer" }));
  render(<ComposeSubjectPanel />);
  await screen.findByText(/different or duplicate case reference/);
  expect(s.applySubject).not.toHaveBeenCalled();
  expect(screen.getByTestId("text-proposed-subject").textContent).toBe("RE: [CASE-101] Printer");
  fireEvent.click(screen.getByRole("button", { name: "Apply Case Number" }));
  await waitFor(() => expect(s.applySubject).toHaveBeenCalledWith("RE: [CASE-9] Printer", "RE: [CASE-101] Printer", expect.any(AbortSignal)));
});

it("ambiguity restricts choices to the returned case ids", async () => {
  const s = makeSession(); f.session.mockResolvedValue(s);
  routeApi(() => { throw new CompanionApiError(409, "ambiguous", "ambiguous", ["CASE-202"]); });
  render(<ComposeSubjectPanel />);
  await screen.findByText(/more than one case/);
  const opts = [...(screen.getByTestId("select-case") as HTMLSelectElement).options].map(o => o.value);
  expect(opts).toEqual(["", "CASE-202"]);
  expect(s.applySubject).not.toHaveBeenCalled();
});

it("lookup and write failures leave a recoverable status", async () => {
  const s = makeSession(); f.session.mockResolvedValue(s);
  routeApi(() => { throw new Error("Server unavailable"); });
  render(<ComposeSubjectPanel />);
  await screen.findByText(/Server unavailable.*Nothing was changed/);
  cleanup();
  const s2 = makeSession(); f.session.mockResolvedValue(s2);
  s2.applySubject.mockRejectedValue(new Error("Outlook timed out."));
  routeApi(() => ({ caseId: "CASE-101", subject: "RE: [CASE-101] Printer down" }));
  render(<ComposeSubjectPanel />);
  await screen.findByText(/Outlook timed out.*Check the subject in Outlook/);
  expect(screen.getByRole("button", { name: "Apply Case Number" })).toBeTruthy();
});

it("unmounting during lookup prevents any pending write", async () => {
  const s = makeSession(); f.session.mockResolvedValue(s);
  let resolve!: (v: unknown) => void; let signal: AbortSignal | undefined;
  routeApi((_p, init) => { signal = init?.signal ?? undefined; return new Promise(r => { resolve = r; }); });
  const { unmount } = render(<ComposeSubjectPanel />);
  await waitFor(() => expect(signal).toBeDefined());
  unmount();
  expect(signal!.aborted).toBe(true);
  resolve({ caseId: "CASE-101", subject: "RE: [CASE-101] Printer down" });
  await new Promise(r => setTimeout(r, 10));
  expect(s.applySubject).not.toHaveBeenCalled();
});

it("a draft switched during lookup is never written", async () => {
  const s = makeSession(); f.session.mockResolvedValue(s);
  let resolve!: (v: unknown) => void;
  routeApi(() => new Promise(r => { resolve = r; }));
  render(<ComposeSubjectPanel />);
  await waitFor(() => expect(resolve).toBeDefined());
  s.switchAway();
  resolve({ caseId: "CASE-101", subject: "RE: [CASE-101] Printer down" });
  await new Promise(r => setTimeout(r, 10));
  expect(s.applySubject).not.toHaveBeenCalled();
});

it("keeps the home-page action", async () => {
  f.session.mockResolvedValue(null);
  render(<ComposeSubjectPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Open Home Page" }));
  expect(f.home).toHaveBeenCalledOnce();
});
