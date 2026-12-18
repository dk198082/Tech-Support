// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keys } from "@/hooks/use-companion";

const f = vi.hoisted(() => ({
  selected: { messageId: "email-A", mode: "personal" as const },
  saved: undefined as undefined | ((id: string, reference?: { messageId: string; mode: "personal" }) => void),
  changed: undefined as undefined | (() => Promise<void>),
  links: {} as Record<string, string>,
  api: vi.fn(),
  selection: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/companion-api", () => ({
  api: (...args: unknown[]) => f.api(...args),
  getCurrentUser: async () => ({ id: "agent" }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: f.toast }) }));
vi.mock("@/lib/office-host", () => ({
  getSelectedMessage: () => f.selection(),
  onMessageChanged: (fn: typeof f.changed) => { f.changed = fn; return () => {}; },
  onDialogSaved: (fn: typeof f.saved) => { f.saved = fn; return () => { f.saved = undefined; }; },
  openCompanionDialog: vi.fn(), openHomePage: vi.fn(), openFullCase: vi.fn(),
}));
vi.mock("./WorkspaceFrame", () => ({
  WorkspaceFrame: ({ caseId, active, refreshKey, reply }: any) => <>
    <div data-testid="workspace-result">{JSON.stringify({ caseId, active, refreshKey })}</div>
    <div data-testid="workspace-reply">{reply ? `${reply.caseId}:${reply.reference.messageId}` : "none"}</div>
  </>,
}));
vi.mock("./CaseSummary", () => ({ CaseSummary: () => <div data-testid="legacy-summary">Legacy summary</div> }));
vi.mock("@workspace/case-companion-ui", () => ({ QuickCaseUpdate: () => null }));
vi.mock("./LinkCasePicker", () => ({
  LinkCasePicker: ({ onConfirm }: any) => <button onClick={() => onConfirm({ id: "CASE-LINKED" })}>Confirm test link</button>,
}));
import { TaskPane } from "./TaskPane";

function context(ref: { messageId: string; mode: string }) {
  return { ...ref, caseId: f.links[ref.messageId] ?? null, message: null };
}
it("drops the in-pane AI draft section and hands the selected email's case to the workspace header reply", async () => {
  f.links["email-A"] = "CASE-A";
  mount();
  await waitFor(() => expect(screen.getByTestId("workspace-reply").textContent).toBe("CASE-A:email-A"));
  expect(screen.queryByTestId("native-reply-assistant")).toBeNull();
  expect(screen.queryByLabelText("Selected Outlook email AI assistance")).toBeNull();
  expect(screen.queryByRole("button", { name: "Reply in Outlook" })).toBeNull();
  expect(screen.queryByTestId("legacy-summary")).toBeNull();
});
beforeEach(() => {
  f.selected = { messageId: "email-A", mode: "personal" };
  f.links = {};
  f.selection.mockReset().mockImplementation(async () => ({ ...f.selected }));
  f.api.mockReset();
  f.api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/outlook/message/context") return context(JSON.parse(init!.body as string));
    if (path === "/outlook/message/link") {
      const body = JSON.parse(init!.body as string);
      f.links[body.messageId] = body.caseId;
      return context(body);
    }
    if (path.endsWith("/customer-context")) return { contact: { id: null, name: null } };
    if (path.startsWith("/cases/")) return { id: path.slice(7), status: "In Progress" };
    throw new Error(`Unexpected request ${path}`);
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });
function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}>
    <TaskPane user={{ id: "agent", email: "agent@example.invalid" }} onSignedOut={vi.fn()} onDisconnect={vi.fn()} />
  </QueryClientProvider>);
  return qc;
}
it("renders a newly created case after the dialog save notification", async () => {
  mount();
  await screen.findByTestId("section-unlinked");
  f.links["email-A"] = "CASE-NEW";
  act(() => f.saved?.("CASE-NEW", { ...f.selected }));
  await waitFor(() => expect(screen.getByTestId("workspace-result").textContent).toContain('"caseId":"CASE-NEW","active":true,"refreshKey":1'));
});
it("renders a linked case immediately, even if an old unlinked read finishes later", async () => {
  const qc = mount();
  await screen.findByTestId("section-unlinked");
  let finish!: (value: unknown) => void;
  f.api.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  let reading!: Promise<unknown>;
  act(() => { reading = qc.refetchQueries({ queryKey: keys.context(f.selected) }); });
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  fireEvent.click(screen.getByTestId("button-open-link"));
  fireEvent.click(screen.getByText("Confirm test link"));
  await waitFor(() => expect(screen.getByTestId("workspace-result").textContent).toContain('"caseId":"CASE-LINKED","active":true,"refreshKey":1'));
  await act(async () => { finish({ caseId: null }); await reading; });
  expect(qc.getQueryData(keys.context(f.selected))).toMatchObject({ caseId: "CASE-LINKED" });
});
it("does not switch to the created case if a different email was selected", async () => {
  const qc = mount();
  await screen.findByTestId("section-unlinked");
  const original = { ...f.selected };
  f.selected = { messageId: "email-B", mode: "personal" };
  await act(async () => { await f.changed?.(); });
  await screen.findByTestId("section-unlinked");
  f.links["email-A"] = "CASE-OLD";
  act(() => f.saved?.("CASE-OLD", original));
  await waitFor(() => expect(qc.getQueryData(keys.context(original))).toMatchObject({ caseId: "CASE-OLD" }));
  expect(screen.getByTestId("workspace-result").textContent).toContain('"active":false,"refreshKey":0');
});

