import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InboxMode } from "../lib/mailbox-api";
import {
  DEFAULT_PREFERENCES, createSignature, deleteDraft, deleteSignature, fetchWorkspace, setMessageRead,
  updatePreferences, updateSignature, type WorkspaceData, type WorkspacePreferences,
} from "../lib/email-workspace-api";

/** Keyed by session identity so one agent's settings are never served to another. */
export const workspaceKey = (mode: InboxMode, sessionKey: string) => ["email-workspace", mode, sessionKey] as const;

export function useEmailWorkspace(mode: InboxMode, sessionKey: string | undefined, enabled = true) {
  const key = sessionKey ?? "anonymous";
  const query = useQuery({
    queryKey: workspaceKey(mode, key),
    queryFn: () => fetchWorkspace(mode),
    enabled: enabled && Boolean(sessionKey),
    staleTime: 60_000,
    retry: false,
  });
  return {
    ...query,
    workspace: query.data,
    preferences: query.data?.preferences ?? DEFAULT_PREFERENCES,
    signatures: query.data?.signatures ?? [],
    drafts: query.data?.drafts,
    settled: query.isSuccess || query.isError || !enabled || !sessionKey,
  };
}

export function useWorkspaceMutations(mode: InboxMode, sessionKey: string | undefined) {
  const queryClient = useQueryClient();
  const key = workspaceKey(mode, sessionKey ?? "anonymous");
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: key }), [queryClient, key.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const patch = (fn: (data: WorkspaceData) => WorkspaceData) =>
    queryClient.setQueryData<WorkspaceData>(key, (old: WorkspaceData | undefined) => (old ? fn(old) : old));

  const savePreferences = useMutation({
    mutationFn: (p: Partial<WorkspacePreferences>) => updatePreferences(mode, p),
    onSuccess: preferences => patch(d => ({ ...d, preferences })),
  });
  const saveSignature = useMutation({
    mutationFn: (input: { id?: string; name: string; html: string; revision?: number }) =>
      input.id ? updateSignature(mode, input.id, { name: input.name, html: input.html, revision: input.revision ?? 0 })
        : createSignature(mode, { name: input.name, html: input.html }),
    onSuccess: () => { void refresh(); },
  });
  const removeSignature = useMutation({
    mutationFn: (input: { id: string; revision: number }) => deleteSignature(mode, input.id, input.revision),
    onSuccess: () => { void refresh(); },
  });
  const removeDraft = useMutation({
    mutationFn: (input: { id: string; revision: number }) => deleteDraft(mode, input.id, input.revision),
    onSuccess: () => { void refresh(); },
  });
  return { savePreferences, saveSignature, removeSignature, removeDraft, refresh };
}

type PagesData = { pages: Array<{ items: Array<{ graphMessageId: string; isRead?: boolean }> }>; pageParams: unknown[] };

/** Round-trips read state through Microsoft 365, then patches list caches and refreshes folder counts. */
export function useMessageReadState(mode: InboxMode) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { messageId: string; isRead: boolean }) => setMessageRead(mode, input.messageId, input.isRead),
    onSuccess: (result, input) => {
      queryClient.setQueriesData<unknown>({ queryKey: ["mailbox", mode] }, (old: unknown) => {
        const data = old as PagesData | undefined;
        if (!data || !Array.isArray(data.pages)) return old;
        return {
          ...data,
          pages: data.pages.map(page => ({
            ...page,
            items: page.items.map(item => item.graphMessageId === input.messageId ? { ...item, isRead: result.isRead } : item),
          })),
        };
      });
      void queryClient.invalidateQueries({ queryKey: ["mailbox", mode, "folders"] });
    },
  });
}
