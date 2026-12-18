import React, { useState, useRef, useEffect, useCallback, type FormEvent } from "react";
import { X, Search, Plus, Loader2, Building2, User, Cpu, CheckCircle2, MessageSquare, ChevronDown, ChevronUp, UserRound, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { CrmData, searchAccounts, searchContacts, searchAssets, getAccount, getAsset, getContactsForAccount } from "../lib/crm";
import { combineCrm, CrmSearchStatus, crmRecordsChanged, useCrmSearch } from "../lib/crm-search";
import type { CrmAccount, CrmContact, CrmAsset, Priority, Case, Status } from "../lib/types";
import {
  getGetCaseSuggestionsQueryKey,
  getListCrmAssetsQueryKey,
  getListCrmContactsQueryKey,
  useCreateCase,
  useDraftCaseSummary,
  useGetCaseSuggestions,
} from "@workspace/api-client-react";
import type { CreateCaseResult, CaseSuggestion } from "@workspace/api-client-react";
import { CASE_RESPONSIBILITY_PEOPLE } from "../lib/caseResponsibilityPeople";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction,
} from "./ui/alert-dialog";

/* ── Constants ─────────────────────────────────────────────────── */

const PRIORITIES: { value: Priority; label: string; color: string }[] = [
  { value: "CRITICAL", label: "Critical", color: "text-red-600" },
  { value: "HIGH",     label: "High",     color: "text-orange-500" },
  { value: "MEDIUM",   label: "Medium",   color: "text-yellow-600" },
  { value: "LOW",      label: "Low",      color: "text-green-600" },
];

const CATEGORIES = [
  "Hardware",
  "Software",
  "Network / Infrastructure",
  "Authentication",
  "Billing",
  "Firmware",
  "Training",
  "Configuration",
  "Other",
];

const SLA_BY_PRIORITY: Record<Priority, number> = {
  CRITICAL: 4 * 3600,
  HIGH:     8 * 3600,
  MEDIUM:   24 * 3600,
  LOW:      48 * 3600,
};

