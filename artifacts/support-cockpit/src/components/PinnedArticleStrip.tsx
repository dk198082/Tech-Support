import { useState } from "react";
import { ChevronDown, ChevronUp, Pin, X, BookOpen } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import type { KBEntry } from "../lib/types";

const ROOT_CAUSE_BADGE: Record<string, string> = {
  Hardware:      "bg-[#FFE8D9] text-[#E05A00]",
  Software:      "bg-[#E8EEFF] text-primary",
  Configuration: "bg-[#E8F5FF] text-[#0071E3]",
  "User Error":  "bg-[#F5F0FF] text-[#7B2FBE]",
  Unknown:       "bg-[#F0F2F5] text-muted-foreground",
};

interface Props {
  articles: KBEntry[];
  onDismiss: (id: string) => void;
}

export function PinnedArticleStrip({ articles, onDismiss }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [activeId, setActiveId] = useState<string>(() => articles[0]?.id ?? "");

  // Keep activeId valid if articles change
  const activeArticle =
    articles.find(a => a.id === activeId) ?? articles[0] ?? null;

  if (!activeArticle) return null;

  return (
    <div
      className="border-t border-[#E5E5EA] bg-[#F8F9FF] shrink-0"
      data-testid="pinned-article-strip"
    >
      {/* Tab row + controls — always visible */}
      <div className="flex items-center gap-0 px-4 py-2 overflow-x-auto">
        <Pin className="w-3.5 h-3.5 text-primary shrink-0 mr-2" />
        <span className="text-[11px] font-bold text-primary uppercase tracking-wider shrink-0 mr-3">
          Pinned
        </span>

        {/* Article tabs */}
        <div className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto">
          {articles.map(article => (
            <button
              key={article.id}
              onClick={() => {
                setActiveId(article.id);
                if (collapsed) setCollapsed(false);
              }}
              data-testid={`btn-pinned-tab-${article.id}`}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors shrink-0 max-w-[160px] ${
                article.id === activeArticle.id
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground hover:bg-[#F0F2F5]"
              }`}
              title={article.caseTitle}
            >
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                  ROOT_CAUSE_BADGE[article.rootCause] ?? ROOT_CAUSE_BADGE["Unknown"]
                }`}
              >
                {article.rootCause.slice(0, 3)}
              </span>
              <span className="truncate">{article.caseTitle}</span>
              <span
                role="button"
                tabIndex={0}
                onClick={e => {
                  e.stopPropagation();
                  // If dismissing the active tab, switch to the next one
                  if (article.id === activeArticle.id) {
                    const remaining = articles.filter(a => a.id !== article.id);
                    if (remaining.length > 0) setActiveId(remaining[0].id);
                  }
                  onDismiss(article.id);
                }}
                onKeyDown={e => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.stopPropagation();
                    if (article.id === activeArticle.id) {
                      const remaining = articles.filter(a => a.id !== article.id);
                      if (remaining.length > 0) setActiveId(remaining[0].id);
                    }
                    onDismiss(article.id);
                  }
                }}
                data-testid={`btn-dismiss-pinned-${article.id}`}
                className="text-muted-foreground hover:text-destructive transition-colors p-0.5 rounded shrink-0 cursor-pointer"
                title="Dismiss"
              >
                <X className="w-3 h-3" />
              </span>
            </button>
          ))}
        </div>

        {/* Collapse toggle */}
        <button
          onClick={() => setCollapsed(v => !v)}
          className="text-muted-foreground hover:text-foreground transition-colors p-0.5 ml-2 shrink-0"
          data-testid="btn-toggle-pinned-article"
          title={collapsed ? "Expand" : "Collapse"}
        >
          {collapsed
            ? <ChevronUp className="w-4 h-4" />
            : <ChevronDown className="w-4 h-4" />
          }
        </button>
      </div>

      {/* Collapsible body — shows content of the active tab */}
      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <AnimatePresence mode="wait">
              <motion.div
                key={activeArticle.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.12 }}
                className="px-4 pb-3 space-y-2"
              >
                {activeArticle.summary && (
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {activeArticle.summary}
                  </p>
                )}

                {activeArticle.steps.length > 0 ? (
                  <div className="space-y-1">
                    {activeArticle.steps.map((step, i) => (
                      <div
                        key={step.id}
                        className="flex items-start gap-2 text-[11px] text-foreground"
                        data-testid={`pinned-step-${i + 1}`}
                      >
                        <span className="w-4 h-4 rounded-full bg-primary/10 text-primary text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        <span className="leading-snug">{step.text}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <BookOpen className="w-3.5 h-3.5 opacity-50" />
                    <span>No steps listed for this article.</span>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
