// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Case } from '@workspace/api-client-react';

const hooks = vi.hoisted(() => ({ api: vi.fn(), useCustomerContext: vi.fn(), useNextStep: vi.fn(), source: vi.fn() }));
vi.mock('@workspace/api-client-react', async importOriginal => ({
  ...await importOriginal<typeof import('@workspace/api-client-react')>(),
  useGetCaseLatestUpdateSource: hooks.source,
}));
vi.mock('@/lib/companion-api', () => ({ api: hooks.api }));
vi.mock('@/hooks/use-companion', () => ({
  apiError: undefined,
  errorText: () => 'Could not save',
  keys: { case: (id: string) => ['case', id], cases: ['cases'] },
  useCustomerContext: hooks.useCustomerContext,
  useNextStep: hooks.useNextStep,
}));
import { CaseSummary } from './CaseSummary';

const caseData = {
  id: 'CASE-1069', title: 'PROD - Shopify Issue', accountId: 'ACCOUNT-1', contactId: null, assetId: null,
  priority: 'Medium', status: 'In Progress', slaSecondsRemaining: 0, description: 'Legacy case description',
  category: 'Software', assignedTo: 'Brian Bushey', owner: 'Brian Bushey', createdAt: '2026-10-01T10:00:00Z',
  modifiedAt: '2026-10-02T10:00:00Z', aiSummary: 'AI case summary', latestUpdate: 'Latest email update',
  resolutionDraft: { summary: 'Draft resolution summary', steps: ['First draft step'], revision: 2 },
  resolutionData: { type: 'confirmed', summary: 'Confirmed resolution summary', steps: [{ id: '1', text: 'Repaired the link' }], confirmedAt: '2026-10-03T10:00:00Z', saveToKB: true, sendEmail: false, rootCause: 'Software' },
} as unknown as Case;

function renderSummary(c: Case = caseData, dirty = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['case', c.id], c);
  return {
    client,
    dirty,
    ...render(<QueryClientProvider client={client}><CaseSummary c={c} onSummaryDirtyChange={dirty} /></QueryClientProvider>),
  };
}

beforeEach(() => {
  hooks.source.mockReturnValue({ data: undefined, isFetching: false, isError: true });
  hooks.api.mockReset();
  hooks.useCustomerContext.mockReturnValue({
    data: { caseId: caseData.id, account: { id: 'ACCOUNT-1', name: 'Tinius Olsen', status: 'found' }, contact: { id: null, name: null, status: 'unlinked' }, asset: { id: null, name: null, status: 'unlinked' } },
    isLoading: false, isError: false,
  });
  hooks.useNextStep.mockReturnValue({ data: { recommendation: { text: 'Review the current integration.', sources: [], revision: 1, approvedBy: 'Agent', approvedAt: '2026-10-01T10:00:00Z' } }, isLoading: false, isError: false });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('labels each summary field separately and prioritizes confirmed resolution over its saved draft', () => {
  renderSummary();
  expect(screen.getByTestId('text-case-id').className).toContain('text-[13.5px]');
  expect(screen.getByTestId('status-case').className).toContain('text-[13.5px]');
  expect(screen.getByTestId('text-priority').className).toContain('text-[13.5px]');
  expect(screen.getByRole('region', { name: 'AI Summary' }).textContent).toContain('AI case summary');
  expect(screen.getByTestId('button-toggle-ai-summary').getAttribute('aria-expanded')).toBe('true');
  for (const id of ['recommended-next-step', 'latest-updates', 'resolution-summary']) {
    expect(screen.getByTestId(`button-toggle-${id}`).getAttribute('aria-expanded')).toBe('false');
  }

  fireEvent.click(screen.getByTestId('button-toggle-recommended-next-step'));
  fireEvent.click(screen.getByTestId('button-toggle-latest-updates'));
  fireEvent.click(screen.getByTestId('button-toggle-resolution-summary'));
  expect(screen.getByRole('region', { name: 'Recommended Next Step' }).textContent).toContain('Review the current integration.');
  expect(screen.getByRole('region', { name: 'Latest Updates' }).textContent).toContain('Latest email update');
  expect(screen.getByRole('region', { name: 'Resolution Summary' }).textContent).toContain('Confirmed resolution summary');
  expect(screen.getByRole('region', { name: 'Resolution Summary' }).textContent).not.toContain('Draft resolution summary');
});

it('keeps Latest Updates distinct from AI Summary and the legacy description', () => {
  renderSummary({ ...caseData, latestUpdate: '', aiSummary: 'AI-only content', description: 'Must not appear as the latest update' } as Case);
  fireEvent.click(screen.getByTestId('button-toggle-latest-updates'));
  expect(screen.getByTestId('text-latest-updates').textContent).toContain('No latest update yet.');
  expect(screen.getByTestId('text-ai-summary').textContent).toContain('AI-only content');
  expect(screen.queryByText('Must not appear as the latest update')).toBeNull();
});

it('shows the verified source subject and date separately from the update', () => {
  hooks.source.mockReturnValue({ data: { status: 'verified', latestUpdate: caseData.latestUpdate, subject: 'Customer testing results', timestamp: '2026-10-29T10:00:00Z' } });
  renderSummary();
  fireEvent.click(screen.getByTestId('button-toggle-latest-updates'));
  expect(screen.getByTestId('latest-update-source').textContent).toContain('Source email: Customer testing results');
  expect(document.querySelector('time')?.dateTime).toBe('2026-10-29T10:00:00Z');
});

it.each(['stale', 'missing', 'unavailable'])('warns when source status is %s', status => {
  hooks.source.mockReturnValue({ data: { status, latestUpdate: caseData.latestUpdate, subject: 'Earlier email', timestamp: '2026-10-29T10:00:00Z' } });
  renderSummary();
  fireEvent.click(screen.getByTestId('button-toggle-latest-updates'));
  expect(screen.getByTestId('latest-update-source').textContent).toContain('may be out of date');
});

it('does not apply old source details to new local text', () => {
  hooks.source.mockReturnValue({ data: { status: 'verified', latestUpdate: 'Older text', subject: 'Wrong source', timestamp: '2026-10-29T10:00:00Z' } });
  renderSummary();
  fireEvent.click(screen.getByTestId('button-toggle-latest-updates'));
  expect(screen.getByTestId('latest-update-source').textContent).toContain('unavailable');
  expect(screen.queryByText(/Wrong source/)).toBeNull();
});

it('saves AI Summary through the canonical case patch and updates the case query cache', async () => {
  hooks.api.mockResolvedValue({ aiSummary: 'Reviewed manual summary' });
  const { client, dirty, rerender } = renderSummary();
  fireEvent.click(screen.getByRole('button', { name: 'Edit AI Summary' }));
  expect(dirty).toHaveBeenLastCalledWith(false);
  fireEvent.change(screen.getByTestId('input-ai-summary'), { target: { value: 'Reviewed manual summary' } });
  fireEvent.click(screen.getByTestId('button-save-ai-summary'));
  await screen.findByTestId('status-ai-summary-saved');
  expect(hooks.api).toHaveBeenCalledWith('/cases/CASE-1069', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ aiSummary: 'Reviewed manual summary' }),
  }));
  expect(client.getQueryData<Case>(['case', 'CASE-1069'])?.aiSummary).toBe('Reviewed manual summary');
  rerender(<QueryClientProvider client={client}><CaseSummary c={{ ...caseData, aiSummary: 'Reviewed manual summary' } as Case} onSummaryDirtyChange={dirty} /></QueryClientProvider>);
  expect(screen.getByTestId('text-ai-summary').textContent).toContain('Reviewed manual summary');
  expect(dirty).toHaveBeenLastCalledWith(false);
});

