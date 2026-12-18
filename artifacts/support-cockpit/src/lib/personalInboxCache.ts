import { useEffect, useRef } from "react";
import type { QueryClient } from "@tanstack/react-query";

export function personalTriageQueryKey(agentId: string): readonly ["personal-email-triage", string] {
  return ["personal-email-triage", agentId];
}

export function personalTriageChangesQueryKey(agentId: string): readonly ["personal-email-triage-changes", string] {
  return ["personal-email-triage-changes", agentId];
}

/**
 * Clear only the departing agent's private mailbox caches after an account
 * transition. The current agent's queries are created during render, so
 * removing them here would detach their active observers and cancel refreshes.
 */
export function useClearPreviousPersonalInboxCache(agentId: string, queryClient: QueryClient): void {
  const previousAgentIdRef = useRef<string | null>(null);

  useEffect(() => {
    const previousAgentId = previousAgentIdRef.current;
    previousAgentIdRef.current = agentId;
    if (!previousAgentId || previousAgentId === agentId) return;

    queryClient.removeQueries({
      queryKey: personalTriageQueryKey(previousAgentId),
      exact: true,
    });
    queryClient.removeQueries({
      queryKey: personalTriageChangesQueryKey(previousAgentId),
      exact: true,
    });
  }, [agentId, queryClient]);
}