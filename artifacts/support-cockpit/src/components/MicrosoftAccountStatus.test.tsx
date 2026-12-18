import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({
  status: {
    configured: true,
    connected: false,
    reconnectRequired: false,
    email: null as string | null,
    displayName: null as string | null,
  },
  disconnectMutate: vi.fn(),
}));

vi.mock("@workspace/api-client-react", () => ({
  getGetMicrosoftAuthStatusQueryKey: () => ["/api/auth/microsoft/status"],
  useGetMicrosoftAuthStatus: () => ({ data: mocks.status }),
  useDisconnectMicrosoftAccount: () => ({
    mutate: mocks.disconnectMutate,
    isPending: false,
  }),
}));

import {
  MicrosoftAccountStatusDot,
  MicrosoftConnectionBanner,
  MicrosoftConnectionMenuSection,
} from "./MicrosoftAccountStatus";

afterEach(() => {
  cleanup();
  mocks.status = {
    configured: true,
    connected: false,
    reconnectRequired: false,
    email: null,
    displayName: null,
  };
  mocks.disconnectMutate.mockReset();
  vi.restoreAllMocks();
});

function withQuery(node: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
}

describe("MicrosoftAccountStatus controls", () => {
  it("shows Connect Microsoft 365 in the account menu, top banner, and avatar dot when not connected", () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    withQuery(
      <>
        <MicrosoftAccountStatusDot />
        <MicrosoftConnectionMenuSection />
        <MicrosoftConnectionBanner />
      </>,
    );

    expect(screen.getByTestId("indicator-ms-disconnected")).toBeTruthy();
    expect(screen.getByTestId("badge-ms-status-disconnected").textContent).toContain("Not connected");
    expect(screen.getByTestId("btn-account-connect-microsoft").textContent).toContain("Connect Microsoft 365");
    expect(screen.getByTestId("banner-microsoft-disconnected").textContent).toContain("Microsoft 365 is not connected");

    fireEvent.click(screen.getByTestId("btn-banner-connect-microsoft"));
    expect(openSpy).toHaveBeenCalledWith("/api/auth/microsoft/begin", "microsoft-oauth", expect.any(String));

    fireEvent.click(screen.getByTestId("btn-banner-dismiss-microsoft"));
    expect(screen.queryByTestId("banner-microsoft-disconnected")).toBeNull();
  });

  it("shows Reconnect Microsoft 365 when an existing connection expired", () => {
    mocks.status = { configured: true, connected: false, reconnectRequired: true, email: "bb@example.com", displayName: "BB" };
    withQuery(
      <>
        <MicrosoftConnectionMenuSection />
        <MicrosoftConnectionBanner />
      </>,
    );

    expect(screen.getByTestId("badge-ms-status-disconnected").textContent).toContain("Reconnect needed");
    expect(screen.getByTestId("btn-account-connect-microsoft").textContent).toContain("Reconnect Microsoft 365");
    expect(screen.getByTestId("btn-banner-connect-microsoft").textContent).toContain("Reconnect Microsoft 365");
  });

  it("hides the banner and dot and shows Connected + email in the account menu when connected", () => {
    mocks.status = { configured: true, connected: true, reconnectRequired: false, email: "bb@example.com", displayName: "BB" };
    withQuery(
      <>
        <MicrosoftAccountStatusDot />
        <MicrosoftConnectionMenuSection />
        <MicrosoftConnectionBanner />
      </>,
    );

    expect(screen.queryByTestId("indicator-ms-disconnected")).toBeNull();
    expect(screen.queryByTestId("banner-microsoft-disconnected")).toBeNull();
    expect(screen.getByTestId("badge-ms-status-connected").textContent).toContain("Connected");
    expect(screen.getByTestId("account-menu-ms-section").textContent).toContain("bb@example.com");

    fireEvent.click(screen.getByTestId("btn-account-disconnect-microsoft"));
    fireEvent.click(screen.getByTestId("btn-account-disconnect-confirm"));
    expect(mocks.disconnectMutate).toHaveBeenCalledOnce();
  });

  it("renders nothing without a QueryClientProvider so standalone NavBar tests stay safe", () => {
    const { container } = render(
      <>
        <MicrosoftAccountStatusDot />
        <MicrosoftConnectionMenuSection />
        <MicrosoftConnectionBanner />
      </>,
    );
    expect(container.textContent).toBe("");
  });
});
