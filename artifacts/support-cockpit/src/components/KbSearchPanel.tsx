import { useState, useEffect, useRef, useMemo } from "react";
import { Search, BookOpen, ArrowRight, Loader2, Pin, FileText } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import type { KBEntry } from "../lib/types";
import { useSearchKbArticles, useListKbArticles } from "@workspace/api-client-react";
import type { KBArticle } from "@workspace/api-client-react";

function toKBEntry(a: KBArticle): KBEntry {
  return a as unknown as KBEntry;
}

const ROOT_CAUSE_BADGE: Record<string, string> = {
  Hardware:      "bg-[#FFE8D9] text-[#E05A00]",
  Software:      "bg-[#E8EEFF] text-primary",
  Configuration: "bg-[#E8F5FF] text-[#0071E3]",
  "User Error":  "bg-[#F5F0FF] text-[#7B2FBE]",
  Document:      "bg-[#E8F8EE] text-[#1A7F37]",
  Unknown:       "bg-[#F0F2F5] text-muted-foreground",
};

interface Props {
  active?: boolean;
  /** Pre-filled initial query, derived from the case issue or supplied by the user. */
  initialQuery: string;
  /** Retained for API compatibility with callers that provide case context. */
  caseCategory?: string;
  /** Retained for API compatibility; the query is never rewritten from this value. */
  caseDescription?: string;
  onUseSolution: (entry: KBEntry) => void;
  onPinArticle?: (entry: KBEntry) => void;
  onAttachDocument?: (entry: KBEntry) => void;
  onClose: () => void;
}

