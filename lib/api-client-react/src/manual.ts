/**
 * API endpoints intentionally kept outside the generated OpenAPI client.
 *
 * Keep this separate from generated/ so `pnpm --filter @workspace/api-spec
 * run codegen` cannot erase production client exports that pre-date the
 * current API specification.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import type {
  QueryKey,
  UseMutationOptions,
  UseMutationResult,
  UseQueryOptions,
  UseQueryResult,
} from "@tanstack/react-query";
import { customFetch } from "./custom-fetch";
import type { BodyType, ErrorType } from "./custom-fetch";
import type { CaseLogEntry } from "./generated/api.schemas";

type SecondParameter<T extends (...args: never) => unknown> = Parameters<T>[1];

export interface CreateCaseLogInput {
  type: string;
  actor: string;
  timestamp: string;
  description: string;
}

export interface CaseSuggestionChat {
  actor: string;
  timestamp: string;
  description: string;
}

export interface CaseSuggestion {
  id: string;
  title: string;
  category: string;
  status: string;
  description: string;
  teamsChats: CaseSuggestionChat[];
}

export type GetCaseSuggestionsParams = {
  q: string;
  category?: string;
};

declare module "./generated/api.schemas" {
  interface QueueStats {
    slaPerformance?: {
      solutionId: {
        total: { met: number; breached: number; running: number };
        byPriority: Record<string, { met: number; breached: number; running: number }>;
      };
      resolution: {
        total: { met: number; breached: number; running: number };
        byPriority: Record<string, { met: number; breached: number; running: number }>;
      };
    };
  }
}

export const createCaseLog = (
  caseId: string,
  data: BodyType<CreateCaseLogInput>,
  options?: SecondParameter<typeof customFetch>,
): Promise<CaseLogEntry> =>
  customFetch<CaseLogEntry>(`/api/cases/${caseId}/log`, {
    ...options,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

export const getCreateCaseLogMutationOptions = <
  TError = ErrorType<unknown>,
  TContext = unknown,
>(
  options?: {
    mutation?: UseMutationOptions<
      Awaited<ReturnType<typeof createCaseLog>>,
      TError,
      { caseId: string; data: BodyType<CreateCaseLogInput> },
      TContext
    >;
    request?: SecondParameter<typeof customFetch>;
  },
): UseMutationOptions<
  Awaited<ReturnType<typeof createCaseLog>>,
  TError,
  { caseId: string; data: BodyType<CreateCaseLogInput> },
  TContext
> => {
  const { mutation: mutationOptions, request } = options ?? {};
  return {
    mutationFn: ({ caseId, data }) => createCaseLog(caseId, data, request),
    ...mutationOptions,
  };
};

export const useCreateCaseLog = <TError = ErrorType<unknown>, TContext = unknown>(
  options?: Parameters<typeof getCreateCaseLogMutationOptions<TError, TContext>>[0],
): UseMutationResult<
  Awaited<ReturnType<typeof createCaseLog>>,
  TError,
  { caseId: string; data: BodyType<CreateCaseLogInput> },
  TContext
> => useMutation(getCreateCaseLogMutationOptions(options));

export const getGetCaseSuggestionsUrl = (params: GetCaseSuggestionsParams): string => {
  const search = new URLSearchParams({ q: params.q });
  if (params.category) search.set("category", params.category);
  return `/api/cases/suggestions?${search.toString()}`;
};

export const getCaseSuggestions = (
  params: GetCaseSuggestionsParams,
  options?: SecondParameter<typeof customFetch>,
): Promise<CaseSuggestion[]> =>
  customFetch<CaseSuggestion[]>(getGetCaseSuggestionsUrl(params), options);

export const getGetCaseSuggestionsQueryKey = (params: GetCaseSuggestionsParams) =>
  ["getCaseSuggestions", params] as const;

export const getGetCaseSuggestionsQueryOptions = <TError = ErrorType<unknown>>(
  params: GetCaseSuggestionsParams,
  options?: {
    query?: UseQueryOptions<
      Awaited<ReturnType<typeof getCaseSuggestions>>,
      TError,
      Awaited<ReturnType<typeof getCaseSuggestions>>,
      QueryKey
    >;
    request?: SecondParameter<typeof customFetch>;
  },
): UseQueryOptions<
  Awaited<ReturnType<typeof getCaseSuggestions>>,
  TError,
  Awaited<ReturnType<typeof getCaseSuggestions>>,
  QueryKey
> => {
  const { query: queryOptions, request } = options ?? {};
  return {
    queryKey: queryOptions?.queryKey ?? getGetCaseSuggestionsQueryKey(params),
    queryFn: () => getCaseSuggestions(params, request),
    enabled: !!(params.q && params.q.length >= 3),
    ...queryOptions,
  };
};

export const useGetCaseSuggestions = <TError = ErrorType<unknown>>(
  params: GetCaseSuggestionsParams,
  options?: Parameters<typeof getGetCaseSuggestionsQueryOptions<TError>>[1],
): UseQueryResult<Awaited<ReturnType<typeof getCaseSuggestions>>, TError> =>
  useQuery(getGetCaseSuggestionsQueryOptions(params, options));