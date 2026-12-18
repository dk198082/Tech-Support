// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const state = vi.hoisted(() => ({ status: 409, user: { id: "agent", email: "agent@example.invalid" } as { id: string; email: string } | null }));
vi.mock("@/lib/companion-api", () => ({ getCurrentUser: async () => state.user }));
vi.mock("@/lib/office-host", () => ({
  getSelectedMessage: async () => ({ messageId: "draft", mode: "personal" }),
  onMessageChanged: () => () => {},
  onDialogSaved: () => () => {},
  openHomePage: vi.fn(), openFullCase: vi.fn(), openCompanionDialog: vi.fn(),
}));
vi.mock("@/hooks/use-companion", () => ({
  useMessageContext: () => ({ isError: true, error: { status: state.status, message: "Cannot read this item" }, refetch: vi.fn() }),
  useCase: () => ({}), useCustomerContext: () => ({}),
  useMicrosoftStatus: () => ({ data: { configured: true, reconnectRequired: false } }),
  errorText: (e: { message: string }) => e?.message,
  keys: {}, linkMessage: vi.fn(), quickUpdate: vi.fn(),
}));
vi.mock("./WorkspaceFrame", () => ({ WorkspaceFrame: () => <div /> }));
import { TaskPane } from "./TaskPane";
afterEach(cleanup);
function mount() {
  const signout = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}>
    <TaskPane user={{ id: "agent", email: "agent@example.invalid" }} onSignedOut={signout} onDisconnect={vi.fn()} />
  </QueryClientProvider>);
  return signout;
}
it("shows draft guidance instead of a reconnect/login prompt", async () => {
  state.status = 409;
  const signout = mount();
  expect((await screen.findByTestId("status-draft-message")).textContent).toContain("You are still signed in");
  expect(screen.queryByTestId("button-reconnect-ms")).toBeNull();
  expect(signout).not.toHaveBeenCalled();
});
it("does not sign out for a mailbox 401 when the TechDesk session is still valid", async () => {
  state.status = 401;
  state.user = { id: "agent", email: "agent@example.invalid" };
  const signout = mount();
  await screen.findByText("Couldn't load this email");
  expect(signout).not.toHaveBeenCalled();
});
it("does sign out when the session endpoint confirms expiry", async () => {
  state.status = 401;
  state.user = null;
  const signout = mount();
  await waitFor(() => expect(signout).toHaveBeenCalled());
});