/** Initial Next Action Due follows the selected priority's First Response Target. */
function firstResponseDue(priority: Priority, createdAt: Date): string {
  const due = new Date(createdAt.getTime() + SLA_BY_PRIORITY[priority] * 1_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${due.getFullYear()}-${pad(due.getMonth() + 1)}-${pad(due.getDate())}T${pad(due.getHours())}:${pad(due.getMinutes())}`;
}

const MAX_RESULTS = 10;

/* ── Combobox ───────────────────────────────────────────────────── */

interface ComboboxProps<T> {
  label: string;
  icon: React.ReactNode;
  placeholder: string;
  selected: T | null;
  query: string;
  results: T[];
  open: boolean;
  onQueryChange: (q: string) => void;
  onOpen: () => void;
  onClose: () => void;
  onSelect: (item: T) => void;
  onClear: () => void;
  renderItem: (item: T) => React.ReactNode;
  selectedLabel: (item: T) => string;
  required?: boolean;
  disabled?: boolean;
  hint?: string;
  labelAction?: React.ReactNode;
  searchStatus?: React.ReactNode;
}

function Combobox<T>({
  label, icon, placeholder, selected, query, results, open,
  onQueryChange, onOpen, onClose, onSelect, onClear,
  renderItem, selectedLabel, required, disabled, hint, labelAction, searchStatus,
}: ComboboxProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);

  // Close when clicking outside
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open, onClose]);

  return (
    <div ref={containerRef} className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <label className="text-xs font-medium text-foreground/70 flex items-center gap-1">
          {icon}
          {label}
          {required && <span className="text-red-500 ml-0.5">*</span>}
        </label>
        {labelAction}
      </div>

      {selected ? (
        <div className="flex items-center gap-2 px-3 py-2 bg-primary/5 border border-primary/30 rounded-md">
          <span className="flex-1 text-sm font-medium text-foreground truncate">
            {selectedLabel(selected)}
          </span>
          {!disabled && (
            <button
              type="button"
              onClick={onClear}
              className="shrink-0 text-muted-foreground hover:text-foreground p-0.5 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ) : (
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            value={query}
            placeholder={placeholder}
            disabled={disabled}
            onChange={e => { onQueryChange(e.target.value); onOpen(); }}
            onFocus={onOpen}
            className="w-full pl-8 pr-3 py-2 text-sm border border-input rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
          />
          {open && (
            <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-border rounded-md shadow-lg max-h-52 overflow-y-auto">
              {results.length === 0 ? (
                <div className="px-3 py-2.5 text-sm text-muted-foreground">
                  {query.trim() ? "No matches found" : "Type to search…"}
                </div>
              ) : (
                results.map((item, i) => (
                  <button
                    key={i}
                    type="button"
                    onPointerDown={e => { e.preventDefault(); onSelect(item); onClose(); }}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-primary/5 hover:text-primary transition-colors border-b border-border/50 last:border-0"
                  >
                    {renderItem(item)}
                  </button>
                ))
              )}
              {searchStatus}
            </div>
          )}
        </div>
      )}

      {hint && !selected && (
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

/* ── Main Component ─────────────────────────────────────────────── */

interface Props {
  crm: CrmData;
  agentName: string;
  /** Canonical Entra email used for persisted employee assignment values. */
  agentIdentity?: string;
  onClose: () => void;
  onCreated: (newCase: Case) => void;
  /** Pre-fill CRM selections (e.g. from global search) */
  initialAccount?: CrmAccount | null;
  initialContact?: CrmContact | null;
  initialAsset?: CrmAsset | null;
  /** Suggested contact parsed from an email when no existing CRM contact matched. */
  initialNewContact?: {
    name: string;
    email?: string | null;
    phone?: string | null;
  } | null;
  /** Do not auto-open creation for a CRM match, including one absent from the local snapshot. */
  autoOpenNewContact?: boolean;
  initialValues?: {
    title?: string;
    priority?: Priority;
    category?: string;
    description?: string;
    assignedTo?: string;
    serialNumber?: string;
  };
  /** Automatically refine the initial summary once, used by reviewed email intake. */
  autoDraftSummary?: boolean;
  /** Optional reviewed-intake submitter. When provided, the normal case API is not called. */
  submitCase?: (input: {
    title: string;
    accountId: string;
    contactId: string | null;
    assetId: string | null;
    priority: Priority;
    category: string;
    description: string;
    aiSummary?: string;
    owner: string;
    assignedTo: string;
    newContact?: {
      accountId: string;
      name: string;
      phone?: string;
      email?: string;
    };
    newAsset?: {
      accountId: string;
      name: string;
      serialNumber: string;
    };
  }) => Promise<CreateCaseResult>;
}

export function NewCaseModal({ crm: baseCrm, agentName, agentIdentity, onClose, onCreated, initialAccount, initialContact, initialAsset, initialNewContact, autoOpenNewContact = true, initialValues, autoDraftSummary = false, submitCase }: Props) {
  /* ── Typed combobox aliases (avoids generic JSX syntax) ─── */
  const AccountCombobox = Combobox as (p: ComboboxProps<CrmAccount>) => React.ReactElement | null;
  const ContactCombobox = Combobox as (p: ComboboxProps<CrmContact>) => React.ReactElement | null;
  const AssetCombobox   = Combobox as (p: ComboboxProps<CrmAsset>)   => React.ReactElement | null;

  /* ── Form fields ─────────────────────────────────────────── */
  const [title, setTitle]           = useState(initialValues?.title ?? "");
  const [priority, setPriority]     = useState<Priority>(initialValues?.priority ?? "MEDIUM");
  const initialCategory = initialValues?.category === "Network" ? "Network / Infrastructure"
    : initialValues?.category === "General" ? "Other"
    : initialValues?.category ?? "";
  const [category, setCategory]     = useState(initialCategory);
  const [description, setDescription] = useState(initialValues?.description ?? "");
  const [summaryDraftedByAi, setSummaryDraftedByAi] = useState(false);
  const descriptionRevisionRef = useRef(0);
  const autoDraftStartedRef = useRef(false);
  const autoDraftRevisionRef = useRef<number | null>(null);
  const agentValue = agentIdentity?.trim().toLowerCase() || agentName;
  const defaultAgent = CASE_RESPONSIBILITY_PEOPLE.some(person => person.value === agentValue) ? agentValue : "Unassigned";
  const [assignedUser, setAssignedUser] = useState(defaultAgent);
  const initialNextActionUser = initialValues?.assignedTo?.trim();
  const suggestedNextActionUser = initialNextActionUser?.includes("@") ? initialNextActionUser.toLowerCase() : initialNextActionUser || defaultAgent;
  const [nextActionUser, setNextActionUser] = useState(suggestedNextActionUser);
  const [nextActionUserIsManual, setNextActionUserIsManual] = useState(Boolean(initialValues?.assignedTo));
  const [nextActionIsCustomer, setNextActionIsCustomer] = useState(false);
  const [customerNameOverride, setCustomerNameOverride] = useState<string | null>(null);

  const handleAssignedUserChange = useCallback((value: string) => {
    setAssignedUser(value);
    if (!nextActionUserIsManual) setNextActionUser(value);
  }, [nextActionUserIsManual]);

  /* ── Similar-case suggestions ────────────────────────────── */
  const [suggestionQ, setSuggestionQ] = useState("");
  const [expandedSuggestion, setExpandedSuggestion] = useState<string | null>(null);
  // Debounce the suggestion query so we don't fire on every keystroke
  useEffect(() => {
    const tid = setTimeout(() => {
      const keywords = title.trim() || description.trim().slice(0, 80);
      setSuggestionQ(keywords.length >= 3 ? keywords : "");
    }, 600);
    return () => clearTimeout(tid);
  }, [title, description]);

  const suggestionsQuery = useGetCaseSuggestions(
    { q: suggestionQ, ...(category ? { category } : {}) },
    {
      query: {
        queryKey: getGetCaseSuggestionsQueryKey({ q: suggestionQ, ...(category ? { category } : {}) }),
        enabled: suggestionQ.length >= 3,
        staleTime: 60_000,
      },
    },
  );
  // The endpoint normally returns a CaseSuggestion[], but keep the modal
  // resilient if a proxy/error response or legacy envelope reaches the query
  // cache. A malformed suggestions payload must never crash case creation.
  const suggestionsData: unknown = suggestionsQuery.data;
  const suggestions: CaseSuggestion[] = Array.isArray(suggestionsData)
    ? suggestionsData
    : suggestionsData &&
        typeof suggestionsData === "object" &&
        "data" in suggestionsData &&
        Array.isArray((suggestionsData as { data?: unknown }).data)
      ? (suggestionsData as { data: CaseSuggestion[] }).data
      : [];

  /* ── CRM selections (seeded from prefill when coming from global search) ── */
  const resolvedInitialAsset = initialAsset ? (getAsset(baseCrm, initialAsset.id) ?? initialAsset) : null;
  const derivedInitialAccount: CrmAccount | null =
    resolvedInitialAsset ? (getAccount(baseCrm, resolvedInitialAsset.accountId) ?? null) :
    initialAccount ?? (initialContact ? (getAccount(baseCrm, initialContact.accountId) ?? null) : null);
  const consistentInitialContact = initialContact && (!resolvedInitialAsset || initialContact.accountId === resolvedInitialAsset.accountId)
    ? initialContact : null;
  const initialCustomerChanged = Boolean(resolvedInitialAsset && (initialAccount || initialContact)
    && (initialAccount?.id ?? initialContact?.accountId) !== resolvedInitialAsset.accountId);

  const [selectedAccount, setSelectedAccount] = useState<CrmAccount | null>(derivedInitialAccount);
  const [selectedContact, setSelectedContact] = useState<CrmContact | null>(consistentInitialContact);
  const [selectedAsset,   setSelectedAsset]   = useState<CrmAsset   | null>(resolvedInitialAsset);
  const initialContactNameParts = initialNewContact?.name.trim().split(/\s+/).filter(Boolean) ?? [];
  const [showCreateContact, setShowCreateContact] = useState(Boolean(autoOpenNewContact && initialNewContact && !consistentInitialContact && !initialCustomerChanged));
  const newContactDraft = useRef<{ firstName: string; lastName: string; phone: string; email: string } | null>(null);
  const [newContactFirstName, setNewContactFirstName] = useState(initialContactNameParts[0] ?? "");
  const [newContactLastName, setNewContactLastName] = useState(initialContactNameParts.slice(1).join(" "));
  const customerContactName = selectedContact?.name || (showCreateContact ? `${newContactFirstName} ${newContactLastName}`.trim() : "");
  const customerNextActionName = customerNameOverride ?? customerContactName;
  useEffect(() => { setCustomerNameOverride(null); }, [selectedContact?.id, selectedAccount?.id]);
  const [showCreateAsset, setShowCreateAsset] = useState(false);
  const [newAssetName, setNewAssetName] = useState("");
  const queryClient = useQueryClient();

  /* ── Combobox queries & open state ───────────────────────── */
  const [accountQuery, setAccountQuery] = useState("");
  const [contactQuery, setContactQuery] = useState("");
  const [assetQuery,   setAssetQuery]   = useState(resolvedInitialAsset ? "" : initialValues?.serialNumber ?? "");
  const [assetSearchScope, setAssetSearchScope] = useState<"account" | "all">("account");
  const [pendingAsset, setPendingAsset] = useState<CrmAsset | null>(null);
  const [accountOpen,  setAccountOpen]  = useState(false);
  const [contactOpen,  setContactOpen]  = useState(false);
  const [assetOpen,    setAssetOpen]    = useState(false);
  const assetAccountFilter = selectedAccount && assetSearchScope === "account" ? selectedAccount.id : undefined;
  const remote = Boolean(baseCrm.remote);
  const accountSearch = useCrmSearch({ kind: "account", q: accountQuery }, remote && accountOpen && Boolean(accountQuery.trim()));
  const contactSearch = useCrmSearch({ kind: "contact", q: contactQuery, accountId: selectedAccount?.id },
    remote && Boolean(selectedAccount || (contactOpen && contactQuery.trim())));
  const assetSearch = useCrmSearch({ kind: "asset", q: assetQuery, accountId: assetAccountFilter },
    remote && assetOpen && Boolean(assetAccountFilter || assetQuery.trim()));
  const crm = { ...baseCrm, ...combineCrm(baseCrm, accountSearch.data, contactSearch.data, assetSearch.data, {
    accounts: selectedAccount ? [selectedAccount] : [],
    contacts: selectedContact ? [selectedContact] : [],
    assets: selectedAsset ? [selectedAsset] : [],
    serviceLocations: [],
  }) };
  const externalNextActionContacts = selectedAccount ? getContactsForAccount(crm, selectedAccount.id).filter(contact => contact.id !== selectedContact?.id) : [];

  /* ── Auto-populated editable fields ──────────────────────── */
  const [phone, setPhone]             = useState(consistentInitialContact ? consistentInitialContact.phone ?? "" : (showCreateContact ? initialNewContact?.phone ?? "" : ""));
  const [email, setEmail]             = useState(consistentInitialContact ? consistentInitialContact.email ?? "" : (showCreateContact ? initialNewContact?.email ?? "" : ""));
  const [serialNumber, setSerialNumber] = useState(resolvedInitialAsset?.serialNumber ?? initialValues?.serialNumber ?? "");

  /* ── Filtered CRM results ─────────────────────────────────── */
  const accountResults = remote ? accountSearch.data.accounts : accountQuery.trim().length >= 1
    ? searchAccounts(crm, accountQuery).slice(0, MAX_RESULTS)
    : [];

  // When an account is selected, show all its contacts immediately (no query
  // required) — the account filter already scopes the list. Without a selected
  // account, require the user to type at least one character.
  const contactResults = remote ? contactSearch.data.contacts : selectedAccount
    ? searchContacts(crm, contactQuery, selectedAccount.id).slice(0, MAX_RESULTS)
    : contactQuery.trim().length >= 1
      ? searchContacts(crm, contactQuery, null).slice(0, MAX_RESULTS)
      : [];

  const assetResults = remote ? assetSearch.data.assets : assetAccountFilter
    ? searchAssets(crm, assetQuery, assetAccountFilter).slice(0, MAX_RESULTS)
    : assetQuery.trim().length >= 1
      ? searchAssets(crm, assetQuery, null).slice(0, MAX_RESULTS)
      : [];

  /* ── Auto-populate handlers ──────────────────────────────── */
  const handleSelectContact = useCallback((c: CrmContact) => {
    setSelectedContact(c);
    setContactQuery("");
    if (!selectedAccount) {
      const acct = getAccount(crm, c.accountId);
      if (acct) setSelectedAccount(acct);
    }
    setPhone(c.phone ?? "");
    setEmail(c.email ?? "");
  }, [crm, selectedAccount]);

  const applySelectedAsset = useCallback((a: CrmAsset) => {
    setSelectedAsset(a);
    setAssetQuery("");
    setSelectedAccount(getAccount(crm, a.accountId) ?? null);
    setAccountQuery("");
    if ((selectedAccount && selectedAccount.id !== a.accountId)
      || (selectedContact && selectedContact.accountId !== a.accountId)) {
      if (selectedContact?.accountId !== a.accountId) {
        setSelectedContact(null);
        setPhone("");
        setEmail("");
      }
      setContactQuery("");
      setShowCreateContact(false);
      newContactDraft.current = null;
    }
    setSerialNumber(a.serialNumber ?? "");
  }, [crm, selectedAccount, selectedContact]);

  const handleSelectAsset = useCallback((a: CrmAsset) => {
    if (!getAccount(crm, a.accountId)) {
      toast.error("This asset's customer could not be found. Please choose another asset.");
      return;
    }
    if (selectedAccount && selectedAccount.id !== a.accountId) {
      setPendingAsset(a);
      return;
    }
    applySelectedAsset(a);
  }, [crm, selectedAccount, applySelectedAsset]);

  const handleSelectAccount = useCallback((a: CrmAccount) => {
    setSelectedAccount(a);
    setAccountQuery("");
    // Clear contact/asset if they belong to a different account
    if (selectedContact && selectedContact.accountId !== a.id) {
      setSelectedContact(null);
      setPhone("");
      setEmail("");
    }
    if (selectedAsset && selectedAsset.accountId !== a.id) {
      setSelectedAsset(null);
      setSerialNumber("");
    }
  }, [selectedContact, selectedAsset]);

  const handleClearAccount = useCallback(() => {
    setSelectedAccount(null);
    setSelectedContact(null);
    setSelectedAsset(null);
    setPhone("");
    setEmail("");
    setSerialNumber("");
    setShowCreateContact(false);
    setShowCreateAsset(false);
  }, []);

  const handleClearContact = useCallback(() => {
    setSelectedContact(null);
    setPhone("");
    setEmail("");
  }, []);

  const handleClearAsset = useCallback(() => {
    setSelectedAsset(null);
    setSerialNumber("");
  }, []);

  const draftSummaryMutation = useDraftCaseSummary({
    mutation: {
      onSuccess: (result) => {
        if (
          autoDraftRevisionRef.current !== null
          && descriptionRevisionRef.current !== autoDraftRevisionRef.current
        ) {
          autoDraftRevisionRef.current = null;
          return;
        }
        autoDraftRevisionRef.current = null;
        setDescription(result.summary);
        setSummaryDraftedByAi(true);
      },
      onError: (err: unknown) => {
        autoDraftRevisionRef.current = null;
        toast.error(err instanceof Error ? err.message : "Failed to draft the case summary");
      },
    },
  });

  useEffect(() => {
    if (
      !autoDraftSummary
      || autoDraftStartedRef.current
      || !title.trim()
      || !description.trim()
    ) return;

    autoDraftStartedRef.current = true;
    autoDraftRevisionRef.current = descriptionRevisionRef.current;
    draftSummaryMutation.mutate({
      data: {
        title: title.trim(),
        notes: description.trim(),
      },
    });
  }, [autoDraftSummary, description, draftSummaryMutation, title]);

  /* ── Create mutation ─────────────────────────────────────── */
  const createMutation = useCreateCase({
    mutation: {
      onSuccess: (result: CreateCaseResult) => {
        const createdAt = new Date();
        const now = createdAt.toISOString();
        const accountId = result.accountId ?? selectedAccount!.id;
        const account = getAccount(crm, accountId);
        const contact = result.contact ?? (result.contactId === undefined ? selectedContact : crm.contacts.find(c => c.id === result.contactId) ?? null);
        const asset = result.asset ?? (result.assetId === undefined ? selectedAsset : getAsset(crm, result.assetId ?? "") ?? null);

        if (result.contact) {
          queryClient.setQueryData<CrmContact[]>(
            getListCrmContactsQueryKey(),
            current => current
              ? [...current.filter(existing => existing.id !== result.contact!.id), result.contact!]
              : [result.contact!],
          );
        }
        if (result.asset) {
          queryClient.setQueryData<CrmAsset[]>(
            getListCrmAssetsQueryKey(),
            current => current
              ? [...current.filter(existing => existing.id !== result.asset!.id), result.asset!]
              : [result.asset!],
          );
        }

        crmRecordsChanged();
        const newCase: Case = {
          id:                 result.caseId,
          title:              result.title,
          accountId,
          contactId:          contact?.id ?? null,
          assetId:            asset?.id ?? null,
          priority,
          status:             "New/Unassigned" as Status,
          slaSecondsRemaining: SLA_BY_PRIORITY[priority],
          description:        description.trim(),
          category:           result.category,
          owner:              result.owner,
          assignedTo:         result.assignedTo,
          nextActionBy:       firstResponseDue(priority, createdAt),
          createdAt:          now,
          modifiedAt:         now,
          aiSummary:          description.trim(),
          log:                [],
          // Resolved display fields
          customer:     account?.name ?? "Customer details unavailable",
          contact:      contact?.name ?? "No contact selected",
          phone:        (accountId === selectedAccount!.id && (!selectedContact || result.contactId === undefined || result.contactId === selectedContact.id) ? phone.trim() : "") || contact?.phone || "",
          asset:        asset?.name ?? "N/A",
          serialNumber: (asset?.serialNumber ?? serialNumber.trim()) || "N/A",
        };

        toast.success(`Case ${result.caseId} created`);
        onCreated(newCase);
        onClose();
      },
      onError: (err: unknown) => {
        const msg = err instanceof Error ? err.message : "Failed to create case";
        toast.error(msg);
      },
    },
  });
  const [reviewSubmitPending, setReviewSubmitPending] = useState(false);

  const finishCreatedCase = useCallback((
    result: CreateCaseResult,
    contactOverride?: CrmContact | null,
    assetOverride?: CrmAsset | null,
  ) => {
    const createdAt = new Date();
    const now = createdAt.toISOString();
    const accountId = result.accountId ?? selectedAccount!.id;
    const account = getAccount(crm, accountId);
    const contact = contactOverride === undefined
      ? (result.contactId === undefined ? selectedContact : crm.contacts.find(c => c.id === result.contactId) ?? null)
      : contactOverride;
    const asset = assetOverride === undefined
      ? (result.assetId === undefined ? selectedAsset : getAsset(crm, result.assetId ?? "") ?? null)
      : assetOverride;
    if (contactOverride) {
      queryClient.setQueryData<CrmContact[]>(
        getListCrmContactsQueryKey(),
        current => current
          ? [...current.filter(existing => existing.id !== contactOverride.id), contactOverride]
          : [contactOverride],
      );
    }
    if (assetOverride) {
      queryClient.setQueryData<CrmAsset[]>(
        getListCrmAssetsQueryKey(),
        current => current
          ? [...current.filter(existing => existing.id !== assetOverride.id), assetOverride]
          : [assetOverride],
      );
    }
    const newCase: Case = {
      id: result.caseId,
      title: result.title,
      accountId,
      contactId: contact?.id ?? null,
      assetId: asset?.id ?? null,
      priority,
      status: "New/Unassigned" as Status,
      slaSecondsRemaining: SLA_BY_PRIORITY[priority],
      description: description.trim(),
      category: result.category,
      owner: result.owner,
      assignedTo: result.assignedTo,
      nextActionBy: firstResponseDue(priority, createdAt),
      createdAt: now,
      modifiedAt: now,
      aiSummary: description.trim(),
      log: [],
      customer: account?.name ?? "Customer details unavailable",
      contact: contact?.name ?? "No contact selected",
      phone: (accountId === selectedAccount!.id && (!selectedContact || result.contactId === undefined || result.contactId === selectedContact.id) ? phone.trim() : "") || contact?.phone || "",
      asset: asset?.name ?? "N/A",
      serialNumber: (asset?.serialNumber ?? serialNumber.trim()) || "N/A",
    };
    crmRecordsChanged();
    toast.success(`Case ${result.caseId} created`);
    onCreated(newCase);
    onClose();
  }, [crm, description, onClose, onCreated, phone, priority, queryClient, selectedAccount, selectedAsset, selectedContact, serialNumber]);

  /* ── Submit ───────────────────────────────────────────────── */
  const newContactIsComplete = newContactFirstName.trim() && newContactLastName.trim();
  const newAssetIsComplete = newAssetName.trim() && serialNumber.trim();
  const canSubmit = title.trim()
    && selectedAccount
    && !pendingAsset
    && (!nextActionIsCustomer || Boolean(customerNextActionName.trim()))
    && (!showCreateContact || newContactIsComplete)
    && (!showCreateAsset || newAssetIsComplete);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (
      !canSubmit
      || createMutation.isPending
      || reviewSubmitPending
    ) return;
    const baseInput = {
      title: title.trim(),
      accountId: selectedAccount!.id,
      priority,
      category: category || "Other",
      description: description.trim(),
      aiSummary: description.trim(),
      owner: assignedUser,
      assignedTo: nextActionIsCustomer ? customerNextActionName.trim() : nextActionUser,
    };
    if (showCreateContact || showCreateAsset) {
      const input = {
        ...baseInput,
        contactId: selectedContact?.id ?? null,
        assetId: selectedAsset?.id ?? null,
        ...(showCreateContact ? {
          newContact: {
              accountId: selectedAccount!.id,
              name: `${newContactFirstName.trim()} ${newContactLastName.trim()}`,
              ...(phone.trim() ? { phone: phone.trim() } : {}),
              ...(email.trim() ? { email: email.trim() } : {}),
            },
        } : {}),
        ...(showCreateAsset ? {
          newAsset: {
              accountId: selectedAccount!.id,
              name: newAssetName.trim(),
              serialNumber: serialNumber.trim(),
            },
        } : {}),
      };
      if (submitCase) {
        setReviewSubmitPending(true);
        void submitCase(input)
          .then(result => finishCreatedCase(result, result.contact, result.asset))
          .catch((err: unknown) => toast.error(err instanceof Error ? err.message : "Failed to create case"))
          .finally(() => setReviewSubmitPending(false));
      } else {
        createMutation.mutate({ data: input });
      }
      return;
    }
    const input = {
      ...baseInput,
      contactId: selectedContact?.id ?? null,
      assetId: selectedAsset?.id ?? null,
    };
    if (submitCase) {
      setReviewSubmitPending(true);
      void submitCase(input)
        .then(finishCreatedCase)
        .catch((err: unknown) => toast.error(err instanceof Error ? err.message : "Failed to create case"))
        .finally(() => setReviewSubmitPending(false));
      return;
    }
    createMutation.mutate({
      data: input,
    });
  }

  /* ── Keyboard close ─────────────────────────────────────── */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !pendingAsset && !e.defaultPrevented) onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, pendingAsset]);

  /* ── Render ──────────────────────────────────────────────── */
  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={onClose}
      />

      {/* Panel */}
      <div className="relative z-10 w-full max-w-2xl bg-white rounded-xl shadow-2xl flex flex-col max-h-[90vh]">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-primary/10 flex items-center justify-center">
              <Plus className="w-4 h-4 text-primary" />
            </div>
            <h2 className="text-base font-semibold text-foreground">New Case</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground p-1.5 rounded-md hover:bg-accent transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto">
          <div className="p-6 space-y-6">

            {/* ── Case Details ─────────────────────────────────── */}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                Case Details
              </h3>
              <div className="space-y-4">
                {/* Title */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground/70">
                    Title <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={e => setTitle(e.target.value)}
                    placeholder="Brief description of the issue"
                    required
                    className="w-full px-3 py-2 text-sm border border-input rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  {/* Priority */}
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground/70">Priority</label>
                    <select
                      value={priority}
                      onChange={e => setPriority(e.target.value as Priority)}
                      className="w-full px-3 py-2 text-sm border border-input rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    >
                      {PRIORITIES.map(p => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* Category */}
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground/70">
                      Category (optional)
                    </label>
                    <select
                      value={category}
                      onChange={e => setCategory(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-input rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    >
                      <option value="">Select…</option>
                      {CATEGORIES.map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1">
                     <label htmlFor="new-case-assigned-user" className="flex items-center gap-1 text-xs font-medium text-foreground/70">
                      <UserRound className="h-3.5 w-3.5 text-muted-foreground" />
                      Assigned to User
                    </label>
                    <select
                       id="new-case-assigned-user"
                      value={assignedUser}
                      onChange={event => handleAssignedUserChange(event.target.value)}
                      data-testid="new-case-assigned-user"
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
                    >
                      <option value="Unassigned">Unassigned</option>
                       {CASE_RESPONSIBILITY_PEOPLE.map(person => (
                         <option key={person.value} value={person.value}>{person.name} &lt;{person.email}&gt;</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                     <label htmlFor="new-case-next-action-user" className="flex items-center gap-1 text-xs font-medium text-foreground/70">
                      <UserRound className="h-3.5 w-3.5 text-muted-foreground" />
                      Next Action By
                    </label>
                    <select
                       id="new-case-next-action-user"
                       value={nextActionIsCustomer ? "__customer__" : nextActionUser}
                      onChange={event => {
                         setNextActionIsCustomer(event.target.value === "__customer__");
                         if (event.target.value !== "__customer__") setNextActionUser(event.target.value);
                        setNextActionUserIsManual(true);
                      }}
                      data-testid="new-case-next-action-user"
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
                    >
                       <optgroup label="Customer">
                         <option value="__customer__">{customerNextActionName.trim() || "Enter customer contact name"}</option>
                       </optgroup>
                       <optgroup label="Internal">
                         <option value="Unassigned">Unassigned</option>
                         {CASE_RESPONSIBILITY_PEOPLE.map(person => (
                           <option key={person.value} value={person.value}>{person.name} &lt;{person.email}&gt;</option>
                         ))}
                       </optgroup>
                       {externalNextActionContacts.length > 0 && (
                         <optgroup label="External">
                           {externalNextActionContacts.map(contact => <option key={contact.id} value={contact.name}>{contact.name}</option>)}
                         </optgroup>
                       )}
                       {nextActionUser !== "Unassigned"
                         && !CASE_RESPONSIBILITY_PEOPLE.some(person => person.value === nextActionUser)
                         && !externalNextActionContacts.some(contact => contact.name === nextActionUser) && (
                         <option value={nextActionUser} disabled>Current: {nextActionUser}</option>
                       )}
                    </select>
                     {nextActionIsCustomer && (
                       <div className="space-y-1">
                         <label htmlFor="new-case-customer-next-action" className="text-xs text-muted-foreground">Customer contact name</label>
                         <input
                           id="new-case-customer-next-action"
                           value={customerNextActionName}
                           onChange={event => setCustomerNameOverride(event.target.value)}
                           maxLength={200}
                           placeholder="Enter customer contact name"
                           className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                         />
                         {!customerNextActionName.trim() && <p className="text-xs text-destructive">Enter a customer contact name.</p>}
                       </div>
                     )}
                    {remote && !contactQuery.trim() && <CrmSearchStatus search={contactSearch} label="external contacts" />}
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-muted-foreground">
                        {nextActionUserIsManual ? "Manually overridden" : "Follows Assigned to User"}
                      </p>
                      {nextActionUserIsManual && (
                        <button
                          type="button"
                          onClick={() => {
                            setNextActionUser(assignedUser);
                            setNextActionIsCustomer(false);
                            setNextActionUserIsManual(false);
                          }}
                          className="text-[11px] font-semibold text-primary hover:underline"
                        >
                          Use assigned user
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Case Summary */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-xs font-medium text-foreground/70">Case Summary</label>
                    <button
                      type="button"
                      onClick={() => {
                        if (!title.trim() || !description.trim() || draftSummaryMutation.isPending) return;
                        autoDraftRevisionRef.current = null;
                        draftSummaryMutation.mutate({
                          data: {
                            title: title.trim(),
                            notes: description.trim(),
                          },
                        });
                      }}
                      disabled={!title.trim() || !description.trim() || draftSummaryMutation.isPending}
                      className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/5 px-2 py-1 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
                      data-testid="button-draft-case-summary"
                    >
                      {draftSummaryMutation.isPending
                        ? <Loader2 className="h-3 w-3 animate-spin" />
                        : <Sparkles className="h-3 w-3" />}
                      Draft with AI
                    </button>
                  </div>
                  <textarea
                    value={description}
                    onChange={e => {
                      descriptionRevisionRef.current += 1;
                      setDescription(e.target.value);
                      setSummaryDraftedByAi(false);
                    }}
                    rows={4}
                    placeholder="Summarize the issue, impact, and important symptoms…"
                    aria-label="Case Summary"
                    data-testid="input-case-summary"
                    className="w-full px-3 py-2 text-sm border border-input rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary resize-none"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {summaryDraftedByAi
                      ? "Drafted by AI — review and edit before creating the case."
                      : "Enter the case details, then use Draft with AI to refine the summary."}
                  </p>
                </div>

                {/* ── Similar Cases ─────────────────────────────── */}
                {suggestions.length > 0 && (
                  <div className="rounded-lg border border-[#B8C7E6] bg-[#F1F5FF] p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-primary uppercase tracking-wide">
                      <MessageSquare className="w-3.5 h-3.5" />
                      Similar past cases — Teams chat context
                    </div>
                    {suggestions.map(s => (
                      <div key={s.id} className="rounded-md bg-white border border-[#D8E4F8] overflow-hidden">
                        {/* Header row */}
                        <button
                          type="button"
                          className="w-full flex items-start justify-between gap-2 px-3 py-2 text-left hover:bg-[#F8FAFF] transition-colors"
                          onClick={() => setExpandedSuggestion(expandedSuggestion === s.id ? null : s.id)}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[10px] font-mono text-muted-foreground">{s.id}</span>
                              <span className="inline-flex items-center px-1.5 py-px rounded text-[9px] font-semibold bg-primary/10 text-primary border border-primary/20">
                                {s.category}
                              </span>
                              <span className={`inline-flex items-center px-1.5 py-px rounded text-[9px] font-semibold border ${
                                s.status.includes("Closed") ? "bg-green-50 text-green-700 border-green-200"
                                  : "bg-orange-50 text-orange-700 border-orange-200"
                              }`}>
                                {s.status}
                              </span>
                            </div>
                            <p className="text-sm font-medium text-foreground mt-0.5 truncate">{s.title}</p>
                          </div>
                          <div className="shrink-0 text-muted-foreground mt-0.5">
                            {expandedSuggestion === s.id
                              ? <ChevronUp className="w-3.5 h-3.5" />
                              : <ChevronDown className="w-3.5 h-3.5" />}
                          </div>
                        </button>

                        {/* Expanded detail */}
                        {expandedSuggestion === s.id && (
                          <div className="px-3 pb-3 pt-1 border-t border-[#E8EEFF] space-y-2">
                            {s.description && (
                              <p className="text-xs text-muted-foreground line-clamp-3">{s.description}</p>
                            )}
                            {s.teamsChats.length > 0 ? (
                              <div className="space-y-1.5">
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-primary/70 flex items-center gap-1">
                                  <MessageSquare className="w-3 h-3" /> Teams chats from this case
                                </p>
                                {s.teamsChats.map((chat, i) => (
                                  <div key={i} className="rounded bg-[#F1F5FF] px-2.5 py-1.5 text-xs">
                                    <span className="font-medium text-foreground">{chat.actor}</span>
                                    <span className="text-muted-foreground mx-1">·</span>
                                    <span className="text-muted-foreground">{chat.timestamp}</span>
                                    <p className="mt-0.5 text-foreground/80">{chat.description}</p>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className="text-xs text-muted-foreground italic">No Teams chat log for this case yet.</p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* ── CRM References ────────────────────────────────── */}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                CRM References
              </h3>
              <div className="space-y-4">

                {/* Customer Account */}
                <AccountCombobox
                  label="Customer Account"
                  icon={<Building2 className="w-3.5 h-3.5 text-muted-foreground" />}
                  placeholder="Search accounts…"
                  required
                  selected={selectedAccount}
                  query={accountQuery}
                  results={accountResults}
                  searchStatus={remote && <CrmSearchStatus search={accountSearch} label="accounts" />}
                  open={accountOpen}
                  onQueryChange={setAccountQuery}
                  onOpen={() => setAccountOpen(true)}
                  onClose={() => setAccountOpen(false)}
                  onSelect={handleSelectAccount}
                  onClear={handleClearAccount}
                  selectedLabel={a => a.name}
                  renderItem={a => (
                    <div>
                      <div className="font-medium truncate">{a.name}</div>
                      <div className="text-[11px] text-muted-foreground">{a.id}</div>
                    </div>
                  )}
                  hint="Type to search from 11K+ accounts"
                />

                {/* Contact */}
                <div className="space-y-3">
                  {!showCreateContact ? (
                    <ContactCombobox
                      label="Contact (optional)"
                      icon={<User className="w-3.5 h-3.5 text-muted-foreground" />}
                      placeholder={selectedAccount ? "Search name, email, or phone for this account…" : "Search by name, email, or phone…"}
                      selected={selectedContact}
                      query={contactQuery}
                      results={contactResults}
                      searchStatus={remote && <CrmSearchStatus search={contactSearch} label="contacts" />}
                      open={contactOpen}
                      onQueryChange={setContactQuery}
                      onOpen={() => setContactOpen(true)}
                      onClose={() => setContactOpen(false)}
                      onSelect={handleSelectContact}
                      onClear={handleClearContact}
                      selectedLabel={c => c.name}
                      labelAction={
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedContact(null);
                            setNewContactFirstName(newContactDraft.current?.firstName ?? initialContactNameParts[0] ?? "");
                            setNewContactLastName(newContactDraft.current?.lastName ?? initialContactNameParts.slice(1).join(" "));
                            setPhone(newContactDraft.current?.phone ?? initialNewContact?.phone ?? "");
                            setEmail(newContactDraft.current?.email ?? initialNewContact?.email ?? "");
                            setShowCreateContact(true);
                          }}
                          className="rounded border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/10"
                          data-testid="button-show-create-contact"
                        >
                          New Contact
                        </button>
                      }
                      renderItem={c => {
                        const acct = getAccount(crm, c.accountId);
                        return (
                          <div>
                            <div className="font-medium truncate">{c.name}</div>
                            <div className="text-[11px] text-muted-foreground flex gap-2 flex-wrap">
                              {c.phone && <span>{c.phone}</span>}
                              {c.email && <span>{c.email}</span>}
                              {acct && !selectedAccount && <span className="text-primary/70">{acct.name}</span>}
                            </div>
                          </div>
                        );
                      }}
                      hint={
                        selectedAccount
                          ? `Showing contacts linked to ${selectedAccount.name}`
                          : "Selecting a contact auto-fills customer, phone & email"
                      }
                    />
                  ) : (
                    <div className="space-y-1" data-testid="new-contact-form">
                      <div className="flex items-center justify-between gap-3">
                        <label className="flex items-center gap-1 text-xs font-medium text-foreground/70">
                          <User className="h-3.5 w-3.5 text-muted-foreground" />
                          Contact (optional)
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            newContactDraft.current = { firstName: newContactFirstName, lastName: newContactLastName, phone, email };
                            setShowCreateContact(false);
                            setNewContactFirstName("");
                            setNewContactLastName("");
                            setPhone("");
                            setEmail("");
                          }}
                          className="rounded border border-border bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground/70 hover:bg-accent"
                        >
                          Existing Contact
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {initialNewContact && <p className="text-xs text-muted-foreground sm:col-span-2">Unverified email suggestion. Confirm that the name, email and phone belong to one person. Uncertain details are left blank for review.</p>}
                        <input
                          type="text"
                          value={newContactFirstName}
                          onChange={event => setNewContactFirstName(event.target.value)}
                          placeholder="First Name"
                          required
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                          data-testid="input-new-contact-first-name"
                        />
                        <input
                          type="text"
                          value={newContactLastName}
                          onChange={event => setNewContactLastName(event.target.value)}
                          placeholder="Last Name"
                          required
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                          data-testid="input-new-contact-last-name"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-foreground/70">Phone Number</label>
                      <input
                        type="tel"
                        value={phone}
                        onChange={event => setPhone(event.target.value)}
                        placeholder="e.g. +1 555 000 0000"
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                        data-testid="input-contact-phone"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-foreground/70">Email</label>
                      <input
                        type="email"
                        value={email}
                        onChange={event => setEmail(event.target.value)}
                        placeholder="contact@company.com"
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                        data-testid="input-contact-email"
                      />
                    </div>
                  </div>
                  {selectedContact && (phone || email) && (
                    <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <CheckCircle2 className="h-3 w-3 text-green-500" />
                      CRM contact details loaded. Confirm this is the email's author.
                    </p>
                  )}
                  {initialValues && !selectedContact && !showCreateContact && (
                    <p className="text-xs text-muted-foreground" data-testid="contact-identity-review">
                      No contact identity confirmed. Select a contact or review a New Contact suggestion; the customer account alone does not identify the sender.
                    </p>
                  )}
                </div>

                {/* Asset */}
                <div className="space-y-3">
                  {!showCreateAsset && (
                    <div role="group" aria-label="Asset search scope" className="flex flex-wrap gap-1 rounded-md border border-input bg-muted/30 p-1">
                      <button type="button"
                        disabled={!selectedAccount}
                        aria-pressed={Boolean(selectedAccount) && assetSearchScope === "account"}
                        onClick={() => { setAssetSearchScope("account"); setAssetOpen(true); }}
                        className={`flex-1 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${selectedAccount && assetSearchScope === "account" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-background"}`}
                        data-testid="asset-search-this-account">
                        Search this account
                      </button>
                      <button type="button"
                        aria-pressed={!selectedAccount || assetSearchScope === "all"}
                        onClick={() => { setAssetSearchScope("all"); setAssetOpen(true); }}
                        className={`flex-1 rounded px-3 py-1.5 text-xs font-medium ${!selectedAccount || assetSearchScope === "all" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-background"}`}
                        data-testid="asset-search-all-accounts">
                        Search all accounts
                      </button>
                    </div>
                  )}
                  {!showCreateAsset ? (
                    <AssetCombobox
                      label="Asset (optional)"
                      icon={<Cpu className="w-3.5 h-3.5 text-muted-foreground" />}
                      placeholder="Search by serial number or asset name…"
                      selected={selectedAsset}
                      query={assetQuery}
                      results={assetResults}
                      searchStatus={remote && <CrmSearchStatus search={assetSearch} label="assets" />}
                      open={assetOpen}
                      onQueryChange={setAssetQuery}
                      onOpen={() => setAssetOpen(true)}
                      onClose={() => setAssetOpen(false)}
                      onSelect={handleSelectAsset}
                      onClear={handleClearAsset}
                      selectedLabel={a => a.name}
                      labelAction={
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedAsset(null);
                            setSerialNumber(selectedAsset ? "" : serialNumber || initialValues?.serialNumber || "");
                            setShowCreateAsset(true);
                          }}
                          className="rounded border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/10"
                          data-testid="button-show-create-asset"
                        >
                          New Asset
                        </button>
                      }
                      renderItem={a => {
                        const acct = getAccount(crm, a.accountId);
                        return (
                          <div>
                            <div className="font-medium truncate">{a.name}</div>
                            <div className="text-[11px] text-muted-foreground flex gap-2 flex-wrap">
                              <span className="font-mono">{a.serialNumber}</span>
                              {acct && <span className="text-primary/70">{acct.name}</span>}
                            </div>
                          </div>
                        );
                      }}
                      hint={!selectedAsset && initialValues?.serialNumber
                        ? `Serial found in email: ${initialValues.serialNumber}. Select an existing asset or choose New Asset.`
                        : "Search all accounts to find another customer's asset. You'll be asked before changing the customer."}
                    />
                  ) : (
                    <div className="space-y-1" data-testid="new-asset-form">
                      <div className="flex items-center justify-between gap-3">
                        <label className="flex items-center gap-1 text-xs font-medium text-foreground/70">
                          <Cpu className="h-3.5 w-3.5 text-muted-foreground" />
                          Asset (optional)
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setShowCreateAsset(false);
                            setNewAssetName("");
                            setSerialNumber("");
                          }}
                          className="rounded border border-border bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground/70 hover:bg-accent"
                        >
                          Existing Asset
                        </button>
                      </div>
                      <input
                        type="text"
                        value={newAssetName}
                        onChange={event => setNewAssetName(event.target.value)}
                        placeholder="Asset Name"
                        required
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                        data-testid="input-new-asset-name"
                      />
                    </div>
                  )}

                  {(showCreateAsset || selectedAsset) && (
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-foreground/70">Serial Number</label>
                      <input
                        type="text"
                        value={serialNumber}
                        onChange={event => setSerialNumber(event.target.value)}
                        readOnly={!!selectedAsset && !showCreateAsset}
                        placeholder="Serial Number"
                        className={`w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 ${
                          selectedAsset && !showCreateAsset ? "bg-muted/30 text-muted-foreground" : ""
                        }`}
                        data-testid="input-asset-serial-number"
                      />
                      {selectedAsset && !showCreateAsset && (
                        <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <CheckCircle2 className="h-3 w-3 text-green-500" />
                          From selected asset
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-border bg-muted/30 shrink-0 rounded-b-xl">
          <div />
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-accent rounded-md transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form=""
              onClick={handleSubmit}
              disabled={
                !canSubmit
                || createMutation.isPending
                || draftSummaryMutation.isPending
                || reviewSubmitPending
              }
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-primary text-white rounded-md hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {createMutation.isPending || reviewSubmitPending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Creating…
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  Create Case
                </>
              )}
            </button>
          </div>
        </div>
      </div>
      <AlertDialog open={Boolean(pendingAsset)} onOpenChange={open => { if (!open) setPendingAsset(null); }}>
        <AlertDialogContent className="z-[10020]" overlayClassName="z-[10010]">
          <AlertDialogHeader>
            <AlertDialogTitle>Change customer to match chosen asset?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingAsset?.name} ({pendingAsset?.serialNumber}) belongs to {pendingAsset ? getAccount(crm, pendingAsset.accountId)?.name : ""}, not {selectedAccount?.name}.
              {" "}Yes will select this asset and change the customer. Any contact belonging to another account will be cleared.
              {" "}No will leave the case unchanged.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">No</AlertDialogCancel>
            <AlertDialogAction type="button" onClick={() => { if (pendingAsset) applySelectedAsset(pendingAsset); }}>Yes</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
