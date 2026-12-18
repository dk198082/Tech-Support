import { useEffect, useMemo, useRef, useState } from "react";
import { UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { resolveEmailRecipientKind } from "../lib/email-recipient";

export type RecipientField = "to" | "cc" | "bcc";

export interface Recipient {
  address: string;
  label: string;
  kind: "external" | "internal";
  detail?: string;
}

export interface RecipientOption extends Recipient {}

export type RecipientState = Record<RecipientField, Recipient[]>;
export type RecipientDraftState = Record<RecipientField, string>;

interface Props {
  recipients: RecipientState;
  drafts: RecipientDraftState;
  options: RecipientOption[];
  onRecipientsChange: (next: RecipientState) => void;
  onDraftsChange: (next: RecipientDraftState) => void;
  fields?: RecipientField[];
  testIdPrefix?: string;
  showPickerButtons?: boolean;
  isDirectoryLoading?: boolean;
  isDirectoryError?: boolean;
}

const FIELDS: RecipientField[] = ["to", "cc", "bcc"];

function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

function isValidEmail(address: string): boolean {
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address.trim());
}

function isCompleteAddressDraft(value: string): boolean {
  const addresses = value.split(/[;,]/).map(address => address.trim()).filter(Boolean);
  return addresses.length > 0 && addresses.every(isValidEmail);
}

function initialsFor(label: string): string {
  return label
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word[0] ?? "")
    .join("")
    .toLowerCase();
}

function matchesOption(option: RecipientOption, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return option.label.toLowerCase().includes(normalized)
    || option.address.toLowerCase().includes(normalized)
    || initialsFor(option.label) === normalized;
}

function emptyDrafts(): RecipientDraftState {
  return { to: "", cc: "", bcc: "" };
}

export function normalizeRecipientState(state: RecipientState): RecipientState {
  const seen = new Set<string>();
  return {
    to: state.to.filter(recipient => {
      const address = normalizeAddress(recipient.address);
      if (!address || seen.has(address)) return false;
      seen.add(address);
      return true;
    }),
    cc: state.cc.filter(recipient => {
      const address = normalizeAddress(recipient.address);
      if (!address || seen.has(address)) return false;
      seen.add(address);
      return true;
    }),
    bcc: state.bcc.filter(recipient => {
      const address = normalizeAddress(recipient.address);
      if (!address || seen.has(address)) return false;
      seen.add(address);
      return true;
    }),
  };
}

function recipientFromOption(option: RecipientOption): Recipient {
  return {
    address: option.address.trim(),
    label: option.label.trim() || option.address.trim(),
    kind: resolveEmailRecipientKind(option.address, option.kind),
    ...(option.detail ? { detail: option.detail } : {}),
  };
}

