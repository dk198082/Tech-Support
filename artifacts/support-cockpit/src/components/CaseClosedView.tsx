import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { BookOpen, CheckCircle2, ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { Case, ResolutionData } from "../lib/types";

const ROOT_CAUSE_COLOR: Record<string, string> = {
  Hardware:      "bg-[#FFE8D9] text-[#E05A00] border-[#E05A00]/20",
  Software:      "bg-[#E8EEFF] text-primary border-primary/20",
  Configuration: "bg-[#E8F5FF] text-[#0071E3] border-[#0071E3]/20",
  "User Error":  "bg-[#F5F0FF] text-[#7B2FBE] border-[#7B2FBE]/20",
  Unknown:       "bg-[#F0F2F5] text-muted-foreground border-[#E5E5EA]",
};

interface Props {
  caseData: Case;
  resolution?: ResolutionData | null;
  onReopen: () => void;
}

/**
 * Inline Case Closed banner rendered above the full case workspace so agents
 * retain complete access to the case record, metadata, emails, activity log,
 * and attachments after resolution and Knowledge Base creation.
 */
export function CaseClosedView({ resolution, onReopen }: Props) {
  const [showDetails, setShowDetails] = useState(false);
  const hasDetails = Boolean(resolution && (resolution.summary?.trim() || resolution.steps.length > 0));

  return (
    <motion.section
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.18 }}
      aria-label="Case closed status"
      className="shrink-0 bg-[#F0FFF4] border-b border-[#34C759]/35"
      data-testid="view-case-closed"
    >
      <div className="px-6 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-[#1A7F37] shrink-0" aria-hidden="true" />
          <span className="font-bold text-[#1A7F37] text-sm">Case Closed</span>
          {resolution?.confirmedAt && (
            <span className="text-[#1A7F37]/80 text-xs sm:text-sm">— {resolution.confirmedAt}</span>
          )}
        </div>

        {resolution && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
              resolution.type === "confirmed"
                ? "bg-white text-[#1A7F37] border-[#34C759]/40"
                : "bg-[#FFF8EE] text-[#B86000] border-[#FF9500]/40"
            }`}>
              {resolution.type === "confirmed" ? "Resolved: Confirmed" : "Resolved: No Response"}
            </span>
            {resolution.rootCause && (
              <span className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${ROOT_CAUSE_COLOR[resolution.rootCause] ?? ROOT_CAUSE_COLOR["Unknown"]}`}>
                {resolution.rootCause}
              </span>
            )}
            {resolution.saveToKB && (
              <span
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0071E3] bg-[#E8F5FF] px-2.5 py-0.5 rounded-full border border-[#0071E3]/25"
                data-testid="badge-saved-to-kb"
              >
                <BookOpen className="w-3 h-3 shrink-0" aria-hidden="true" />
                Saved to Knowledge Base
              </span>
            )}
          </div>
        )}

        <div className="ml-auto flex items-center gap-2 shrink-0">
          {hasDetails && (
            <button
              type="button"
              onClick={() => setShowDetails(open => !open)}
              aria-expanded={showDetails}
              data-testid="btn-toggle-resolution-details"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1A7F37] bg-white/80 border border-[#34C759]/35 rounded-full px-3 py-1 hover:bg-white transition-colors"
            >
              {showDetails ? "Hide Resolution" : "View Resolution"}
              {showDetails ? <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>
          )}
          <button
            type="button"
            onClick={onReopen}
            data-testid="btn-reopen-case"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#18243a] bg-white border border-[#D0D7DE] rounded-full px-3 py-1 hover:border-primary hover:text-primary transition-colors"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reopen Case
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {showDetails && resolution && (
          <motion.div
            key="resolution-details"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.16 }}
            className="overflow-hidden border-t border-[#34C759]/25 bg-white/85"
            data-testid="panel-closed-resolution-details"
          >
            <div className="px-6 py-4 space-y-4">
              {resolution.summary?.trim() && (
                <div>
                  <h4 className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                    Resolution Summary
                  </h4>
                  <p className="text-sm text-foreground leading-relaxed bg-[#F8F9FA] rounded-lg p-3 border border-[#E5E5EA]">
                    {resolution.summary}
                  </p>
                </div>
              )}

              {resolution.steps.length > 0 && (
                <div>
                  <h4 className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                    Solution Steps
                  </h4>
                  <ol className="space-y-1.5">
                    {resolution.steps.map((step, i) => (
                      <li key={step.id} className="flex items-start gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-[#34C759]/15 text-[#1A7F37] text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        <span className="text-sm text-foreground">{step.text}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}
