// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({
  openHomePage: vi.fn(),
  ms: { configured: true, connected: false, reconnectRequired: false },
}));

vi.mock("@/lib/companion-api", () => ({
  getCurrentUser: async () => ({ id: "agent", email: "agent@example.invalid" }),
}));
vi.mock("@/lib/office-host", () => ({
  getSelectedMessage: async () => ({ messageId: "msg-1", mode: "personal" }),
  onMessageChanged: () => () => {},
  onDialogSaved: () => () => {},
  openHomePage: mocks.openHomePage,
  openFullCase: vi.fn(),
  openCompanionDialog: vi.fn(),
}));
vi.mock("@/hooks/use-companion", () => ({
  useMessageContext: () => ({
    isError: true,
    error: { status: 403, message: "Connect or reconnect your Microsoft account and approve mailbox access, then try again." },
    refetch: vi.fn(),
  }),
  useCase: () => ({}),
  useCustomerContext: () => ({}),
  useMicrosoftStatus: () => ({ data: mocks.ms }),
  errorText: (e: { message: string }) => e?.message,
  keys: {},
  linkMessage: vi.fn(),
  quickUpdate: vi.fn(),
}));
vi.mock("./WorkspaceFrame", () => ({ WorkspaceFrame: () => <div /> }));

import { TaskPane } from "./TaskPane";

afterEach(() => {
  cleanup();
  mocks.openHomePage.mockReset();
  mocks.ms = { configured: true, connected: false, reconnectRequired: false };
});

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TaskPane user={{ id: "agent", email: "agent@example.invalid" }} onSignedOut={vi.fn()} onDisconnect={vi.fn()} />
    </QueryClientProvider>,
  );
}

it("shows Connect Microsoft 365 with Open TechDesk button when no mailbox connection exists yet", async () => {
  mount();
  const panel = await screen.findByTestId("status-ms-unavailable");
  expect(panel.textContent).toContain("Connect Microsoft 365");
  expect(panel.textContent).toContain("Your TechDesk login is separate.");
  const btn = screen.getByTestId("button-reconnect-ms");
  fireEvent.click(btn);
  expect(mocks.openHomePage).toHaveBeenCalledOnce();
});

it("shows Reconnect Microsoft 365 when an existing token requires reconnection", async () => {
  mocks.ms = { configured: true, connected: false, reconnectRequired: true };
  mount();
  const panel = await screen.findByTestId("status-ms-unavailable");
  expect(panel.textContent).toContain("Reconnect Microsoft 365");
  expect(panel.textContent).toContain("Reconnect Microsoft 365 from TechDesk");
  expect(screen.getByTestId("button-reconnect-ms")).toBeTruthy();
});
