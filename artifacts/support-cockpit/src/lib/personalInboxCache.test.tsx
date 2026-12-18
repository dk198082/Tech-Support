import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  personalTriageChangesQueryKey,
  personalTriageQueryKey,
  useClearPreviousPersonalInboxCache,
} from "./personalInboxCache";

function PersonalInboxProbe({
  agentId,
  queryClient,
  loadInbox,
  loadChangeMarker,
}: {
  agentId: string;
  queryClient: QueryClient;
  loadInbox: (agentId: string) => Promise<string>;
  loadChangeMarker: (agentId: string) => Promise<number>;
}) {
  useClearPreviousPersonalInboxCache(agentId, queryClient);
  const inbox = useQuery({
    queryKey: personalTriageQueryKey(agentId),
    queryFn: () => loadInbox(agentId),
    staleTime: 0,
  });
  const changes = useQuery({
    queryKey: personalTriageChangesQueryKey(agentId),
    queryFn: () => loadChangeMarker(agentId),
    refetchInterval: 5_000,
    staleTime: 0,
  });

  return (
    <div>
      <span data-testid="inbox">{inbox.data ?? "loading"}</span>
      <span data-testid="change-marker">{changes.data ?? "loading"}</span>
    </div>
  );
}

describe("personal inbox cache isolation", () => {
  it("removes the departing agent's queries while retaining the active agent's inbox and marker queries", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const loadInbox = vi.fn(async (agentId: string) => `inbox-${agentId}`);
    const loadChangeMarker = vi.fn(async (agentId: string) => agentId === "agent-b" ? 200 : 100);

    const { rerender, unmount } = render(
      <QueryClientProvider client={queryClient}>
        <PersonalInboxProbe
          agentId="agent-a"
          queryClient={queryClient}
          loadInbox={loadInbox}
          loadChangeMarker={loadChangeMarker}
        />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("inbox")).toHaveTextContent("inbox-agent-a"));
    await waitFor(() => expect(screen.getByTestId("change-marker")).toHaveTextContent("100"));

    rerender(
      <QueryClientProvider client={queryClient}>
        <PersonalInboxProbe
          agentId="agent-b"
          queryClient={queryClient}
          loadInbox={loadInbox}
          loadChangeMarker={loadChangeMarker}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("inbox")).toHaveTextContent("inbox-agent-b"));
    await waitFor(() => expect(screen.getByTestId("change-marker")).toHaveTextContent("200"));
    await waitFor(() => {
      expect(queryClient.getQueryData(personalTriageQueryKey("agent-a"))).toBeUndefined();
      expect(queryClient.getQueryData(personalTriageChangesQueryKey("agent-a"))).toBeUndefined();
    });
    expect(queryClient.getQueryData(personalTriageQueryKey("agent-b"))).toBe("inbox-agent-b");
    expect(queryClient.getQueryData(personalTriageChangesQueryKey("agent-b"))).toBe(200);
    expect(loadInbox).toHaveBeenCalledWith("agent-b");
    expect(loadChangeMarker).toHaveBeenCalledWith("agent-b");

    unmount();
    queryClient.clear();
  });
});