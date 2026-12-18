import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getGetCrmSourceQueryKey, getGetCrmWorkspaceQueryKey, getListCasesQueryKey,
  searchCrmRecords, useGetCrmWorkspace, useGetCrmSource, useListCases,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import App from "../App";
import { resolveCases, type CrmData } from "../lib/crm";
import type { CaseRecord } from "../lib/types";

const empty: CrmData = { accounts: [], contacts: [], assets: [], serviceLocations: [] };
const combine = (older: CrmData, newer: CrmData): CrmData => ({
  accounts: merge(older.accounts, newer.accounts),
  contacts: merge(older.contacts, newer.contacts),
  assets: merge(older.assets, newer.assets),
  serviceLocations: merge(older.serviceLocations, newer.serviceLocations),
});
function merge<T extends { id: string }>(older: T[], newer: T[]): T[] {
  return [...new Map([...older, ...newer].map(record => [record.id, record])).values()];
}

/** Home/case reading never waits for, or downloads, the bulk CRM snapshot. */
export function WorkspaceBoot(props: {
  agentId: string; agentName: string; agentIdentity: string; onLogout: () => void;
}) {
  const client = useQueryClient();
  const cases = useListCases({ query: { queryKey: getListCasesQueryKey(), refetchInterval: 60_000 } });
  const scoped = useGetCrmWorkspace({ query: {
    queryKey: getGetCrmWorkspaceQueryKey(), staleTime: 30_000,
  } });
  // Status is informational only: a bulk-cache startup/refresh cannot block cases.
  const source = useGetCrmSource({ query: { queryKey: getGetCrmSourceQueryKey(), refetchInterval: 120_000 } });
  const [lookups, setLookups] = useState<CrmData>(empty);
  const previousCases = useRef(cases.data);
  useEffect(() => {
    if (cases.data && previousCases.current && cases.data !== previousCases.current) {
      void client.invalidateQueries({ queryKey: getGetCrmWorkspaceQueryKey() });
    }
    previousCases.current = cases.data;
  }, [cases.data, client]);

  const lookup = useCallback<NonNullable<CrmData["lookup"]>>(async (kind, query, accountId) => {
    const data = await searchCrmRecords({ kind, q: query, ...(accountId ? { accountId } : {}) });
    setLookups(previous => combine(previous, data));
    const options = kind === "account" ? data.accounts.map(r => ({ id: r.id, label: r.name }))
      : kind === "contact" ? data.contacts.map(r => ({
        id: r.id, label: r.name,
        sublabel: `${data.accounts.find(a => a.id === r.accountId)?.name ?? r.accountId} · ${r.phone}`,
      })) : data.assets.map(r => ({ id: r.id, label: r.name, sublabel: `S/N ${r.serialNumber}` }));
    return { options, truncated: data.truncated };
  }, []);
  const crm = useMemo<CrmData>(() => ({
    ...combine(lookups, scoped.data ?? empty), lookup, remote: true,
  }), [lookups, scoped.data, lookup]);
  const resolved = useMemo(() => resolveCases((cases.data ?? []) as CaseRecord[], crm), [cases.data, crm]);

  if ((!cases.data && cases.isError) || (!scoped.data && scoped.isError)) return <div role="alert" className="p-6 space-y-3">
    <h1 className="text-lg font-semibold">Unable to load case information</h1>
    <p>{String((cases.error ?? scoped.error)?.message ?? "Please retry.")}</p>
    <button className="text-primary underline" onClick={() => { void cases.refetch(); void scoped.refetch(); }}>Retry</button>
  </div>;
  if (!cases.data || !scoped.data) return <div role="status" className="p-6 text-sm text-muted-foreground">Loading your cases and linked customer details…</div>;
  return <>
    {(cases.isError || scoped.isError) && <div role="alert" className="fixed bottom-3 left-3 right-3 z-[10002] rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
      Customer/case refresh failed. Previously loaded details remain visible; unsaved edits are preserved.
      <button className="ml-2 underline" onClick={() => { void cases.refetch(); void scoped.refetch(); }}>Retry refresh</button>
    </div>}
    <App {...props} cases={resolved} crm={crm} crmSource={source.data} />
  </>;
}