it("shows Not on a Case Yet when moving from a linked email to an unlinked email", async () => {
  f.links["email-A"] = "CASE-A";
  mount();
  await waitFor(() => expect(screen.getByTestId("workspace-result").textContent).toContain('"active":true'));
  f.selected = { messageId: "email-B", mode: "personal" };
  await act(async () => { await f.changed?.(); });
  expect((await screen.findByTestId("section-unlinked")).closest("[hidden]")).toBeNull();
  expect(screen.getByTestId("workspace-result").textContent).toContain('"active":false');
  expect(screen.getByTestId("button-open-link").closest("[hidden]")).toBeNull();
});

it("ignores slow selection reads after a newer email selection has completed", async () => {
  f.links["email-A"] = "CASE-A";
  mount();
  await waitFor(() => expect(screen.getByTestId("workspace-result").textContent).toContain('"active":true'));
  let finish!: (value: unknown) => void;
  f.selection.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  let first!: Promise<void> | undefined;
  act(() => { first = f.changed?.(); });
  f.selected = { messageId: "email-C", mode: "personal" };
  await act(async () => { await f.changed?.(); });
  await screen.findByTestId("section-unlinked");
  await act(async () => { finish({ messageId: "email-A", mode: "personal" }); await first; });
  expect(screen.getByTestId("section-unlinked").closest("[hidden]")).toBeNull();
  expect(screen.getByTestId("workspace-result").textContent).toContain('"active":false');
});

it("does not mistake an Outlook selection error for Home", async () => {
  mount();
  await screen.findByTestId("section-unlinked");
  f.selection.mockRejectedValueOnce(new Error("Selection unavailable"));
  await act(async () => { await f.changed?.(); });
  expect((await screen.findByText("Couldn't read the selected Outlook email")).closest("[hidden]")).toBeNull();
  expect(screen.getByTestId("workspace-result").textContent).toContain('"active":false');
});

it("switches the workspace and header reply source directly, since no in-pane AI draft can hold unsaved edits", async () => {
  f.links["email-A"] = "CASE-A";
  mount();
  await waitFor(() => expect(screen.getByTestId("workspace-reply").textContent).toBe("CASE-A:email-A"));
  f.selected = { messageId: "email-B", mode: "personal" };
  await act(async () => { await f.changed?.(); });
  expect(screen.queryByTestId("status-pending-switch")).toBeNull();
  expect((await screen.findByTestId("section-unlinked")).closest("[hidden]")).toBeNull();
  expect(screen.getByTestId("workspace-reply").textContent).toBe("none");
});
