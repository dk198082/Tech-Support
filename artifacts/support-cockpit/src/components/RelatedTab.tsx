import { useEffect, useState } from "react";
import { Box, ChevronDown, Link2, Search, UserRound, UsersRound } from "lucide-react";
import { Case } from "../lib/types";
import { getStatusColor } from "./CaseQueueCard";

interface Props {
  caseData: Case;
  cases?: Case[];
  onSelectCase?: (caseId: string) => void;
  isActive?: boolean;
  compact?: boolean;
}

interface RelatedCase {
  caseData: Case;
  reason: string;
}

interface RelatedSection {
  key: RelatedSectionKey;
  label: string;
  icon: typeof Link2;
  cases: RelatedCase[];
}

type RelatedSectionKey = "asset" | "customer" | "contact" | "similar";

const STOP_WORDS = new Set([
  "after", "again", "been", "case", "from", "have", "into", "issue",
  "that", "the", "this", "with", "when", "where", "your",
]);

function titleWords(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(word => word.length > 2 && !STOP_WORDS.has(word)),
  );
}

function similarScore(current: Case, candidate: Case): number {
  let score = current.category && current.category === candidate.category ? 3 : 0;
  const currentWords = titleWords(current.title);
  const candidateWords = titleWords(candidate.title);
  for (const word of currentWords) {
    if (candidateWords.has(word)) score += 2;
  }
  return score;
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function sectionCases(
  cases: Case[],
  predicate: (candidate: Case) => boolean,
  reason: string,
): RelatedCase[] {
  return cases
    .filter(predicate)
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
    .slice(0, 5)
    .map(caseData => ({ caseData, reason }));
}

function RelatedCaseRow({
  item,
  onSelectCase,
  compact,
}: {
  item: RelatedCase;
  onSelectCase?: (caseId: string) => void;
  compact?: boolean;
}) {
  const { caseData } = item;
  return (
    <button
      type="button"
      onClick={() => onSelectCase?.(caseData.id)}
      disabled={!onSelectCase}
      className={`w-full flex min-w-0 items-start justify-between gap-2 text-left hover:bg-[#F8FAFF] transition-colors disabled:cursor-default ${compact ? "p-2.5" : "p-4"}`}
      data-testid={`related-case-${caseData.id}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <Link2 className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`font-semibold text-primary ${compact ? "text-xs" : "text-base"}`}>{caseData.id}</span>
            <span className={`${compact ? "text-xs" : "text-sm"} text-muted-foreground`}>{formatDate(caseData.createdAt)}</span>
          </div>
          <div className={`${compact ? "text-xs" : "text-sm"} text-foreground leading-snug line-clamp-2`}>{caseData.title}</div>
          <div className={`${compact ? "text-xs" : "text-sm"} text-muted-foreground mt-1`}>{item.reason}</div>
        </div>
      </div>
      <span className={`${compact ? "text-[10px] px-1.5" : "text-sm px-2.5"} font-semibold py-1 rounded-full shrink-0 ${getStatusColor(caseData.status)}`}>
        {caseData.status}
      </span>
    </button>
  );
}

function RelatedSectionView({
  section,
  expanded,
  onToggle,
  onSelectCase,
  compact,
}: {
  section: RelatedSection;
  expanded: boolean;
  onToggle: () => void;
  onSelectCase?: (caseId: string) => void;
  compact?: boolean;
}) {
  const Icon = section.icon;
  if (section.cases.length === 0) return null;

  return (
    <section className="space-y-2" data-testid={`related-section-${section.key}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full flex items-center gap-2 text-left text-sm font-bold text-[#1E2761] hover:text-primary transition-colors"
        data-testid={`toggle-related-section-${section.key}`}
      >
        <Icon className="w-4 h-4" />
        <span>{section.label}</span>
        <span className="text-sm font-normal text-muted-foreground">· {section.cases.length}</span>
        <ChevronDown className={`w-4 h-4 ml-auto transition-transform ${expanded ? "" : "-rotate-90"}`} />
      </button>
      {expanded && (
        <div className="border border-[#E5E5EA] rounded-lg divide-y divide-[#E5E5EA] overflow-hidden">
          {section.cases.map(item => (
            <RelatedCaseRow
              key={`${section.key}-${item.caseData.id}`}
              item={item}
              onSelectCase={onSelectCase}
              compact={compact}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export function RelatedTab({ caseData, cases = [], onSelectCase, isActive = false, compact = false }: Props) {
  const [expandedSections, setExpandedSections] = useState<Set<RelatedSectionKey>>(() => new Set());

  useEffect(() => {
    if (isActive) setExpandedSections(new Set());
  }, [caseData.id, isActive]);

  function toggleSection(key: RelatedSectionKey) {
    setExpandedSections(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const otherCases = cases.filter(candidate => candidate.id !== caseData.id);
  const sameAsset = caseData.assetId
    ? sectionCases(otherCases, candidate => candidate.assetId === caseData.assetId, "Same asset")
    : [];
  const sameCustomer = sectionCases(
    otherCases,
    candidate => candidate.accountId === caseData.accountId,
    "Same customer",
  );
  const sameContact = sectionCases(
    otherCases,
    candidate => candidate.contactId === caseData.contactId,
    "Same contact",
  );
  const similarIssues = otherCases
    .map(candidate => ({ candidate, score: similarScore(caseData, candidate) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || b.candidate.modifiedAt.localeCompare(a.candidate.modifiedAt))
    .slice(0, 5)
    .map(({ candidate }) => ({
      caseData: candidate,
      reason: candidate.category === caseData.category ? `Similar issue · ${candidate.category}` : "Similar issue",
    }));

  const sections: RelatedSection[] = [
    { key: "asset", label: "Same Asset", icon: Box, cases: sameAsset },
    { key: "customer", label: "Same Customer", icon: UsersRound, cases: sameCustomer },
    { key: "contact", label: "Same Contact", icon: UserRound, cases: sameContact },
    { key: "similar", label: "Similar Issues", icon: Search, cases: similarIssues },
  ];
  const hasResults = sections.some(section => section.cases.length > 0);

  return (
    <div className={`${compact ? "p-3 space-y-4" : "p-6 space-y-5"}`} data-testid="related-cases-panel">
      <div>
        <h3 className={`${compact ? "text-sm" : "text-xl"} font-semibold text-foreground`}>Related Cases</h3>
        <p className="text-sm text-muted-foreground mt-1">
          Previous cases connected to this customer, contact, asset, or issue.
        </p>
      </div>

      {hasResults ? (
        sections.map(section => (
          <RelatedSectionView
            key={section.key}
            section={section}
            expanded={expandedSections.has(section.key)}
            onToggle={() => toggleSection(section.key)}
            onSelectCase={onSelectCase}
            compact={compact}
          />
        ))
      ) : (
        <div className="border border-dashed border-[#D1D5DB] rounded-lg p-8 text-center">
          <Link2 className="w-7 h-7 mx-auto text-muted-foreground/50 mb-2" />
          <p className="text-base font-medium text-foreground">No related cases found</p>
          <p className="text-sm text-muted-foreground mt-1">
            New case history will appear here as related cases are created.
          </p>
        </div>
      )}
    </div>
  );
}