it('keeps the editable value and blocks selection switching when save fails', async () => {
  hooks.api.mockRejectedValue(new Error('Temporary save failure'));
  const { dirty } = renderSummary();
  fireEvent.click(screen.getByRole('button', { name: 'Edit AI Summary' }));
  fireEvent.change(screen.getByTestId('input-ai-summary'), { target: { value: 'Keep this edit' } });
  fireEvent.click(screen.getByTestId('button-save-ai-summary'));
  expect((await screen.findByRole('alert')).textContent).toContain('Could not save');
  expect((screen.getByTestId('input-ai-summary') as HTMLTextAreaElement).value).toBe('Keep this edit');
  expect(dirty).toHaveBeenLastCalledWith(true);
});

it('preserves an unsaved AI Summary edit while its section is collapsed and reopened', () => {
  renderSummary();
  fireEvent.click(screen.getByRole('button', { name: 'Edit AI Summary' }));
  fireEvent.change(screen.getByTestId('input-ai-summary'), { target: { value: 'Unsaved draft stays here' } });
  fireEvent.click(screen.getByTestId('button-toggle-ai-summary'));
  expect(screen.getByTestId('button-toggle-ai-summary').getAttribute('aria-expanded')).toBe('false');
  expect((screen.getByTestId('input-ai-summary') as HTMLTextAreaElement).value).toBe('Unsaved draft stays here');
  fireEvent.click(screen.getByTestId('button-toggle-ai-summary'));
  expect(screen.getByTestId('button-toggle-ai-summary').getAttribute('aria-expanded')).toBe('true');
  expect((screen.getByTestId('input-ai-summary') as HTMLTextAreaElement).value).toBe('Unsaved draft stays here');
});

it('keeps closed cases read-only', () => {
  renderSummary({ ...caseData, status: 'Closed' } as Case);
  expect(screen.queryByRole('button', { name: 'Edit AI Summary' })).toBeNull();
});

it('does not clear the navigation guard when only one of two summary drafts is discarded', () => {
  const { dirty } = renderSummary();
  fireEvent.click(screen.getByRole('button', { name: 'Edit AI Summary' }));
  fireEvent.change(screen.getByTestId('input-ai-summary'), { target: { value: 'Edited summary' } });
  fireEvent.click(screen.getByTestId('button-toggle-recommended-next-step'));
  fireEvent.click(screen.getByTestId('button-edit-next-step'));
  fireEvent.change(screen.getByTestId('input-next-step'), { target: { value: 'Edited next step' } });
  fireEvent.click(screen.getByTestId('button-cancel-ai-summary'));
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByTestId('button-cancel-next-step'));
  expect(dirty).toHaveBeenLastCalledWith(false);
});

it('retains an unsaved next-step proposal when its section is collapsed and reopened', () => {
  const { dirty } = renderSummary();
  fireEvent.click(screen.getByTestId('button-toggle-recommended-next-step'));
  fireEvent.click(screen.getByTestId('button-edit-next-step'));
  fireEvent.change(screen.getByTestId('input-next-step'), { target: { value: 'Keep this proposed action' } });
  fireEvent.click(screen.getByTestId('button-toggle-recommended-next-step'));
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByTestId('button-toggle-recommended-next-step'));
  expect((screen.getByTestId('input-next-step') as HTMLTextAreaElement).value).toBe('Keep this proposed action');
});
