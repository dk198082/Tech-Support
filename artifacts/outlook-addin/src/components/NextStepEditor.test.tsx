// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApprovedNextStep, CaseNextStepState } from '@workspace/api-client-react';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/companion-api', () => ({ api: apiMock }));
import { NextStepEditor } from './NextStepEditor';

const saved: ApprovedNextStep = {
  text: 'Inspect the connection.', revision: 3,
  sources: [{ id: 'case:source-1', title: 'Previous repair' }],
  approvedBy: 'Reviewed Agent', approvedAt: '2026-10-02T10:00:00Z',
};
const proposal = { text: 'Check the cable.', sources: [{ id: 'kb:article-1', title: 'Cable guide' }] };
let state: CaseNextStepState;
beforeEach(() => {
  state = { recommendation: saved };
  apiMock.mockReset();
  apiMock.mockImplementation(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return proposal;
    if (init?.method === 'PUT') return { ...saved, text: JSON.parse(String(init.body)).text, revision: 4 };
    return state;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function mount(closed = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const dirty = vi.fn();
  const view = (id = 'case /1', isClosed = closed) => (
    <QueryClientProvider client={client}><NextStepEditor key={id} caseId={id} isClosed={isClosed} onDirtyChange={dirty} /></QueryClientProvider>
  );
  return { client, dirty, view, ...render(view()) };
}

async function editSaved() {
  await screen.findByTestId('text-next-step');
  fireEvent.click(screen.getByTestId('button-edit-next-step'));
}

it('edits and explicitly approves using the captured revision and server evidence IDs only', async () => {
  const { client, dirty } = mount();
  await editSaved();
  fireEvent.change(screen.getByTestId('input-next-step'), { target: { value: '  Agent-reviewed action  ' } });
  expect(dirty).toHaveBeenLastCalledWith(true);
  // A later poll must not silently rebase the draft.
  act(() => client.setQueryData(['case', 'case /1', 'next-step'], { recommendation: { ...saved, revision: 7 } }));
  fireEvent.click(screen.getByTestId('button-approve-next-step'));
  await screen.findByText('Next step approved and saved.');
  const call = apiMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
  expect(call[0]).toBe('/cases/case%20%2F1/next-step');
  expect(JSON.parse(call[1].body)).toEqual({ text: 'Agent-reviewed action', sourceIds: ['case:source-1'], expectedRevision: 3 });
  expect(client.getQueryData<CaseNextStepState>(['case', 'case /1', 'next-step'])?.recommendation?.text).toBe('Agent-reviewed action');
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(screen.queryByTestId('input-next-step')).toBeNull();
});

it('creates an editable initial proposal without saving, then explicitly refreshes it with confirmation', async () => {
  state = { recommendation: null };
  const { dirty } = mount();
  expect((await screen.findByTestId('input-next-step') as HTMLTextAreaElement).value).toBe(proposal.text);
  expect(apiMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1].body).toBe('{"refresh":false}');
  expect(apiMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByTestId('button-generate-next-step'));
  expect(apiMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByTestId('button-generate-next-step'));
  await waitFor(() => expect(apiMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2));
  expect(apiMock.mock.calls.filter(([, init]) => init?.method === 'POST')[1][1].body).toBe('{"refresh":true}');
});

it('keeps newer edits when generation finishes late', async () => {
  let finish!: (value: unknown) => void;
  apiMock.mockImplementation(async (_path: string, init?: RequestInit) => init?.method === 'POST' ? new Promise(resolve => { finish = resolve; }) : state);
  mount();
  await editSaved();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(screen.getByTestId('button-generate-next-step'));
  fireEvent.change(screen.getByTestId('input-next-step'), { target: { value: 'Keep my newer edit' } });
  await act(async () => finish(proposal));
  expect((screen.getByTestId('input-next-step') as HTMLTextAreaElement).value).toBe('Keep my newer edit');
  expect(screen.getByRole('status').textContent).toContain('newer edit was kept');
});

it('keeps stale drafts and requires an explicit reload before approving a replacement', async () => {
  const { client } = mount();
  await editSaved();
  fireEvent.change(screen.getByTestId('input-next-step'), { target: { value: 'My reviewed proposal' } });
  apiMock.mockRejectedValueOnce({ status: 409, message: 'The recommendation changed in another session.' });
  fireEvent.click(screen.getByTestId('button-approve-next-step'));
  await screen.findByTestId('next-step-conflict');
  expect((screen.getByTestId('input-next-step') as HTMLTextAreaElement).value).toBe('My reviewed proposal');
  expect((screen.getByTestId('button-approve-next-step') as HTMLButtonElement).disabled).toBe(true);
  state = { recommendation: { ...saved, text: 'Other agent action', revision: 8 } };
  fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }));
  await screen.findByText(/Latest saved version loaded/);
  expect(screen.getByTestId('text-next-step').textContent).toBe('Other agent action');
  expect((screen.getByTestId('input-next-step') as HTMLTextAreaElement).value).toBe('My reviewed proposal');
  fireEvent.click(screen.getByTestId('button-approve-next-step'));
  await screen.findByText('Next step approved and saved.');
  const calls = apiMock.mock.calls.filter(([, init]) => init?.method === 'PUT');
  expect(JSON.parse(calls[1][1].body).expectedRevision).toBe(8);
  expect(client.getQueryData<CaseNextStepState>(['case', 'case /1', 'next-step'])?.recommendation?.text).toBe('My reviewed proposal');
});

it('retains a draft on transient save failures and validates empty and oversized text', async () => {
  mount();
  await editSaved();
  for (const value of ['   ', 'x'.repeat(4001)]) {
    fireEvent.change(screen.getByTestId('input-next-step'), { target: { value } });
    expect((screen.getByTestId('button-approve-next-step') as HTMLButtonElement).disabled).toBe(true);
  }
  fireEvent.change(screen.getByTestId('input-next-step'), { target: { value: 'Do not lose this' } });
  apiMock.mockRejectedValueOnce({ status: 503, message: 'Try again later.' });
  fireEvent.click(screen.getByTestId('button-approve-next-step'));
  expect((await screen.findByRole('alert')).textContent).toContain('Try again later');
  expect((screen.getByTestId('input-next-step') as HTMLTextAreaElement).value).toBe('Do not lose this');
});

it('is read-only for closed cases and preserves a proposal if the case closes while editing', async () => {
  const { rerender, view } = mount(true);
  await screen.findByTestId('text-next-step');
  expect(screen.queryByTestId('button-edit-next-step')).toBeNull();
  expect(screen.queryByTestId('button-generate-next-step')).toBeNull();
  rerender(view('case /1', false));
  fireEvent.click(await screen.findByTestId('button-edit-next-step'));
  rerender(view('case /1', true));
  expect((screen.getByTestId('input-next-step') as HTMLTextAreaElement).disabled).toBe(true);
  expect(screen.queryByTestId('button-approve-next-step')).toBeNull();
});

it('does not apply late responses after switching cases or unmounting', async () => {
  let finish!: (value: unknown) => void;
  apiMock.mockImplementation(async (_path: string, init?: RequestInit) => init?.method === 'POST' ? new Promise(resolve => { finish = resolve; }) : state);
  const { rerender, view } = mount();
  await screen.findByTestId('text-next-step');
  fireEvent.click(screen.getByTestId('button-generate-next-step'));
  rerender(view('other-case'));
  await screen.findByTestId('text-next-step');
  await act(async () => finish(proposal));
  expect(screen.queryByTestId('input-next-step')).toBeNull();
  expect(screen.getByTestId('text-next-step').textContent).toBe(saved.text);
});
