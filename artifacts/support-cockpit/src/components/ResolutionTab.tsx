import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen, FileText, Loader2, RefreshCw, Sparkles,
  AlertCircle, ChevronRight, CheckCircle2,
} from "lucide-react";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Case } from "../lib/types";
import { cn } from "../lib/utils";

// ---------------------------------------------------------------------------
// Types — mirror the backend ResolutionSuggestions shape
// ---------------------------------------------------------------------------

interface SuggestionSource {
  kind: "case" | "article";
  id: string;
  title: string;
  status?: string;
  category?: string;
  url?: string;
}

interface ResolutionSuggestions {
  caseId: string;
  approach: string;
  steps: string[];
  sources: SuggestionSource[];
  generatedAt: string;
  fromCache: boolean;
  aiAvailable: boolean;
}

// ---------------------------------------------------------------------------
// Query helpers
// ---------------------------------------------------------------------------

function resolutionQueryKey(caseId: string) {
  return ["cases", caseId, "resolution"] as const;
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

async function fetchSuggestions(caseId: string): Promise<ResolutionSuggestions> {
  return apiFetch<ResolutionSuggestions>(`/api/cases/${caseId}/resolution`);
}

async function triggerRefresh(caseId: string): Promise<ResolutionSuggestions> {
  return apiFetch<ResolutionSuggestions>(`/api/cases/${caseId}/resolution/refresh`, {
    method: "POST",
  });
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function SourceBadge({ source }: { source: SuggestionSource }) {
  const isCase = source.kind === "case";
  return (
    <div className="flex items-start gap-2 py-2 px-3 rounded-lg bg-[#F5F5F7] text-sm">
      {isCase
        ? <FileText className="h-3.5 w-3.5 text-[#8E8E93] mt-0.5 shrink-0" />
        : <BookOpen className="h-3.5 w-3.5 text-[#8E8E93] mt-0.5 shrink-0" />}
      <div className="min-w-0">
        <p className="font-medium text-[#1C1C1E] truncate">{source.title}</p>
        {isCase && source.status && (
          <p className="text-[11px] text-[#8E8E93] mt-0.5">
            {source.id} · {source.status}
          </p>
        )}
        {!isCase && source.category && (
          <p className="text-[11px] text-[#8E8E93] mt-0.5">KB · {source.category}</p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

interface Props {
  caseData: Case;
  compact?: boolean;
}

export default function ResolutionTab({ caseData, compact = false }: Props) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: resolutionQueryKey(caseData.id),
    queryFn: () => fetchSuggestions(caseData.id),
    // Load automatically when the tab is opened. TanStack Query keeps the
    // result for the case, while the API provides a 30-minute server cache.
    enabled: true,
    staleTime: 25 * 60 * 1000, // respect server-side 30-min TTL
    retry: 1,
  });

  const refreshMutation = useMutation({
    mutationFn: () => triggerRefresh(caseData.id),
    onSuccess: (data) => {
      queryClient.setQueryData(resolutionQueryKey(caseData.id), data);
    },
  });

  const data = query.data;
  const isLoading = query.isLoading || refreshMutation.isPending;
  const isError = query.isError && !refreshMutation.isPending;

  // ── Loading ────────────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 px-6 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-[#5856D6]" />
        <p className="text-sm text-[#8E8E93]">
          Loading resolution suggestions…
        </p>
      </div>
    );
  }

  // ── Error ──────────────────────────────────────────────────────────────────
  if (isError) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-20 px-6 text-center">
        <AlertCircle className="h-7 w-7 text-destructive" />
        <div>
          <p className="font-semibold text-[#1C1C1E]">Could not generate suggestions</p>
          <p className="text-sm text-[#8E8E93] mt-1">
            {query.error instanceof Error ? query.error.message : "An error occurred"}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => query.refetch()} className="gap-2">
          <RefreshCw className="h-3.5 w-3.5" />
          Try again
        </Button>
      </div>
    );
  }

  // ── No AI configured ────────────────────────────────────────────────────────
  if (data && !data.aiAvailable) {
    return (
      <div className={`${compact ? "p-3" : "p-6"} space-y-4`}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-[#1C1C1E] text-sm">Resolution Suggestions</h3>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-start gap-3">
          <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
          <p className="text-sm text-amber-800">
            AI suggestions are not available — the OpenAI integration is not configured.
            Source matches from cases and KB articles are shown below.
          </p>
        </div>
        {data.sources.length > 0 && (
          <SourceSection sources={data.sources} />
        )}
      </div>
    );
  }

  // ── Results ────────────────────────────────────────────────────────────────
  if (!data) return null;

  const caseSources = data.sources.filter(s => s.kind === "case");
  const articleSources = data.sources.filter(s => s.kind === "article");

  return (
    <div className={`${compact ? "p-3" : "p-6"} space-y-5`}>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#5856D6]" />
          <h3 className="font-semibold text-[#1C1C1E] text-sm">Resolution Suggestions</h3>
          {data.fromCache && (
            <Badge
              variant="secondary"
              title="These suggestions were generated earlier for this case. Regenerate if the case or available sources have changed."
              className="text-[10px] px-1.5 py-0 h-5 gap-1 bg-[#F2F2F7] text-[#636366] border border-[#D1D1D6]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#8E8E93]" />
              Cached
            </Badge>
          )}
          <Button
            variant="outline"
            size="sm"
            title="Generate fresh suggestions using the latest case details and available sources"
            className="h-8 gap-1.5 border-[#5856D6]/40 bg-[#F0F0FF] px-2.5 text-xs font-semibold text-[#5856D6] shadow-sm hover:border-[#5856D6] hover:bg-[#E6E5FF] hover:text-[#3A38A8]"
            onClick={() => refreshMutation.mutate()}
            disabled={refreshMutation.isPending}
          >
            <RefreshCw className={cn("h-3 w-3", refreshMutation.isPending && "animate-spin")} />
            Regenerate
          </Button>
        </div>
      </div>

      {/* Approach */}
      {data.approach && (
        <div className="rounded-xl bg-[#F0F0FF] border border-[#E0E0FA] px-4 py-3">
          <p className="text-sm text-[#3A38A8] leading-relaxed">{data.approach}</p>
        </div>
      )}

      {/* Steps */}
      {data.steps.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#8E8E93] uppercase tracking-wide">Steps</p>
          <ol className="space-y-2">
            {data.steps.map((step, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className="flex-shrink-0 w-6 h-6 rounded-full bg-[#5856D6] text-white text-[11px] font-bold flex items-center justify-center mt-0.5">
                  {i + 1}
                </span>
                <p className="text-sm text-[#1C1C1E] leading-relaxed pt-0.5">{step}</p>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm text-[#8E8E93] py-2">
          <CheckCircle2 className="h-4 w-4" />
          No specific steps generated — check the source articles below.
        </div>
      )}

      {/* Sources */}
      {data.sources.length > 0 && (
        <div className="space-y-3 pt-1 border-t border-[#E5E5EA]">
          <p className="text-xs font-semibold text-[#8E8E93] uppercase tracking-wide pt-2">Sources used</p>
          {caseSources.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-[#8E8E93] font-medium flex items-center gap-1">
                <FileText className="h-3 w-3" /> Similar Cases
              </p>
              <div className="space-y-1.5">
                {caseSources.map(s => <SourceBadge key={s.id} source={s} />)}
              </div>
            </div>
          )}
          {articleSources.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-[#8E8E93] font-medium flex items-center gap-1">
                <BookOpen className="h-3 w-3" /> KB Articles
              </p>
              <div className="space-y-1.5">
                {articleSources.map(s => <SourceBadge key={s.id} source={s} />)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Timestamp */}
      <p className="text-[11px] text-[#C7C7CC]">
        Generated {new Date(data.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </p>
    </div>
  );
}

function SourceSection({ sources }: { sources: SuggestionSource[] }) {
  return (
    <div className="space-y-1.5">
      {sources.map(s => <SourceBadge key={s.id} source={s} />)}
    </div>
  );
}
