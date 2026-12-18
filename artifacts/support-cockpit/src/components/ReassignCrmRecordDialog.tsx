import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getListCrmContactsQueryKey, getListCrmAssetsQueryKey, useReassignCrmContact, useReassignCrmAsset } from "@workspace/api-client-react";
import type { CrmAsset, CrmContact } from "@workspace/api-client-react";
import type { CrmData } from "../lib/crm";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { combineCrm, CrmSearchStatus, crmRecordsChanged, useCrmSearch } from "../lib/crm-search";

export function ReassignCrmRecordDialog({ kind, record, crm: baseCrm, onClose, onMoved }: {
  kind: "contact" | "asset";
  record: CrmContact | CrmAsset;
  crm: CrmData;
  onClose: () => void;
  onMoved: (accountId: string, record?: CrmContact | CrmAsset) => void;
}) {
  const [query, setQuery] = useState("");
  const [targetId, setTargetId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const client = useQueryClient();
  const moveContact = useReassignCrmContact();
  const moveAsset = useReassignCrmAsset();
  const search = useCrmSearch({ kind: "account", q: query }, Boolean(baseCrm.remote));
  const [targetRecord, setTargetRecord] = useState<CrmData["accounts"][number] | null>(null);
  const crm = { ...baseCrm, ...combineCrm(baseCrm, search.data) };
  const from = crm.accounts.find(a => a.id === record.accountId);
  const target = targetRecord ?? crm.accounts.find(a => a.id === targetId);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (baseCrm.remote) return search.data.accounts.filter(a => a.id !== record.accountId);
    const found: CrmData["accounts"] = [];
    for (const account of crm.accounts) {
      if (account.id === record.accountId) continue;
      if (![account.name, account.accountNumberUs, account.accountNumberUk, account.id].some(v => v?.toLowerCase().includes(term))) continue;
      found.push(account);
      if (found.length === 25) break;
    }
    return found;
  }, [crm.accounts, query, record.accountId, baseCrm.remote, search.data.accounts]);
  useEffect(() => { setConfirmed(false); }, [record.accountId]);

  async function submit() {
    if (!target || target.id === record.accountId || !confirmed || inFlight.current) return;
    inFlight.current = true; setPending(true); setError(null);
    const key = kind === "contact" ? getListCrmContactsQueryKey() : getListCrmAssetsQueryKey();
    try {
      const args = { recordId: record.id, data: { accountId: target.id, expectedAccountId: record.accountId } };
      const result = kind === "contact" ? await moveContact.mutateAsync(args) : await moveAsset.mutateAsync(args);
      client.setQueryData<(CrmContact | CrmAsset)[]>(key, old => old?.map(r => r.id === result.id ? result : r));
      void client.invalidateQueries({ queryKey: key });
      crmRecordsChanged();
      onMoved(result.accountId, result);
      onClose();
    } catch (cause) {
      const detail = cause as { data?: { error?: string }; status?: number };
      setError(detail.data?.error ?? (cause instanceof Error ? cause.message : "Could not confirm the move. Refresh Customer Lookup before retrying."));
      // The server also refreshes its effective record on a conflicting move.
      if (detail.status === 409) { void client.invalidateQueries({ queryKey: key }); crmRecordsChanged(); }
    } finally { inFlight.current = false; setPending(false); }
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-w-lg" data-testid="dialog-reassign-crm">
        <DialogHeader>
          <DialogTitle>Reassign {kind === "contact" ? "Contact" : "Asset"}</DialogTitle>
          <DialogDescription>Move this record in TechDesk only. Dynamics and existing case accounts will not change.</DialogDescription>
        </DialogHeader>
        <p className="text-sm"><strong>{record.name}</strong><br />Current account: {from?.name ?? record.accountId}</p>
        <label className="space-y-1 text-sm font-medium">
          Destination account
          <input autoFocus value={query} disabled={pending} onChange={e => setQuery(e.target.value)} placeholder="Search account name or US/UK account number" className="w-full rounded-md border border-input bg-background px-3 py-2" data-testid="input-reassign-account-search" />
        </label>
        <div className="max-h-52 overflow-y-auto rounded-md border border-border p-2" role="radiogroup" aria-label="Destination account">
          {matches.map(account => (
            <label key={account.id} className="flex cursor-pointer gap-2 rounded p-2 text-sm hover:bg-muted">
              <input type="radio" name="destination-account" value={account.id} disabled={pending} checked={targetId === account.id} onChange={() => { setTargetId(account.id); setTargetRecord(account); setConfirmed(false); setError(null); }} data-testid={`reassign-account-${account.id}`} />
              <span>{account.name}<span className="block text-xs text-muted-foreground">US: {account.accountNumberUs || "—"} · UK: {account.accountNumberUk || "—"}</span></span>
            </label>
          ))}
          {!matches.length && <p className="p-2 text-sm text-muted-foreground">No matching accounts.</p>}
          {baseCrm.remote && <CrmSearchStatus search={search} label="accounts" />}
        </div>
        <p className="text-xs text-muted-foreground">{baseCrm.remote ? "Search or load more to find another account." : "Up to 25 matches are shown. Refine the search to find another account."}{kind === "asset" && " A service location belonging to the old account will not be carried across."}</p>
        {target && target.id !== record.accountId && (
          <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={confirmed} disabled={pending} onChange={e => setConfirmed(e.target.checked)} data-testid="checkbox-confirm-reassign" />
            <span>Confirm move from <strong>{from?.name ?? record.accountId}</strong> to <strong>{target.name}</strong>.</span>
          </label>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={pending} className="rounded-md border px-3 py-2 text-sm" data-testid="button-cancel-reassign">Cancel</button>
          <button type="button" onClick={() => void submit()} disabled={pending || !confirmed || !target || target.id === record.accountId} className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50" data-testid="button-confirm-reassign">{pending ? "Moving…" : "Confirm reassignment"}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