/** Debounce a value by `delay` ms. */
function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export function KbSearchPanel({ initialQuery, active = true, caseCategory, caseDescription, onUseSolution, onPinArticle, onAttachDocument, onClose }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  const debouncedQuery = useDebounce(query.trim(), 300);

  // Focus the input on mount
  useEffect(() => {
    if (active) inputRef.current?.select();
  }, [active]);

  // Close on Escape
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (active && e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [active, onClose]);

  const {
    data: searchData,
    isLoading: searchLoading,
    isError: searchError,
  } = useSearchKbArticles({ q: debouncedQuery });

  // Only fetch the full KB list when there is no active search query.
  // While the user is searching, the search endpoint covers all results and
  // loading the full list concurrently wastes bandwidth on a large dataset.
  const {
    data: listData,
    isLoading: listLoading,
    isError: listError,
  } = useListKbArticles({
    query: {
      queryKey: ["kb-articles"],
      enabled: debouncedQuery.length === 0,
    },
  });

  const articles = debouncedQuery.length > 0 ? (searchData ?? []) : (listData ?? []);
  const isLoading = debouncedQuery.length > 0 ? searchLoading : listLoading;
  const isError   = debouncedQuery.length > 0 ? searchError   : listError;

  // Client-side filter over list results (search endpoint already filters server-side)
  const filtered = useMemo(() => {
    if (debouncedQuery.length > 0) return articles;
    const q = query.toLowerCase().trim();
    if (!q) return articles;
    return articles.filter(e =>
      e.caseTitle.toLowerCase().includes(q) ||
      e.rootCause.toLowerCase().includes(q) ||
      e.category.toLowerCase().includes(q) ||
      e.summary.toLowerCase().includes(q) ||
      e.steps.some(s => s.text.toLowerCase().includes(q))
    );
  }, [articles, debouncedQuery, query]);

  const isDocument = (entry: KBArticle) => entry.category === "Document" || entry.rootCause === "Document";

  return (
    <div
      className="h-full bg-[#F8F9FA] flex flex-col overflow-hidden"
      data-testid="panel-kb-search"
    >
        {/* Search bar */}
        <div className="px-4 pt-3 pb-3 border-b border-[#E5E5EA] shrink-0 bg-white">
          <div className="relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground pointer-events-none" />
            <input
              ref={inputRef}
              value={query}
              onChange={e => {
                setQuery(e.target.value);
              }}
              placeholder="Search SharePoint articles and documents…"
              data-testid="input-kb-inline-search"
              aria-label="Search Knowledge Base articles"
              className="w-full h-12 pl-12 pr-4 text-base border border-[#E5E5EA] rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
          </div>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          <AnimatePresence mode="wait">
            {isLoading ? (
              <motion.div key="loading"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-2"
              >
                <Loader2 className="w-6 h-6 opacity-40 animate-spin" />
                <span>Searching…</span>
              </motion.div>
            ) : isError ? (
              <motion.div key="error"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-2"
              >
                <BookOpen className="w-8 h-8 opacity-30" />
                <span>Could not load Knowledge Base</span>
              </motion.div>
            ) : filtered.length === 0 ? (
              <motion.div key="empty"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-2"
              >
                <BookOpen className="w-8 h-8 opacity-30" />
                <span>{query.trim() ? `No articles match "${query.trim()}"` : "No articles yet"}</span>
              </motion.div>
            ) : (
              <motion.div key="results"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="space-y-2.5"
              >
                {filtered.length > 0 && (
                  <p className="text-[11px] text-muted-foreground px-1">
                    {filtered.length} article{filtered.length !== 1 ? "s" : ""} found
                  </p>
                )}
                {filtered.map(entry => {
                  const isDoc = isDocument(entry);
                  const documentUrl = isDoc ? `/api/kb/${encodeURIComponent(entry.id)}/file` : undefined;
                  const extension = entry.caseTitle.split(".").pop()?.toLowerCase();
                  const canAttachToEmail = isDoc && ["pdf", "doc", "docx"].includes(extension ?? "");

                  return (
                    <div
                      key={entry.id}
                      className="bg-white border border-[#E5E5EA] rounded-lg p-3 hover:border-primary/40 hover:shadow-sm transition-all"
                      data-testid={`kb-inline-entry-${entry.id}`}
                    >
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-1.5">
                          {isDoc && <FileText className="w-3 h-3 text-[#1A7F37] shrink-0" />}
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${ROOT_CAUSE_BADGE[entry.rootCause] ?? ROOT_CAUSE_BADGE["Unknown"]}`}>
                            {isDoc ? "Document" : entry.rootCause}
                          </span>
                        </div>
                        <span className="text-[10px] text-muted-foreground shrink-0">{entry.createdAt}</span>
                      </div>

                      <h3 className="font-semibold text-xs text-foreground mb-1 leading-snug">{entry.caseTitle}</h3>
                      <p className="text-[11px] text-muted-foreground mb-2.5 leading-relaxed line-clamp-2">
                        {entry.summary}
                      </p>

                      {!isDoc && entry.steps.length > 0 && (
                        <div className="mb-2.5 space-y-1">
                          {entry.steps.slice(0, 2).map((step, i) => (
                            <div key={step.id} className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                              <span className="w-4 h-4 rounded-full bg-[#F0F2F5] text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                                {i + 1}
                              </span>
                              <span className="leading-snug">{step.text}</span>
                            </div>
                          ))}
                          {entry.steps.length > 2 && (
                            <span className="text-[11px] text-muted-foreground pl-5">+{entry.steps.length - 2} more steps…</span>
                          )}
                        </div>
                      )}

                      <div className="flex gap-2 mt-1">
                        {isDoc && documentUrl ? (
                          <>
                            <a
                              href={documentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid={`btn-kb-open-document-${entry.id}`}
                              className="flex-1 flex items-center justify-center gap-1.5 text-xs font-semibold text-[#1A7F37] border border-[#34C759]/50 rounded-md py-1.5 hover:bg-[#E8F8EE] transition-colors"
                            >
                              <FileText className="w-3 h-3" /> Open document
                            </a>
                            {canAttachToEmail && onAttachDocument && (
                              <button
                                type="button"
                                onClick={() => onAttachDocument(toKBEntry(entry))}
                                data-testid={`btn-kb-attach-document-${entry.id}`}
                                className="flex-1 flex items-center justify-center gap-1.5 text-xs font-semibold text-primary border border-primary rounded-md py-1.5 hover:bg-primary hover:text-white transition-colors"
                              >
                                Attach to email
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            {onPinArticle && <button
                              onClick={() => { onPinArticle(toKBEntry(entry)); onClose(); }}
                              data-testid={`btn-kb-inline-pin-${entry.id}`}
                              className="flex-1 flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground border border-[#E5E5EA] rounded-md py-1.5 hover:border-primary hover:text-primary transition-colors"
                            >
                              <Pin className="w-3 h-3" /> Pin Article
                            </button>}
                            <button
                              onClick={() => { onUseSolution(toKBEntry(entry)); onClose(); }}
                              data-testid={`btn-kb-inline-use-${entry.id}`}
                              className="flex-1 flex items-center justify-center gap-1.5 text-xs font-semibold text-primary border border-primary rounded-md py-1.5 hover:bg-primary hover:text-white transition-colors"
                            >
                              Use This Solution <ArrowRight className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
    </div>
  );
}
