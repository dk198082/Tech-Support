import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Search,
  X,
  ArrowLeft,
  Building2,
  User,
  FileText,
  Phone,
  Mail,
  ChevronRight,
  Briefcase,
  Activity,
  HardDrive,
  MapPin,
  Plus,
} from "lucide-react";
import type { CrmData } from "../lib/crm";
import type { Case } from "../lib/types";
import { CreateCrmRecordDialog } from "./CreateCrmRecordDialog";
import { ReassignCrmRecordDialog } from "./ReassignCrmRecordDialog";
import { combineCrm, emptyCrm, CrmSearchStatus, useCrmSearch } from "../lib/crm-search";

export interface AccountsReportProps {
  crm: CrmData;
  cases: Case[];
  /** Account to open immediately when arriving from a case. */
  initialAccountId?: string | null;
  /** Shows a case-specific return action when opened from a Case Form. */
  returnToCaseId?: string | null;
  onSelectCase: (caseId: string) => void;
  onClose: () => void;
}

const ACCOUNT_PAGE_SIZE = 100;
type AccountSection = "contacts" | "cases" | "assets" | "locations";
const COLLAPSED_SECTIONS: Record<AccountSection, boolean> = {
  contacts: false,
  cases: false,
  assets: false,
  locations: false,
};

function AccountNumbers({ account }: { account: CrmData["accounts"][number] }) {
  return (
    <div className="mt-1 space-y-0.5 text-xs leading-tight text-muted-foreground">
      <div>Account Number (US): {account.accountNumberUs || "—"}</div>
      <div>Account Number (UK): {account.accountNumberUk || "—"}</div>
    </div>
  );
}