export function OutlookRecipientPicker({
  recipients,
  drafts,
  options,
  onRecipientsChange,
  onDraftsChange,
  fields = FIELDS,
  testIdPrefix = "recipient",
  showPickerButtons = true,
  isDirectoryLoading = false,
  isDirectoryError = false,
}: Props) {
  const sectionRef = useRef<HTMLDivElement>(null);
  const [activeField, setActiveField] = useState<RecipientField | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [hasNavigatedSuggestions, setHasNavigatedSuggestions] = useState(false);
  const inputRefs = useRef<Partial<Record<RecipientField, HTMLInputElement>>>({});

  const normalizedOptions = useMemo(() => {
    const seen = new Set<string>();
    return options.filter(option => {
      const address = normalizeAddress(option.address);
      if (!isValidEmail(address) || seen.has(address)) return false;
      seen.add(address);
      return true;
    });
  }, [options]);

  const selectedAddresses = useMemo(
    () => new Set(FIELDS.flatMap(field => recipients[field]).map(recipient => normalizeAddress(recipient.address))),
    [recipients],
  );

  useEffect(() => {
    if (!activeField) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (sectionRef.current?.contains(event.target as Node)) return;
      if (isCompleteAddressDraft(drafts[activeField])) {
        commitValue(activeField, drafts[activeField]);
      } else {
        closeLookup(activeField);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onDraftsChange({ ...drafts, [activeField]: "" });
      setActiveField(null);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [activeField, drafts, onDraftsChange, onRecipientsChange, recipients, normalizedOptions]);

  function updateDraft(field: RecipientField, value: string) {
    onDraftsChange({ ...drafts, [field]: value });
    setActiveField(field);
    setHighlightedIndex(0);
    setHasNavigatedSuggestions(false);
  }

  function closeLookup(field: RecipientField) {
    onDraftsChange({ ...drafts, [field]: "" });
    setActiveField(null);
    setHasNavigatedSuggestions(false);
  }

  function placeRecipient(field: RecipientField, recipient: Recipient) {
    const next: RecipientState = {
      to: recipients.to.filter(item => normalizeAddress(item.address) !== normalizeAddress(recipient.address)),
      cc: recipients.cc.filter(item => normalizeAddress(item.address) !== normalizeAddress(recipient.address)),
      bcc: recipients.bcc.filter(item => normalizeAddress(item.address) !== normalizeAddress(recipient.address)),
    };
    next[field] = [...next[field], recipientFromOption(recipient)];
    onRecipientsChange(normalizeRecipientState(next));
    onDraftsChange({ ...drafts, [field]: "" });
    setActiveField(null);
    setHasNavigatedSuggestions(false);
  }

  function commitValue(field: RecipientField, rawValue: string): boolean {
    const values = rawValue.split(/[;,]/).map(value => value.trim()).filter(Boolean);
    if (values.length === 0) return false;

    let next = recipients;
    let committed = false;
    for (const value of values) {
      const normalized = normalizeAddress(value);
      const exact = normalizedOptions.find(option => normalizeAddress(option.address) === normalized);
      const matches = normalizedOptions.filter(option => matchesOption(option, value));
      // A complete typed address must never be replaced by a partial contact match.
      const option = exact ?? (!isValidEmail(value) && matches.length === 1 ? matches[0] : undefined);

      if (option) {
        const optionAddress = normalizeAddress(option.address);
        const withoutDuplicate: RecipientState = {
          to: next.to.filter(item => normalizeAddress(item.address) !== optionAddress),
          cc: next.cc.filter(item => normalizeAddress(item.address) !== optionAddress),
          bcc: next.bcc.filter(item => normalizeAddress(item.address) !== optionAddress),
        };
        withoutDuplicate[field] = [...withoutDuplicate[field], recipientFromOption(option)];
        next = normalizeRecipientState(withoutDuplicate);
        committed = true;
        continue;
      }

      if (isValidEmail(value)) {
        const custom: Recipient = {
          address: value,
          label: value,
          kind: resolveEmailRecipientKind(value),
        };
        const withoutDuplicate: RecipientState = {
          to: next.to.filter(item => normalizeAddress(item.address) !== normalized),
          cc: next.cc.filter(item => normalizeAddress(item.address) !== normalized),
          bcc: next.bcc.filter(item => normalizeAddress(item.address) !== normalized),
        };
        withoutDuplicate[field] = [...withoutDuplicate[field], custom];
        next = normalizeRecipientState(withoutDuplicate);
        committed = true;
        continue;
      }

      if (matches.length > 1) {
        toast.error("Choose a recipient", { description: `"${value}" matches more than one person.` });
      } else {
        toast.error("Recipient not added", { description: "Choose a suggestion or enter a complete email address." });
      }
    }

    if (!committed) return false;
    onRecipientsChange(next);
    onDraftsChange({ ...drafts, [field]: "" });
    setActiveField(null);
    setHasNavigatedSuggestions(false);
    return true;
  }

  function removeRecipient(field: RecipientField, address: string) {
    onRecipientsChange({
      ...recipients,
      [field]: recipients[field].filter(recipient => normalizeAddress(recipient.address) !== normalizeAddress(address)),
    });
  }

  function renderRow(field: RecipientField) {
    const query = drafts[field].trim();
    const available = normalizedOptions.filter(option =>
      !selectedAddresses.has(normalizeAddress(option.address)) && matchesOption(option, query),
    );
    const canAddAddress = isValidEmail(query)
      && !normalizedOptions.some(option => normalizeAddress(option.address) === normalizeAddress(query));
    const isOpen = activeField === field;
    const inputTestId = testIdPrefix === "recipient"
      ? `input-${field}`
      : testIdPrefix === "triage-compose"
        ? `triage-compose-${field}`
        : `${testIdPrefix}-input-${field}`;
    const removeTestId = testIdPrefix === "recipient"
      ? `remove-recipient-${field}`
      : `${testIdPrefix}-remove-${field}`;
    const pickerButtonTestId = testIdPrefix === "recipient"
      ? `btn-add-recipient-${field}`
      : `${testIdPrefix}-picker-button-${field}`;

    return (
      <div className="relative flex items-start gap-1.5 text-xs" key={field}>
        <span className="w-10 shrink-0 pt-1.5 text-muted-foreground">{field.toUpperCase()}:</span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 rounded-md border border-[#E5E5EA] px-1.5 py-1 focus-within:border-primary">
          {recipients[field].map(recipient => (
            <span
              key={normalizeAddress(recipient.address)}
              title={recipient.address}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                recipient.kind === "internal" ? "bg-[#E8EEFF] text-primary" : "bg-[#EAF8F3] text-[#087F5B]"
              }`}
            >
              {recipient.label}
              <button
                type="button"
                onClick={() => removeRecipient(field, recipient.address)}
                className="rounded-full hover:bg-black/10"
                aria-label={`Remove ${recipient.address} from ${field.toUpperCase()}`}
                data-testid={`${removeTestId}-${recipient.address}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <input
            ref={input => { if (input) inputRefs.current[field] = input; }}
            type="text"
            value={drafts[field]}
            onFocus={() => { setActiveField(field); setHighlightedIndex(0); }}
            onClick={() => { setActiveField(field); setHighlightedIndex(0); setHasNavigatedSuggestions(false); }}
            onChange={event => updateDraft(field, event.target.value)}
            onBlur={event => {
              if (isCompleteAddressDraft(drafts[field])) {
                commitValue(field, drafts[field]);
              } else if (!sectionRef.current?.contains(event.relatedTarget as Node)) {
                closeLookup(field);
              }
            }}
            onKeyDown={event => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeLookup(field);
                return;
              }
              if (event.key === "ArrowDown" && available.length > 0) {
                event.preventDefault();
                setActiveField(field);
                setHighlightedIndex(index => Math.min(index + 1, available.length - 1));
                setHasNavigatedSuggestions(true);
                return;
              }
              if (event.key === "ArrowUp" && available.length > 0) {
                event.preventDefault();
                setActiveField(field);
                setHighlightedIndex(index => Math.max(index - 1, 0));
                setHasNavigatedSuggestions(true);
                return;
              }
              if (event.key === "Enter" || event.key === "," || event.key === ";") {
                event.preventDefault();
                if (event.key === "Enter" && hasNavigatedSuggestions && available.length > 0 && highlightedIndex < available.length) {
                  placeRecipient(field, available[highlightedIndex]);
                } else {
                  commitValue(field, drafts[field]);
                }
                return;
              }
              if (event.key === "Backspace" && !drafts[field] && recipients[field].length > 0) {
                removeRecipient(field, recipients[field][recipients[field].length - 1].address);
              }
            }}
            placeholder={recipients[field].length > 0 ? "Add recipient…" : "Type name or email address…"}
            data-testid={inputTestId}
            className="min-w-[120px] flex-1 bg-transparent py-0.5 text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
            aria-controls={isOpen ? `${testIdPrefix}-picker-${field}` : undefined}
            aria-expanded={isOpen}
            aria-autocomplete="list"
          />
        </div>
        {showPickerButtons && (
          <button
            type="button"
            onClick={() => {
              if (activeField === field) {
                closeLookup(field);
                return;
              }
              setActiveField(field);
              setHighlightedIndex(0);
              setHasNavigatedSuggestions(false);
              inputRefs.current[field]?.focus();
            }}
            data-testid={pickerButtonTestId}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-[#E8EEFF] hover:text-primary"
            title={`Add person to ${field.toUpperCase()}`}
            aria-label={`Add person to ${field.toUpperCase()}`}
          >
            <UserPlus className="h-4 w-4" strokeWidth={2.25} />
          </button>
        )}
        {isOpen && (
          <div
            id={`${testIdPrefix}-picker-${field}`}
            role="listbox"
            className="absolute left-11 right-8 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-[#E5E5EA] bg-white p-1 shadow-xl"
            data-testid={`${testIdPrefix}-picker-${field}`}
          >
            {isDirectoryLoading && (
              <div className="px-2.5 py-2 text-xs text-muted-foreground">Loading employee directory…</div>
            )}
            {isDirectoryError && (
              <div className="px-2.5 py-2 text-xs text-amber-700">Employee directory is temporarily unavailable.</div>
            )}
            {canAddAddress && (
              <button
                type="button"
                role="option"
                aria-selected={false}
                onPointerDown={event => event.preventDefault()}
                onClick={() => commitValue(field, query)}
                className="w-full rounded-md px-2.5 py-2 text-left text-xs font-semibold text-foreground hover:bg-[#F0F2F5]"
                data-testid={`${testIdPrefix}-use-address-${field}`}
              >
                Use {query}
              </button>
            )}
            {!isDirectoryLoading && available.length > 0 && available.map((option, index) => (
              <button
                key={normalizeAddress(option.address)}
                type="button"
                role="option"
                aria-selected={index === highlightedIndex}
                onPointerDown={event => event.preventDefault()}
                onClick={() => placeRecipient(field, option)}
                className={`w-full rounded-md px-2.5 py-2 text-left transition-colors ${
                  index === highlightedIndex ? "bg-[#F0F2F5]" : "hover:bg-[#F0F2F5]"
                }`}
                data-testid={`${testIdPrefix}-option-${field}-${option.address}`}
              >
                <span className="block truncate text-xs font-semibold text-foreground">{option.label}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {option.address}{option.detail ? ` · ${option.detail}` : ""}
                </span>
              </button>
            ))}
            {!isDirectoryLoading && available.length === 0 && !canAddAddress && (
              <div className="px-2.5 py-2 text-xs text-muted-foreground">
                {query ? "No matching recipients. Enter a complete email address to add one." : "All available recipients are already added."}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={sectionRef} className="space-y-1.5">
      {fields.map(renderRow)}
    </div>
  );
}

export function emptyRecipientState(): RecipientState {
  return { to: [], cc: [], bcc: [] };
}

export function emptyRecipientDrafts(): RecipientDraftState {
  return emptyDrafts();
}