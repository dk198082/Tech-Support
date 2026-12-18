import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchQueryOptions } from '@tanstack/react-query';

const f = vi.hoisted(() => ({ api: vi.fn(), query: vi.fn((options: unknown) => options) }));
vi.mock('@/lib/companion-api', () => ({ api: f.api }));
vi.mock('@tanstack/react-query', async (original) => ({
  ...await original<typeof import('@tanstack/react-query')>(),
  useQuery: f.query,
}));
import { keys, useCustomerContext } from './use-companion';
import { clearIdentityQueries, queryClient } from '../lib/query-client';

function options(id: string | null) {
  useCustomerContext(id);
  return f.query.mock.calls.at(-1)![0] as FetchQueryOptions & { enabled: boolean };
}
beforeEach(() => {
  clearIdentityQueries();
  vi.clearAllMocks();
});

describe('Outlook customer context reads', () => {
  it('loads one case through a single scoped request, never the full CRM lists', async () => {
    f.api.mockResolvedValue({ caseId: 'case /?#opaque' });
    await queryClient.fetchQuery(options('case /?#opaque'));
    expect(f.api).toHaveBeenCalledExactlyOnceWith(
      '/cases/case%20%2F%3F%23opaque/customer-context', { signal: expect.any(AbortSignal) },
    );
  });
  it('does not enable a customer read without a selected case', () => {
    expect(options(null).enabled).toBe(false);
    expect(f.api).not.toHaveBeenCalled();
  });
  it('keeps different cases in distinct cache entries', async () => {
    f.api.mockImplementation(async (url: string) => ({ url }));
    await queryClient.fetchQuery(options('A'));
    await queryClient.fetchQuery(options('B'));
    expect(queryClient.getQueryData(keys.customerContext('A'))).toEqual({ url: '/cases/A/customer-context' });
    expect(queryClient.getQueryData(keys.customerContext('B'))).toEqual({ url: '/cases/B/customer-context' });
  });
  it('clears customer context and cancels pending reads across identity switches', async () => {
    queryClient.setQueryData(keys.customerContext('old-case'), { name: 'Previous identity customer' });
    let finish!: (value: unknown) => void;
    let signal!: AbortSignal;
    f.api.mockImplementation((_path, init) => {
      signal = init.signal;
      return new Promise(resolve => { finish = resolve; });
    });
    const pending = queryClient.fetchQuery(options('pending-case')).catch(() => undefined);
    clearIdentityQueries();
    expect(signal.aborted).toBe(true);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    finish({ name: 'Late previous identity response' });
    await pending;
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    f.api.mockResolvedValue({ name: 'New identity customer' });
    await queryClient.fetchQuery(options('pending-case'));
    expect(queryClient.getQueryData(keys.customerContext('pending-case'))).toEqual({ name: 'New identity customer' });
  });
});
