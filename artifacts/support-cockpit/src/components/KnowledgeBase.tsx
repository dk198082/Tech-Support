import { useState, useMemo } from "react";
import { Search, BookOpen, ArrowRight, Loader2 } from "lucide-react";
import type { KBEntry } from "../lib/types";
import { useListKbArticles } from "@workspace/api-client-react";
import type { KBArticle } from "@workspace/api-client-react";

const ROOT_CAUSE_BADGE: Record<string, string> = {
  Hardware:      "bg-[#FFE8D9] text-[#E05A00]",
  Software:      "bg-[#E8EEFF] text-primary",
  Configuration: "bg-[#E8F5FF] text-[#0071E3]",
  "User Error":  "bg-[#F5F0FF] text-[#7B2FBE]",
  Unknown:       "bg-[#F0F2F5] text-muted-foreground",
};

/** Cast an API KBArticle to the local KBEntry shape (structurally identical). */
function toKBEntry(a: KBArticle): KBEntry {
  return a as unknown as KBEntry;
}

interface Props {
  onUseSolution: (entry: KBEntry) => void;
}

export function KnowledgeBase({ onUseSolution }: Props) {
  const [query, setQuery] = useState("");

  const { data: articles, isLoading, isError } = useListKbArticles();

  const filtered = useMemo(() => {
    const list = articles ?? [];
    const q = query.toLowerCase().trim();
    if (!q) return list;
    return list.filter(e =>
      e.caseId.toLowerCase().includes(q) ||
      e.caseTitle.toLowerCase().includes(q) ||
      e.rootCause.toLowerCase().includes(q) ||
      e.category.toLowerCase().includes(q) ||
      e.summary.toLowerCase().includes(q) ||
      e.steps.some(s => s.text.toLowerCase().includes(q))
    );
  }, [articles, query]);

  return (
    <div className="flex flex-col h-full">
      {/* Search */}
      <div className="p-3 border-b border-[#E5E5EA] shrink-0">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search knowledge base…"
            data-testid="input-kb-search"
            className="w-full h-9 pl-9 pr-3 text-sm border border-[#E5E5EA] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          />
        </div>
      </div>

      {/* Entry list */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-2">
            <Loader2 className="w-6 h-6 opacity-40 animate-spin" />
            <span>Loading articles…</span>
          </div>
        ) : isError ? (
          <div className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-2">
            <BookOpen className="w-8 h-8 opacity-30" />
            <span>Could not load Knowledge Base</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-32 text-muted-foreground text-sm gap-2">
            <BookOpen className="w-8 h-8 opacity-30" />
            <span>{query ? `No articles match "${query}"` : "No articles yet"}</span>
          </div>
        ) : (
          filtered.map(entry => (
            <div
              key={entry.id}
              className="bg-white border border-[#E5E5EA] rounded-lg p-3 hover:border-primary/40 hover:shadow-sm transition-all"
              data-testid={`kb-entry-${entry.id}`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${ROOT_CAUSE_BADGE[entry.rootCause] ?? ROOT_CAUSE_BADGE["Unknown"]}`}>
                  {entry.rootCause}
                </span>
                <span className="text-[10px] text-muted-foreground shrink-0">{entry.createdAt}</span>
              </div>

              <h3 className="font-semibold text-xs text-foreground mb-1 leading-snug">{entry.caseTitle}</h3>
              <p className="text-[11px] text-muted-foreground mb-2.5 leading-relaxed line-clamp-2">
                {entry.summary}
              </p>

              {entry.steps.length > 0 && (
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

              <button
                onClick={() => onUseSolution(toKBEntry(entry))}
                data-testid={`btn-use-solution-${entry.id}`}
                className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-primary border border-primary rounded-md py-1.5 hover:bg-primary hover:text-white transition-colors mt-1"
              >
                Use This Solution <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
