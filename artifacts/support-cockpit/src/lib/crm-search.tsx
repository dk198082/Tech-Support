import { useEffect, useMemo, useRef, useState } from "react";
import { searchCrmRecords, type CrmWorkspaceData, type SearchCrmRecordsParams } from "@workspace/api-client-react";
import type { CrmData } from "./crm";

export const emptyCrm: CrmData = { accounts: [], contacts: [], assets: [], serviceLocations: [] };
const noPages: CrmWorkspaceData[] = [];
export function combineCrm(...datasets: CrmData[]): CrmData {
  const merge = <T extends { id: string }>(records: T[][]) => [...new Map(records.flat().map(r => [r.id, r])).values()];
  return {
    accounts: merge(datasets.map(d => d.accounts)), contacts: merge(datasets.map(d => d.contacts)),
    assets: merge(datasets.map(d => d.assets)), serviceLocations: merge(datasets.map(d => d.serviceLocations)),
  };
}

/** Invalidates mounted bounded searches, not the retired bulk collection endpoints. */
export function crmRecordsChanged() { window.dispatchEvent(new Event("crm-records-changed")); }

/** Pages are fetched only on demand. Changed queries/scopes never display or
 * accept late results from the previous request. Refresh failures retain data. */
export function useCrmSearch(params: SearchCrmRecordsParams, enabled: boolean) {
  const key = JSON.stringify(params);
  const [request, setRequest] = useState({ key, offset: 0 });
  const offset = request.key === key ? request.offset : 0;
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    key: string; pages: CrmWorkspaceData[]; error: Error | null; loading: boolean;
  }>({ key: "", pages: [], error: null, loading: false });
  const snapshot = useRef(state);
  snapshot.current = state;
  const previous = useRef({ key, revision });
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setRevision(v => v + 1);
    window.addEventListener("crm-records-changed", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => { window.clearInterval(timer); window.removeEventListener("crm-records-changed", refresh); };
  }, [key, enabled]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const refreshing = previous.current.key === key && previous.current.revision !== revision;
    previous.current = { key, revision };
    const existing = snapshot.current.key === key ? snapshot.current.pages : [];
    const offsets = refreshing && existing.length
      ? [0, ...existing.slice(0, -1).map(p => p.nextOffset!).filter(v => v !== null)]
      : [offset];
    setState(old => ({ key, pages: old.key === key ? old.pages : [], loading: true, error: null }));
    const timer = setTimeout(() => {
      void Promise.all(offsets.map(pageOffset => searchCrmRecords({ ...JSON.parse(key), offset: pageOffset }, { signal: controller.signal }))).then(pages => {
        if (controller.signal.aborted) return;
        setState(old => ({ key, pages: refreshing ? pages : offset === 0 ? pages
          : [...(old.key === key ? old.pages.filter((_, i) => i === 0 || old.pages[i - 1].nextOffset! < offset) : []), ...pages],
          error: null, loading: false }));
      }).catch(error => {
        if (!controller.signal.aborted) setState(old => ({ ...old, loading: false, error: error instanceof Error ? error : new Error("CRM search failed.") }));
      });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, enabled, offset, revision]);
  // Closing a picker stops reads, not access to the account context needed by
  // a pending cross-account confirmation. A different query/scope still clears it.
  const pages = state.key === key ? state.pages : noPages;
  const nextOffset = pages.at(-1)?.nextOffset ?? null;
  const data = useMemo(() => combineCrm(...pages), [pages]);
  const counts = useMemo(() => pages.flatMap(p => p.recordCounts ?? []), [pages]);
  return {
    data, counts,
    loading: enabled && (state.key !== key || state.loading),
    error: enabled && state.key === key ? state.error : null, hasMore: enabled && nextOffset !== null,
    loadMore: () => { if (nextOffset !== null) setRequest({ key, offset: nextOffset }); },
    retry: () => setRevision(v => v + 1),
  };
}

/** Resolve analyzed IDs exactly, including records outside the first search page.
 * This is read-only: intake still requires the existing reviewed submit action. */
export async function readCrmSelection(ids: { accountId?: string | null; contactId?: string | null; assetId?: string | null }, signal?: AbortSignal): Promise<CrmData> {
  const result = await Promise.all((["account", "contact", "asset"] as const).flatMap(kind => {
    const recordId = ids[`${kind}Id`];
    return recordId ? [searchCrmRecords({ kind, q: "", recordId }, { signal })] : [];
  }));
  return { ...combineCrm(...result), remote: true };
}

export function CrmSearchStatus({ search, label = "results" }: {
  search: ReturnType<typeof useCrmSearch>; label?: string;
}) {
  return <>
    {search.loading && <p role="status" className="p-2 text-xs text-muted-foreground">Loading {label}…</p>}
    {search.error && <p role="alert" className="p-2 text-xs text-destructive">Could not load {label}. Previously loaded records remain visible. <button type="button" className="underline" onClick={search.retry}>Retry</button></p>}
    {search.hasMore && <button type="button" disabled={search.loading || Boolean(search.error)} className="w-full p-2 text-sm text-primary underline" onClick={search.loadMore}>Load more {label}</button>}
  </>;
}
