import { useState, useEffect, useRef } from "react";
import { Pencil, X } from "lucide-react";
import type { ReactNode } from "react";

export interface CrmPickerOption {
  id: string;
  label: string;
  sublabel?: string;
}

/**
 * Searchable dropdown backed by CRM records. Purely presentational —
 * the caller supplies options via a search callback and receives the
 * selected record's ID. Display data is always re-resolved through the
 * CRM lookup layer, never stored flat.
 */
export function CrmPicker({
  label,
  labelAction,
  value,
  placeholder,
  search,
  loadOptions,
  onSelect,
  onClear,
  testId,
}: {
  label: string;
  /** Optional action displayed alongside the field label. */
  labelAction?: ReactNode;
  /** Resolved display string for the current selection. */
  value: string;
  placeholder: string;
  search: (query: string) => CrmPickerOption[];
  loadOptions?: (query: string) => Promise<{ options: CrmPickerOption[]; truncated: boolean }>;
  onSelect: (id: string) => void;
  /** If provided, the selection is optional and can be cleared. */
  onClear?: () => void;
  testId: string;
}) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const loader = useRef(loadOptions);
  loader.current = loadOptions;
  const [remote, setRemote] = useState<CrmPickerOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!editing || !loader.current) return;
    let active = true;
    setLoading(true); setError(null); setRemote([]); setTruncated(false);
    const timer = setTimeout(() => {
      void loader.current!(query).then(result => {
        if (active) { setRemote(result.options); setTruncated(result.truncated); }
      }).catch(reason => {
        if (active) setError(reason instanceof Error ? reason.message : "Search unavailable.");
      }).finally(() => { if (active) setLoading(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [editing, query, attempt]);

  useEffect(() => { setEditing(false); setQuery(""); }, [value]);

  useEffect(() => {
    if (!editing) return;
    function handle(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setEditing(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, [editing]);

  const results = editing ? (loadOptions ? remote : search(query)) : [];

  return (
    <div className="relative" ref={ref}>
      <div className={`mb-1 flex items-center gap-2 ${labelAction ? "justify-start" : "justify-between"}`}>
        <div className="td-case-field-label text-muted-foreground text-xs font-medium uppercase tracking-wider">{label}</div>
        {labelAction}
      </div>
      {editing ? (
        <div className="relative">
          <input
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            data-testid={`input-${testId}`}
            className="w-full text-sm border border-primary rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary/30"
            placeholder={placeholder}
          />
          <div className="absolute top-full left-0 right-0 mt-0.5 bg-white border border-[#E5E5EA] rounded-md shadow-lg z-50 max-h-48 overflow-y-auto">
            {loading && <div role="status" className="p-2 text-xs text-muted-foreground">Searching…</div>}
            {error && <div role="alert" className="p-2 text-xs">{error} <button type="button" className="underline" onClick={() => setAttempt(v => v + 1)}>Retry</button></div>}
            {!loading && !error && results.length === 0 && (
              <div className="px-3 py-2 text-sm text-muted-foreground italic" data-testid={`empty-${testId}`}>
                No matching records
              </div>
            )}
            {!loading && !error && results.map(opt => (
              <button
                key={opt.id}
                onMouseDown={() => { onSelect(opt.id); setEditing(false); }}
                data-testid={`option-${testId}-${opt.id}`}
                className="w-full text-left px-3 py-2 text-sm hover:bg-[#E8EEFF] text-foreground"
              >
                <div className="font-medium">{opt.label}</div>
                {opt.sublabel && <div className="text-xs text-muted-foreground">{opt.sublabel}</div>}
              </button>
            ))}
            {!loading && !error && truncated && <div className="p-2 text-xs text-muted-foreground">Showing the first 100 matches. Refine your search for more.</div>}
            {onClear && (
              <button
                onMouseDown={() => { onClear(); setEditing(false); }}
                data-testid={`option-${testId}-none`}
                className="w-full text-left px-3 py-2 text-sm hover:bg-[#F0F2F5] text-muted-foreground border-t border-[#E5E5EA] flex items-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" /> Clear selection
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          className="font-medium text-foreground text-sm cursor-pointer hover:text-primary flex items-center gap-1 group/picker"
          onClick={() => setEditing(true)}
          data-testid={`text-${testId}`}
        >
          {value || <span className="text-muted-foreground italic">Not set</span>}
          <Pencil className="w-3 h-3 opacity-0 group-hover/picker:opacity-60 transition-opacity" />
        </div>
      )}
    </div>
  );
}
