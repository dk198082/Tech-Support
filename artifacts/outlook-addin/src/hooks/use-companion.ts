import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/companion-api';
import type {
  Case,
  CaseNextStepState,
  CaseCustomerContext,
  MicrosoftAuthStatus,
  OutlookMessageContext,
  EmailMessage,
  NextStepProposal,
  NextStepApprovalInput,
  ApprovedNextStep,
} from '@workspace/api-client-react';

export type MessageRef = { messageId: string; mode: 'personal' | 'support' };
export type ApiError = { status?: number; message?: string };

export const keys = {
  context: (r: MessageRef) => ['outlook-context', r.mode, r.messageId] as const,
  case: (id: string) => ['case', id] as const,
  cases: ['cases'] as const,
  nextStep: (id: string) => ['case', id, 'next-step'] as const,
  customerContext: (id: string) => ['case', id, 'customer-context'] as const,
  ms: ['ms-status'] as const,
};

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const fetchContext = (r: MessageRef) =>
  api<OutlookMessageContext>('/outlook/message/context', post(r));
export const linkMessage = (r: MessageRef, caseId: string) =>
  api<OutlookMessageContext>('/outlook/message/link', post({ ...r, caseId }));
export const quickUpdate = (caseId: string, body: unknown) =>
  api<Case>(`/outlook/cases/${encodeURIComponent(caseId)}/quick-update`, post(body));
export const proposeReply = (caseId: string, instructions?: string) =>
  api<{ text: string; sources: { id: string; title: string }[] }>(
    `/outlook/cases/${encodeURIComponent(caseId)}/reply-proposal`,
    post(instructions ? { instructions } : {}),
  );

export const proposeNextStep = (caseId: string, refresh = false) =>
  api<NextStepProposal>(`/cases/${encodeURIComponent(caseId)}/next-step/suggest`, post({ refresh }));
export const approveNextStep = (caseId: string, input: NextStepApprovalInput) =>
  api<ApprovedNextStep>(`/cases/${encodeURIComponent(caseId)}/next-step`, {
    method: 'PUT', body: JSON.stringify(input),
  });

const noRetryOnAuth = (n: number, e: unknown) => {
  const s = (e as ApiError)?.status;
  return n < 2 && s !== 401 && s !== 403 && s !== 404;
};

export function useMessageContext(ref: MessageRef | null) {
  return useQuery({
    queryKey: ref ? keys.context(ref) : ['outlook-context', 'none'],
    queryFn: () => fetchContext(ref!),
    enabled: !!ref,
    retry: noRetryOnAuth,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: 30_000,
  });
}

export function useCase(id: string | null | undefined) {
  return useQuery({
    queryKey: keys.case(id ?? ''),
    queryFn: () => api<Case>(`/cases/${encodeURIComponent(id!)}`),
    enabled: !!id,
    refetchInterval: 30_000,
    retry: noRetryOnAuth,
  });
}

export function useCases(enabled = true) {
  return useQuery({ queryKey: keys.cases, queryFn: () => api<Case[]>('/cases'), enabled, staleTime: 30_000, retry: noRetryOnAuth });
}

export function useNextStep(id: string | null | undefined) {
  return useQuery({
    queryKey: keys.nextStep(id ?? ''),
    queryFn: ({ signal }) => api<CaseNextStepState>(`/cases/${encodeURIComponent(id!)}/next-step`, { signal }),
    enabled: !!id,
    retry: false,
    refetchInterval: 30_000,
  });
}

export function useMicrosoftStatus(enabled = true) {
  return useQuery({
    queryKey: keys.ms,
    queryFn: () => api<MicrosoftAuthStatus>('/auth/microsoft/status'),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

/** Routine case reading must never download the full CRM collections. */
export function useCustomerContext(id: string | null | undefined) {
  return useQuery({
    queryKey: keys.customerContext(id ?? ''),
    queryFn: ({ signal }) => api<CaseCustomerContext>(`/cases/${encodeURIComponent(id!)}/customer-context`, { signal }),
    enabled: !!id,
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: noRetryOnAuth,
  });
}

export function useCaseEmails(id: string | null | undefined) {
  return useQuery({
    queryKey: ["case-emails", id ?? ""],
    queryFn: ({ signal }) => api<EmailMessage[]>(`/email/${encodeURIComponent(id!)}`, { signal }),
    enabled: !!id,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: noRetryOnAuth,
  });
}

export function errorText(e: unknown, fallback = 'Something went wrong.'): string {
  const m = (e as ApiError)?.message;
  return m && m.length < 300 ? m : fallback;
}
