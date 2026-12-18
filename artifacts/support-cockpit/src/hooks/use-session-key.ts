import { useQuery } from "@tanstack/react-query";

/** Identity of the current signed-in session; workspace data is keyed by it. */
export function useSessionKey(): string | undefined {
  const { data } = useQuery({
    queryKey: ["session-user"],
    queryFn: async () => {
      const res = await fetch("/api/auth/user", { credentials: "same-origin" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { user: { id?: string; email?: string | null } | null };
      return body.user ? String(body.user.id ?? body.user.email ?? "") || null : null;
    },
    staleTime: Infinity,
    retry: false,
  });
  return data ?? undefined;
}