export function AccountsReport({ crm: baseCrm, cases, initialAccountId, returnToCaseId, onSelectCase, onClose }: AccountsReportProps) {
  const [createKind, setCreateKind] = useState<"contact" | "asset" | null>(null);
  const [moveKind, setMoveKind] = useState<"contact" | "asset" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleAccountCount, setVisibleAccountCount] = useState(ACCOUNT_PAGE_SIZE);
  const appliedInitialAccountId = useRef<string | null>(null);
  const [selection, setSelection] = useState<{
    accountId: string | null;
    contactId: string | null;
    caseId: string | null;
    assetId: string | null;
  }>({
    accountId: null,
    contactId: null,
    caseId: null,
    assetId: null,
  });
  const [expandedSections, setExpandedSections] = useState(COLLAPSED_SECTIONS);
  const remote = Boolean(baseCrm.remote);
  const directory = useCrmSearch({ kind: "directory", q: searchQuery }, remote);
  const accountId = selection.accountId ?? initialAccountId ?? undefined;
  const accountRead = useCrmSearch({ kind: "account", q: "", recordId: accountId }, remote && Boolean(accountId));
  const contactsRead = useCrmSearch({ kind: "contact", q: "", accountId }, remote && Boolean(accountId) && expandedSections.contacts);
  const assetsRead = useCrmSearch({ kind: "asset", q: "", accountId }, remote && Boolean(accountId) && expandedSections.assets);
  const locationsRead = useCrmSearch({ kind: "location", q: "", accountId }, remote && Boolean(accountId) && expandedSections.locations);
  const selectedContactRead = useCrmSearch({ kind: "contact", q: "", recordId: selection.contactId ?? undefined }, remote && Boolean(selection.contactId));
  const selectedAssetRead = useCrmSearch({ kind: "asset", q: "", recordId: selection.assetId ?? undefined }, remote && Boolean(selection.assetId));
  const [localChanges, setLocalChanges] = useState<CrmData>(emptyCrm);
  const crm = remote ? { ...baseCrm, ...combineCrm(baseCrm, directory.data, accountRead.data,
    contactsRead.data, assetsRead.data, locationsRead.data, selectedContactRead.data, selectedAssetRead.data, localChanges) } : baseCrm;
  useEffect(() => {
    // Mutation results bridge the refresh, but must not permanently mask a
    // later reassignment by another agent.
    const freshContacts = new Set([...contactsRead.data.contacts, ...selectedContactRead.data.contacts].map(r => r.id));
    const freshAssets = new Set([...assetsRead.data.assets, ...selectedAssetRead.data.assets].map(r => r.id));
    setLocalChanges(old => ({ ...old,
      contacts: old.contacts.filter(r => !freshContacts.has(r.id)),
      assets: old.assets.filter(r => !freshAssets.has(r.id)),
    }));
  }, [contactsRead.data, assetsRead.data, selectedContactRead.data, selectedAssetRead.data]);

  useEffect(() => {
    if (!initialAccountId || appliedInitialAccountId.current === initialAccountId) return;
    appliedInitialAccountId.current = initialAccountId;
    if (!crm.accounts.some(account => account.id === initialAccountId)) return;
    setSearchQuery("");
    setSelection({ accountId: initialAccountId, contactId: null, caseId: null, assetId: null });
    setExpandedSections(COLLAPSED_SECTIONS);
  }, [crm.accounts, initialAccountId]);

  // Calculate aggregates
  const accountStats = useMemo(() => {
    const stats = new Map<string, { totalCases: number; openCases: number; contacts: number; assets: number }>();

    for (const a of crm.accounts) {
      stats.set(a.id, { totalCases: 0, openCases: 0, contacts: 0, assets: 0 });
    }

    for (const c of cases) {
      const s = stats.get(c.accountId);
      if (s) {
        s.totalCases++;
        if (c.status !== "Closed") {
          s.openCases++;
        }
      }
    }

    for (const c of crm.contacts) {
      const s = stats.get(c.accountId);
      if (s) s.contacts++;
    }

    for (const a of crm.assets) {
      const s = stats.get(a.accountId);
      if (s) s.assets++;
    }
    if (remote) for (const count of directory.counts) {
      const s = stats.get(count.id);
      if (s) { s.contacts = count.contacts; s.assets = count.assets; }
    }

    return stats;
  }, [crm, cases]);

  const filteredAccounts = useMemo(() => {
    if (remote) return directory.data.accounts;
    const q = searchQuery.toLowerCase().trim();
    if (!q) return [...crm.accounts].sort((a, b) => a.name.localeCompare(b.name));

    const relatedAccountIds = new Set<string>();
    for (const contact of crm.contacts) {
      if (
        contact.name.toLowerCase().includes(q) ||
        contact.email?.toLowerCase().includes(q)
      ) {
        relatedAccountIds.add(contact.accountId);
      }
    }
    for (const asset of crm.assets) {
      if (
        asset.name.toLowerCase().includes(q) ||
        asset.serialNumber.toLowerCase().includes(q)
      ) {
        relatedAccountIds.add(asset.accountId);
      }
    }

    const matched = crm.accounts.filter(account =>
      account.name.toLowerCase().includes(q) ||
      account.accountNumberUs?.toLowerCase().includes(q) ||
      account.accountNumberUk?.toLowerCase().includes(q) ||
      account.id.toLowerCase().includes(q) ||
      relatedAccountIds.has(account.id)
    );
    return [...matched].sort((a, b) => a.name.localeCompare(b.name));
  }, [remote, directory.data.accounts, crm.accounts, crm.assets, crm.contacts, searchQuery]);
  const visibleAccounts = remote ? filteredAccounts : filteredAccounts.slice(0, visibleAccountCount);

  const selectedAccount = useMemo(() => {
    if (!selection.accountId) return null;
    return crm.accounts.find(a => a.id === selection.accountId) || null;
  }, [crm.accounts, selection.accountId]);

  const selectedContact = useMemo(() => {
    if (!selection.contactId) return null;
    return crm.contacts.find(c => c.id === selection.contactId) || null;
  }, [crm.contacts, selection.contactId]);

  const selectedCasePreview = useMemo(() => {
    if (!selection.caseId) return null;
    return cases.find(c => c.id === selection.caseId) || null;
  }, [cases, selection.caseId]);

  const selectedAsset = useMemo(() => {
    if (!selection.assetId) return null;
    return crm.assets.find(a => a.id === selection.assetId) || null;
  }, [crm.assets, selection.assetId]);

  // Follow a moved selected record, including changes refreshed from another agent.
  useEffect(() => {
    const record = selectedContact ?? selectedAsset;
    if (record && record.accountId !== selection.accountId) {
      setSelection(current => ({ ...current, accountId: record.accountId }));
      setExpandedSections(current => ({ ...current, [selectedContact ? "contacts" : "assets"]: true }));
    }
  }, [selectedContact, selectedAsset, selection.accountId]);

  const selectedAssetLocation = useMemo(() => {
    if (!selectedAsset?.serviceLocationId) return null;
    return crm.serviceLocations.find(l => l.id === selectedAsset.serviceLocationId) || null;
  }, [crm.serviceLocations, selectedAsset]);

  const accountContacts = useMemo(() => {
    if (!selection.accountId) return [];
    return (remote ? combineCrm(contactsRead.data, localChanges).contacts : crm.contacts)
      .filter(c => c.accountId === selection.accountId)
      .sort(compareContactsByLastName);
  }, [crm.contacts, selection.accountId, remote, contactsRead.data, localChanges]);

  const accountCases = useMemo(() => {
    if (!selection.accountId) return [];
    return cases.filter(c => c.accountId === selection.accountId);
  }, [cases, selection.accountId]);

  const accountAssets = useMemo(() => {
    if (!selection.accountId) return [];
    return (remote ? combineCrm(assetsRead.data, localChanges).assets : crm.assets).filter(a => a.accountId === selection.accountId);
  }, [crm.assets, selection.accountId, remote, assetsRead.data, localChanges]);

  const accountServiceLocations = useMemo(() => {
    if (!selection.accountId) return [];
    return (remote ? locationsRead.data.serviceLocations : crm.serviceLocations).filter(sl => sl.accountId === selection.accountId && (sl.statecode ?? 0) === 0);
  }, [crm.serviceLocations, selection.accountId, remote, locationsRead.data]);

  const contactCases = useMemo(() => {
    if (!selection.contactId) return [];
    return cases.filter(c => c.contactId === selection.contactId);
  }, [cases, selection.contactId]);

  const assetCases = useMemo(() => {
    if (!selection.assetId) return [];
    return cases.filter(c => c.assetId === selection.assetId);
  }, [cases, selection.assetId]);

  const handleSelectAccount = (accountId: string) => {
    setSelection({ accountId, contactId: null, caseId: null, assetId: null });
    setExpandedSections(COLLAPSED_SECTIONS);
  };

  const handleSelectContact = (contactId: string) => {
    setSelection(prev => ({ ...prev, contactId, caseId: null, assetId: null }));
  };

  const handleSelectAsset = (assetId: string) => {
    setSelection(prev => ({ ...prev, contactId: null, caseId: null, assetId }));
  };

  const handleCaseClick = (caseId: string) => {
    setSelection(prev => ({ ...prev, caseId }));
  };

  const toggleSection = (section: AccountSection) => {
    setExpandedSections(current => {
      if (section === "contacts" && current.contacts) {
        setSelection(selected => ({ ...selected, contactId: null, caseId: null }));
      }
      if (section === "cases" && current.cases) {
        setSelection(selected => ({ ...selected, caseId: null }));
      }
      if (section === "assets" && current.assets) {
        setSelection(selected => ({ ...selected, assetId: null, caseId: null }));
      }
      return { ...current, [section]: !current[section] };
    });
  };

  return (
    <div
      role="region"
      aria-label="Accounts Directory"
      className="flex-1 min-h-0 bg-background flex flex-col shadow-2xl animate-in fade-in duration-200"
      data-testid="accounts-report"
    >
      {/* Header */}
      <header className="flex-none h-14 border-b border-white/10 flex items-center justify-between px-4 bg-[#1E2761] text-white shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded bg-white/10 flex items-center justify-center">
            <Briefcase className="w-4 h-4 text-white" />
          </div>
          <h2 className="font-semibold text-xl tracking-tight">Accounts Directory</h2>
        </div>
        {returnToCaseId ? (
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-semibold text-white/90 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/50"
            data-testid="button-return-to-case"
            title={`Return to Case ${returnToCaseId}`}
          >
            <ArrowLeft className="h-4 w-4" />
            Return to Case {returnToCaseId}
          </button>
        ) : (
          <button
            onClick={onClose}
            className="p-2 hover:bg-white/10 rounded-md transition-colors text-white/70 hover:text-white"
            data-testid="button-close-report"
            title="Close Directory"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </header>
      {remote && <div className="shrink-0">
        <CrmSearchStatus search={accountRead} label="account details" />
        <CrmSearchStatus search={selectedContactRead} label="contact details" />
        <CrmSearchStatus search={selectedAssetRead} label="asset details" />
      </div>}

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Column 1: Accounts List */}
        <div
          className={`w-full md:w-[320px] lg:w-[360px] flex-col border-r border-border bg-card shrink-0
            ${selection.accountId ? "hidden md:flex" : "flex"}
          `}
        >
          <div className="p-3 border-b border-border bg-card shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search accounts, account numbers, contacts, emails, assets, or serial numbers..."
                className="w-full pl-9 pr-3 py-2.5 bg-muted/50 border border-input rounded-md text-base focus:outline-none focus:bg-background focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setVisibleAccountCount(ACCOUNT_PAGE_SIZE);
                }}
                data-testid="input-search-accounts"
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground" data-testid="text-account-result-count">
              Showing {visibleAccounts.length.toLocaleString()}{remote ? (directory.hasMore ? "+" : "") : ` of ${filteredAccounts.length.toLocaleString()}`} accounts
            </p>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {visibleAccounts.map((account) => {
              const isSelected = selection.accountId === account.id;
              const stats = accountStats.get(account.id);
              return (
                <button
                  key={account.id}
                  onClick={() => handleSelectAccount(account.id)}
                  className={`w-full text-left p-3.5 rounded-lg border transition-all flex flex-col gap-2.5 ${
                    isSelected
                      ? "bg-primary/5 border-primary/30 ring-1 ring-primary/20 shadow-sm"
                      : "bg-card border-transparent hover:bg-muted/50 hover:border-border"
                  }`}
                  data-testid={`button-account-${account.id}`}
                >
                  <div className="flex justify-between items-start w-full gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="block font-medium text-base text-foreground truncate">
                        {account.name}
                      </span>
                      <AccountNumbers account={account} />
                    </div>
                    {stats && stats.openCases > 0 && (
                      <span className="shrink-0 inline-flex items-center justify-center px-2 py-0.5 rounded text-xs font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-1 ring-amber-500/20">
                        {stats.openCases} open
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground font-medium">
                    <span className="flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5" /> {stats?.contacts || 0}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <HardDrive className="w-3.5 h-3.5" /> {stats?.assets || 0}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5" /> {stats?.totalCases || 0}
                    </span>
                  </div>
                </button>
              );
            })}
            {filteredAccounts.length === 0 && !directory.loading && !directory.error && (
              <div className="p-8 text-center text-muted-foreground text-base flex flex-col items-center">
                <Building2 className="w-8 h-8 mb-2 opacity-20" />
                <p>No accounts found matching "{searchQuery}"</p>
              </div>
            )}
            {remote && <CrmSearchStatus search={directory} label="accounts" />}
            {visibleAccounts.length < filteredAccounts.length && (
              <button
                type="button"
                onClick={() => setVisibleAccountCount(count => count + ACCOUNT_PAGE_SIZE)}
                className="w-full rounded-md border border-border bg-card px-3 py-3 text-base font-medium text-primary hover:bg-muted transition-colors"
                data-testid="button-load-more-accounts"
              >
                Load more accounts
              </button>
            )}
          </div>
        </div>

        {/* Column 2: Account Detail */}
        {selectedAccount ? (
          <div
            className={`w-full md:w-[350px] lg:w-[400px] flex-col border-r border-border bg-background shrink-0
              ${!selection.accountId ? "hidden" : ""}
              ${selection.contactId || selection.caseId || selection.assetId ? "hidden lg:flex" : "flex"}
            `}
          >
            <div className="p-4 border-b border-border bg-card shrink-0 flex items-start gap-2" data-testid="account-detail-header">
              <button
                className="md:hidden p-1.5 -ml-2 mr-1 hover:bg-muted rounded-md text-muted-foreground hover:text-foreground"
                onClick={() => setSelection({ accountId: null, contactId: null, caseId: null, assetId: null })}
                data-testid="button-back-to-accounts"
                title="Back to Accounts"
              >
                <ChevronRight className="w-5 h-5 rotate-180" />
              </button>
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold text-lg text-foreground leading-tight break-words">
                  {selectedAccount.name}
                </h3>
                <AccountNumbers account={selectedAccount} />
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5" data-testid="account-create-actions">
                <button
                  type="button"
                  onClick={() => setCreateKind("contact")}
                  className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/5 px-2 py-1.5 text-xs font-semibold text-primary hover:bg-primary/10 whitespace-nowrap"
                  data-testid="button-create-account-contact"
                >
                  <Plus className="h-3.5 w-3.5" /> New Contact
                </button>
                <button
                  type="button"
                  onClick={() => setCreateKind("asset")}
                  className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/5 px-2 py-1.5 text-xs font-semibold text-primary hover:bg-primary/10 whitespace-nowrap"
                  data-testid="button-create-account-asset"
                >
                  <Plus className="h-3.5 w-3.5" /> New Asset
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              {/* Contacts Section */}
              <div className="p-4 border-b border-border">
                <SectionHeader
                  icon={<User className="w-3.5 h-3.5" />}
                  label="Contacts"
                  count={accountContacts.length}
                  expanded={expandedSections.contacts}
                  onToggle={() => toggleSection("contacts")}
                  testId="button-toggle-contacts"
                />
                {expandedSections.contacts && <div className="mt-3 space-y-1.5">
                  {accountContacts.map((contact) => {
                    const isSelected = selection.contactId === contact.id;
                    return (
                      <button
                        key={contact.id}
                        onClick={() => handleSelectContact(contact.id)}
                        className={`w-full text-left p-3 rounded-md border flex items-center justify-between transition-colors ${
                          isSelected
                            ? "bg-secondary border-secondary-border shadow-sm"
                            : "bg-card border-border hover:bg-muted/60"
                        }`}
                        data-testid={`button-contact-${contact.id}`}
                      >
                        <div className="flex flex-col truncate pr-2 min-w-0">
                          <span className="text-base font-medium text-foreground truncate">
                            {contact.name}
                          </span>
                          {(contact.email || contact.phone) && (
                            <span className="text-sm text-muted-foreground truncate mt-0.5">
                              {contact.email || contact.phone}
                            </span>
                          )}
                        </div>
                        <ChevronRight
                          className={`w-4 h-4 shrink-0 ${
                            isSelected ? "text-foreground" : "text-muted-foreground/50"
                          }`}
                        />
                      </button>
                    );
                  })}
                  {remote && <CrmSearchStatus search={contactsRead} label="contacts" />}
                  {accountContacts.length === 0 && !contactsRead.loading && !contactsRead.error && (
                    <div className="flex flex-col items-center justify-center p-6 text-center border border-dashed border-border rounded-lg bg-muted/10">
                      <User className="w-8 h-8 text-muted-foreground/30 mb-2" />
                      <p className="text-base font-medium text-muted-foreground">No contacts</p>
                      <p className="text-sm text-muted-foreground/70 mt-0.5">No contacts are recorded for this account.</p>
                    </div>
                  )}
                </div>}
              </div>

              {/* Cases Section */}
              <div className="p-4 border-b border-border">
                <SectionHeader
                  icon={<Activity className="w-3.5 h-3.5" />}
                  label="Cases"
                  count={accountCases.length}
                  expanded={expandedSections.cases}
                  onToggle={() => toggleSection("cases")}
                  testId="button-toggle-cases"
                />
                {expandedSections.cases && <div className="mt-3 space-y-2.5">
                  {accountCases.map((c) => (
                    <CaseCard
                      key={c.id}
                      c={c}
                      isSelected={selection.caseId === c.id}
                      onSelectCase={handleCaseClick}
                    />
                  ))}
                  {accountCases.length === 0 && (
                    <div className="flex flex-col items-center justify-center p-6 text-center border border-dashed border-border rounded-lg bg-muted/10">
                      <Activity className="w-8 h-8 text-muted-foreground/30 mb-2" />
                      <p className="text-base font-medium text-muted-foreground">No cases</p>
                      <p className="text-sm text-muted-foreground/70 mt-0.5">No cases are logged for this account.</p>
                    </div>
                  )}
                </div>}
              </div>

              {/* Assets Section */}
              <div className="p-4 border-b border-border">
                <SectionHeader
                  icon={<HardDrive className="w-3.5 h-3.5" />}
                  label="Assets"
                  count={accountAssets.length}
                  expanded={expandedSections.assets}
                  onToggle={() => toggleSection("assets")}
                  testId="button-toggle-assets"
                />
                {expandedSections.assets && <div className="mt-3 space-y-1.5">
                  {accountAssets.map((asset) => {
                    const isSelected = selection.assetId === asset.id;
                    return (
                      <button
                        key={asset.id}
                        onClick={() => handleSelectAsset(asset.id)}
                        className={`w-full text-left p-3 rounded-md border flex items-center justify-between transition-colors ${
                          isSelected
                            ? "bg-secondary border-secondary-border shadow-sm"
                            : "bg-card border-border hover:bg-muted/60"
                        }`}
                        data-testid={`button-asset-${asset.id}`}
                      >
                        <div className="flex flex-col truncate pr-2 min-w-0">
                          <span className="text-base font-medium text-foreground truncate">
                            {asset.name}
                          </span>
                          <span className="text-sm text-muted-foreground font-mono mt-0.5 truncate">
                            SN: {asset.serialNumber}
                          </span>
                        </div>
                        <ChevronRight
                          className={`w-4 h-4 shrink-0 ${
                            isSelected ? "text-foreground" : "text-muted-foreground/50"
                          }`}
                        />
                      </button>
                    );
                  })}
                  {remote && <CrmSearchStatus search={assetsRead} label="assets" />}
                  {accountAssets.length === 0 && !assetsRead.loading && !assetsRead.error && (
                    <div className="flex flex-col items-center justify-center p-6 text-center border border-dashed border-border rounded-lg bg-muted/10">
                      <HardDrive className="w-8 h-8 text-muted-foreground/30 mb-2" />
                      <p className="text-base font-medium text-muted-foreground">No assets</p>
                      <p className="text-sm text-muted-foreground/70 mt-0.5">No assets registered to this account.</p>
                    </div>
                  )}
                </div>}
              </div>

              {/* Service Locations Section */}
              <div className="p-4">
                <SectionHeader
                  icon={<MapPin className="w-3.5 h-3.5" />}
                  label="Locations"
                  count={accountServiceLocations.length}
                  expanded={expandedSections.locations}
                  onToggle={() => toggleSection("locations")}
                  testId="button-toggle-locations"
                />
                {expandedSections.locations && <div className="mt-3 grid grid-cols-1 gap-2">
                  {accountServiceLocations.map((loc) => (
                    <div
                      key={loc.id}
                      className="p-3 rounded-md border border-border bg-card flex flex-col text-base"
                    >
                      <span className="font-medium text-foreground truncate">{loc.name}</span>
                      {(loc.street1 || loc.city) && (
                        <span className="text-sm text-muted-foreground mt-1 truncate">
                          {[loc.street1, loc.city, loc.state].filter(Boolean).join(", ")}
                        </span>
                      )}
                    </div>
                  ))}
                  {remote && <CrmSearchStatus search={locationsRead} label="locations" />}
                  {accountServiceLocations.length === 0 && !locationsRead.loading && !locationsRead.error && (
                    <div className="flex flex-col items-center justify-center p-6 text-center border border-dashed border-border rounded-lg bg-muted/10">
                      <MapPin className="w-8 h-8 text-muted-foreground/30 mb-2" />
                      <p className="text-base font-medium text-muted-foreground">No locations</p>
                      <p className="text-sm text-muted-foreground/70 mt-0.5">No active service locations on file.</p>
                    </div>
                  )}
                </div>}
              </div>
            </div>
          </div>
        ) : (
          <div className="hidden md:flex flex-1 items-center justify-center bg-background/50">
            <div className="text-center text-muted-foreground max-w-sm">
              <Building2 className="w-12 h-12 mx-auto mb-4 opacity-20" />
              <h3 className="text-xl font-medium text-foreground mb-1">No Account Selected</h3>
              <p className="text-base">
                Select an account from the list to view its contacts, cases, and assets.
              </p>
            </div>
          </div>
        )}

        {/* Column 3: Contact, asset, or case detail */}
        {selectedCasePreview ? (
          <CasePreview
            c={selectedCasePreview}
            backLabel={selectedContact ? "Back to Contact details" : selectedAsset ? "Back to Asset details" : "Back to Account details"}
            onBack={() => setSelection(current => ({ ...current, caseId: null }))}
            onOpenFullCase={() => {
              setSelection(current => ({ ...current, caseId: null }));
              onSelectCase(selectedCasePreview.id);
            }}
          />
        ) : selectedContact ? (
          <div
            className={`flex-1 flex-col bg-card lg:border-none border-l border-border min-w-0
              ${!selection.contactId ? "hidden lg:flex" : "flex"}
            `}
          >
            <div className="p-5 border-b border-border bg-card shrink-0 flex items-start gap-4">
              <button
                className="lg:hidden p-1.5 -ml-2 hover:bg-muted rounded-md text-muted-foreground hover:text-foreground mt-1"
                onClick={() => setSelection((p) => ({ ...p, contactId: null, caseId: null }))}
                data-testid="button-back-to-account-detail"
                title="Back to Account Detail"
              >
                <ChevronRight className="w-5 h-5 rotate-180" />
              </button>
              <div className="w-14 h-14 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0 border border-primary/20 mt-0.5">
                <User className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-xl text-foreground truncate">
                  {selectedContact.name}
                </h3>
                <p className="text-base text-muted-foreground truncate">{selectedAccount?.name}</p>
                <button type="button" onClick={() => setMoveKind("contact")} className="mt-2 rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted" data-testid="button-reassign-contact">Reassign to another account</button>

                <div className="mt-4 flex flex-col gap-2.5">
                  {selectedContact.email && (
                    <div className="flex items-center gap-2.5 text-base text-foreground">
                      <Mail className="w-4 h-4 text-muted-foreground shrink-0" />
                      <a
                        href={`mailto:${selectedContact.email}`}
                        className="hover:text-primary transition-colors truncate"
                        data-testid={`link-email-contact-${selectedContact.id}`}
                      >
                        {selectedContact.email}
                      </a>
                    </div>
                  )}
                  {selectedContact.phone && (
                    <div className="flex items-center gap-2.5 text-base text-foreground">
                      <Phone className="w-4 h-4 text-muted-foreground shrink-0" />
                      <a
                        href={`tel:${selectedContact.phone}`}
                        className="hover:text-primary transition-colors truncate"
                        data-testid={`link-phone-contact-${selectedContact.id}`}
                      >
                        {selectedContact.phone}
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-4 flex items-center gap-2">
                <Activity className="w-4 h-4" /> Cases for {selectedContact.name}
              </h4>
              <div className="space-y-3 max-w-2xl">
                {contactCases.map((c) => (
                  <CaseCard
                    key={c.id}
                    c={c}
                    isSelected={selection.caseId === c.id}
                    onSelectCase={handleCaseClick}
                  />
                ))}
                {contactCases.length === 0 && (
                  <div className="flex flex-col items-center justify-center p-10 text-center border border-dashed border-border rounded-lg bg-muted/10 max-w-2xl">
                    <Activity className="w-10 h-10 text-muted-foreground/30 mb-3" />
                    <p className="text-base font-medium text-muted-foreground">
                      No cases for this contact
                    </p>
                    <p className="text-sm text-muted-foreground/70 max-w-[260px] mx-auto mt-1">
                      This contact is not explicitly linked to any support cases.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : selectedAsset ? (
          <div
            className={`flex-1 flex-col bg-card lg:border-none border-l border-border min-w-0
              ${!selection.assetId ? "hidden lg:flex" : "flex"}
            `}
          >
            <div className="p-5 border-b border-border bg-card shrink-0 flex items-start gap-4">
              <button
                className="lg:hidden p-1.5 -ml-2 hover:bg-muted rounded-md text-muted-foreground hover:text-foreground mt-1"
                onClick={() => setSelection((p) => ({ ...p, assetId: null, caseId: null }))}
                data-testid="button-back-to-account-detail-from-asset"
                title="Back to Account Detail"
              >
                <ChevronRight className="w-5 h-5 rotate-180" />
              </button>
              <div className="w-14 h-14 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0 border border-primary/20 mt-0.5">
                <HardDrive className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-xl text-foreground truncate">
                  {selectedAsset.name}
                </h3>
                <p className="text-base text-muted-foreground truncate">{selectedAccount?.name}</p>
                <button type="button" onClick={() => setMoveKind("asset")} className="mt-2 rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted" data-testid="button-reassign-asset">Reassign to another account</button>

                <dl className="mt-4 grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                  <div>
                    <dt className="mb-0.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Asset Name</dt>
                    <dd className="text-base font-medium text-foreground" data-testid={`text-asset-name-${selectedAsset.id}`}>
                      {selectedAsset.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="mb-0.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Model Number</dt>
                    <dd className="text-base font-mono text-foreground" data-testid={`text-asset-model-${selectedAsset.id}`}>
                      {selectedAsset.modelNumber || "N/A"}
                    </dd>
                  </div>
                  <div>
                    <dt className="mb-0.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">S/N</dt>
                    <dd className="text-base font-mono text-foreground" data-testid={`text-asset-sn-${selectedAsset.id}`}>
                      {selectedAsset.serialNumber || "N/A"}
                    </dd>
                  </div>
                  <div>
                    <dt className="mb-0.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">Service Location ID</dt>
                    <dd className="flex items-center gap-1.5 text-base text-foreground" data-testid={`text-asset-location-${selectedAsset.id}`}>
                      <MapPin className="w-3.5 h-3.5 text-muted-foreground" />
                      {selectedAssetLocation?.serviceLocId || "N/A"}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-4 flex items-center gap-2">
                <Activity className="w-4 h-4" /> Cases for {selectedAsset.name}
              </h4>
              <div className="space-y-3 max-w-2xl">
                {assetCases.map((c) => (
                  <CaseCard
                    key={c.id}
                    c={c}
                    isSelected={selection.caseId === c.id}
                    onSelectCase={handleCaseClick}
                  />
                ))}
                {assetCases.length === 0 && (
                  <div className="flex flex-col items-center justify-center p-10 text-center border border-dashed border-border rounded-lg bg-muted/10 max-w-2xl">
                    <Activity className="w-10 h-10 text-muted-foreground/30 mb-3" />
                    <p className="text-base font-medium text-muted-foreground">
                      No cases for this asset
                    </p>
                    <p className="text-sm text-muted-foreground/70 max-w-[260px] mx-auto mt-1">
                      This asset is not explicitly linked to any support cases.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : selectedAccount ? (
          <div className="hidden lg:flex flex-1 items-center justify-center bg-background border-l border-border">
            <div className="text-center text-muted-foreground max-w-sm">
              <User className="w-12 h-12 mx-auto mb-4 opacity-20" />
              <h3 className="text-xl font-medium text-foreground mb-1">Nothing Selected</h3>
              <p className="text-base">
                Select a contact or asset to view details and associated cases.
              </p>
            </div>
          </div>
        ) : null}
      </div>
      {moveKind && (moveKind === "contact" ? selectedContact : selectedAsset) && (
        <ReassignCrmRecordDialog
          key={`${moveKind}:${moveKind === "contact" ? selectedContact!.id : selectedAsset!.id}`}
          kind={moveKind}
          record={moveKind === "contact" ? selectedContact! : selectedAsset!}
          crm={crm}
          onClose={() => setMoveKind(null)}
          onMoved={(accountId, record) => {
            if (record) setLocalChanges(old => combineCrm(old, { ...emptyCrm, [moveKind === "contact" ? "contacts" : "assets"]: [record] }));
            setSelection(current => ({ ...current, accountId, caseId: null }));
            setExpandedSections(current => ({ ...current, [moveKind === "contact" ? "contacts" : "assets"]: true }));
          }}
        />
      )}
      {createKind && selectedAccount && (
        <CreateCrmRecordDialog
          kind={createKind}
          accountId={selectedAccount.id}
          accountName={selectedAccount.name}
          onClose={() => setCreateKind(null)}
          onCreated={created => {
            setLocalChanges(old => combineCrm(old, { ...emptyCrm, [created.kind === "contact" ? "contacts" : "assets"]: [created.record] }));
            setExpandedSections(current => ({
              ...current,
              [created.kind === "contact" ? "contacts" : "assets"]: true,
            }));
            setSelection(current => ({
              ...current,
              contactId: created.kind === "contact" ? created.record.id : null,
              assetId: created.kind === "asset" ? created.record.id : null,
              caseId: null,
            }));
          }}
        />
      )}
    </div>
  );
}

// Subcomponents

function SectionHeader({
  icon,
  label,
  count,
  expanded,
  onToggle,
  testId,
}: {
  icon: ReactNode;
  label: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="flex w-full items-center justify-between rounded-md px-1 py-2 text-left text-sm font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      data-testid={testId}
    >
      <span className="flex items-center gap-2">
        {icon}
        {label} ({count})
      </span>
      <span className="flex items-center gap-1.5 normal-case tracking-normal">
        {expanded ? "Collapse" : "Expand"}
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-90" : ""}`} />
      </span>
    </button>
  );
}

function compareContactsByLastName(a: { name: string; id: string }, b: { name: string; id: string }) {
  const lastName = (name: string) => name.trim().split(/\s+/).at(-1) ?? "";
  const byLastName = lastName(a.name).localeCompare(lastName(b.name), undefined, { sensitivity: "base" });
  if (byLastName !== 0) return byLastName;

  const byFullName = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  return byFullName !== 0 ? byFullName : a.id.localeCompare(b.id);
}

function CaseCard({
  c,
  isSelected,
  onSelectCase,
}: {
  c: Case;
  isSelected: boolean;
  onSelectCase: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className={`w-full text-left p-3.5 border rounded-lg hover:shadow-sm transition-all group ${
        isSelected
          ? "bg-primary/5 border-primary/40 ring-1 ring-primary/20"
          : "bg-card border-border hover:border-primary/40"
      }`}
      onClick={() => onSelectCase(c.id)}
      data-testid={`link-case-${c.id}`}
    >
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2 overflow-hidden">
          <span className="text-xs font-mono font-medium text-muted-foreground shrink-0 mt-0.5">
            {c.id}
          </span>
          <span className="text-base font-semibold text-foreground truncate group-hover:text-primary transition-colors">
            {c.title}
          </span>
        </div>
        <StatusBadge status={c.status} />
      </div>
      <p className="text-sm text-muted-foreground line-clamp-2 mb-3 leading-relaxed">
        {c.aiSummary || c.description || "No description provided."}
      </p>
      <div className="flex items-center gap-3 text-xs text-muted-foreground mt-auto pt-2 border-t border-border/60">
        <span className="flex items-center gap-1.5 font-medium">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              c.priority === "CRITICAL"
                ? "bg-red-500"
                : c.priority === "HIGH"
                ? "bg-orange-500"
                : c.priority === "MEDIUM"
                ? "bg-yellow-500"
                : "bg-blue-500"
            }`}
          ></span>
          {c.priority}
        </span>
        <span className="truncate flex-1 text-right">
          {c.assignedTo ? `Assigned to ${c.assignedTo}` : "Unassigned"}
        </span>
      </div>
    </button>
  );
}

function CasePreview({
  c,
  backLabel,
  onBack,
  onOpenFullCase,
}: {
  c: Case;
  backLabel: string;
  onBack: () => void;
  onOpenFullCase: () => void;
}) {
  const details = [
    ["Customer", c.customer],
    ["Contact", c.contact],
    ["Asset", c.asset],
    ["Serial number", c.serialNumber],
    ["Category", c.category],
    ["Assigned to", c.assignedTo || "Unassigned"],
    ["Owner", c.owner || "Unassigned"],
    ["Next action by", formatPreviewDate(c.nextActionBy)],
    ["Created", formatPreviewDate(c.createdAt)],
  ].filter((detail): detail is [string, string] => Boolean(detail[1]));

  return (
    <section
      className="flex flex-1 min-w-0 flex-col border-l border-border bg-card"
      data-testid="case-preview"
      aria-label={`Case preview for ${c.id}`}
    >
      <div className="shrink-0 border-b border-border bg-card px-5 py-2">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          onClick={onBack}
          data-testid="button-back-from-case-preview"
        >
          <ArrowLeft className="h-4 w-4" />
          {backLabel}
        </button>
      </div>
      <div className="flex items-start gap-4 border-b border-border bg-card p-5">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
          <FileText className="h-6 w-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-muted-foreground">{c.id}</span>
            <StatusBadge status={c.status} />
            <Badge color={priorityBadgeColor(c.priority)}>{c.priority}</Badge>
          </div>
          <h3 className="text-xl font-semibold leading-tight text-foreground">{c.title}</h3>
          <p className="mt-1 text-base text-muted-foreground">{c.customer}</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-3xl space-y-6">
          <div>
            <h4 className="mb-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Case summary
            </h4>
            <p className="whitespace-pre-wrap text-base leading-relaxed text-foreground">
              {c.aiSummary || c.description || "No summary is available for this case."}
            </p>
          </div>

          {c.aiSummary && c.description && c.aiSummary !== c.description && (
            <div>
              <h4 className="mb-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                Description
              </h4>
              <p className="whitespace-pre-wrap text-base leading-relaxed text-foreground">
                {c.description}
              </p>
            </div>
          )}

          <div>
            <h4 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Case details
            </h4>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {details.map(([label, value]) => (
                <div key={label} className="rounded-lg border border-border bg-background p-3.5">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {label}
                  </dt>
                  <dd className="mt-1 break-words text-base font-medium text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 justify-end border-t border-border bg-card p-4">
        <button
          type="button"
          onClick={onOpenFullCase}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          data-testid="button-open-full-case"
        >
          Open Full Case
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  );
}

function formatPreviewDate(value: string | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function priorityBadgeColor(priority: Case["priority"]) {
  if (priority === "CRITICAL") return "red";
  if (priority === "HIGH") return "amber";
  if (priority === "MEDIUM") return "blue";
  return "gray";
}

function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  let color = "gray";

  if (normalized.includes("closed")) color = "gray";
  else if (normalized.includes("new") || normalized.includes("unassigned")) color = "blue";
  else if (normalized.includes("progress") || normalized.includes("assigned")) color = "purple";
  else if (normalized.includes("waiting")) color = "amber";
  else if (normalized.includes("solution") || normalized.includes("pending")) color = "green";

  return <Badge color={color}>{status}</Badge>;
}

function Badge({ color, children }: { color: string; children: ReactNode }) {
  const colors = {
    gray: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 ring-gray-200 dark:ring-gray-700",
    red: "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 ring-red-200 dark:ring-red-800",
    blue: "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 ring-blue-200 dark:ring-blue-800",
    purple: "bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 ring-purple-200 dark:ring-purple-800",
    amber: "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 ring-amber-200 dark:ring-amber-800",
    green: "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300 ring-green-200 dark:ring-green-800",
  };
  return (
    <span
        className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold tracking-wide ring-1 ring-inset shrink-0 ${
        colors[color as keyof typeof colors] || colors.gray
      }`}
    >
      {children}
    </span>
  );
}
