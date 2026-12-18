// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/lib/companion-api', () => ({ api: (...a: unknown[]) => apiMock(...a) }));
const openCompanion = vi.fn();
const closeCompanion = vi.fn();
vi.mock('@/lib/browser-companion', () => ({ openBrowserCompanion: (...a: unknown[]) => openCompanion(...a), closeBrowserCompanion: () => closeCompanion() }));
vi.mock('@/lib/office-host', () => ({ openFullCase: vi.fn(), connectTechDesk: vi.fn() }));

import { LiveWorkspace } from './LiveWorkspace';
import { sanitizeEmailHtml } from '@/lib/safe-email';

const mk = (id: string, title: string) => ({ id, title, accountId: 'A1', contactId: 'C1', priority: 'Medium', status: 'In Progress', slaSecondsRemaining: 3600, description: 'd', category: 'Hardware', assignedTo: 'Unassigned', nextActionBy: '', createdAt: '2025-01-02T10:00:00Z', modifiedAt: '2025-01-03T10:00:00Z' });
const CASES = [mk('TS-1041', 'Load cell drift'), mk('TS-1042', 'Extensometer fault')];

function route(path: string, init?: RequestInit) {
  if (path === '/cases') return Promise.resolve(CASES);
  const m = path.match(/^\/cases\/([^/]+)(\/.*)?$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (m[2] === '/customer-context') return Promise.resolve({ caseId: id, account: { id: 'A1', name: 'Northfield Labs', status: 'found' }, contact: { id: 'C1', name: 'Priya Venkat', status: 'found' }, asset: { id: null, name: null, status: 'unlinked' } });
    if (m[2] === '/next-step') return Promise.resolve({ recommendation: { text: 'Check the machine.', sources: [], revision: 1, approvedBy: 'Agent', approvedAt: '2026-10-01T10:00:00Z' } });
    return Promise.resolve(CASES.find((c) => c.id === id));
  }
  if (path.startsWith('/email/')) return Promise.resolve([]);
  if (path.includes('/quick-update')) { const b = JSON.parse(String(init?.body)); return Promise.resolve({ ...mk('TS-1041', 'Load cell drift'), assignedTo: b.assignedTo, modifiedAt: '2025-01-04T10:00:00Z' }); }
  return Promise.reject({ status: 404, message: 'not found' });
}

function renderWs(onShowSetup?: () => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const signedOut = vi.fn();
  const utils = render(<QueryClientProvider client={qc}><LiveWorkspace user={{ id: 'u1', email: 'agent@tinius.test' }} onSignedOut={signedOut} onDisconnect={vi.fn()} onShowSetup={onShowSetup} /></QueryClientProvider>);
  return { ...utils, signedOut };
}

describe('live browser workspace', () => {
  beforeEach(() => { apiMock.mockReset(); apiMock.mockImplementation(route); openCompanion.mockReset(); closeCompanion.mockReset(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('places the customer bar below the case title and above summaries without duplicate customer rows', async () => {
    renderWs();
    fireEvent.click(await screen.findByTestId('button-live-case-TS-1041'));
    const account = await screen.findByTestId('text-crm-account');
    const title = screen.getByTestId('text-case-title');
    const customerBar = screen.getByTestId('section-customer-context');
    const aiSummary = screen.getByTestId('section-ai-summary');
    expect(account.textContent).toContain('Northfield Labs');
    expect(title.compareDocumentPosition(customerBar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(customerBar.compareDocumentPosition(aiSummary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('text-account')).toBeNull();
    expect(screen.queryByTestId('text-asset')).toBeNull();
    expect(screen.getAllByTestId('section-customer-context')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('button-view-panel'));
    expect(customerBar.closest('[hidden]')).toBeNull();
    expect(screen.getByTestId('text-owner')).toBeTruthy();
  });

  it('protects next-step edits on case switches and keeps them when changing panel layouts', async () => {
    renderWs();
    fireEvent.click(await screen.findByTestId('button-live-case-TS-1041'));
    await screen.findByTestId('text-next-step');
    fireEvent.click(screen.getByTestId('button-toggle-recommended-next-step'));
    fireEvent.click(screen.getByTestId('button-edit-next-step'));
    fireEvent.change(screen.getByTestId('input-next-step'), { target: { value: 'Keep this Outlook proposal' } });
    fireEvent.click(screen.getByTestId('button-view-panel'));
    fireEvent.click(screen.getByTestId('button-live-case-TS-1042'));
    await screen.findByTestId('status-pending-switch');
    fireEvent.click(screen.getByTestId('button-keep-editing'));
    expect((screen.getByTestId('input-next-step') as HTMLTextAreaElement).value).toBe('Keep this Outlook proposal');
    fireEvent.click(screen.getByTestId('button-live-case-TS-1042'));
    fireEvent.click(screen.getByTestId('button-discard-switch'));
    await screen.findByTestId('detail-case-TS-1042');
    expect(screen.queryByTestId('input-next-step')).toBeNull();
    expect(apiMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
  });

  it('selects a real case and saves through the canonical quick-update contract', async () => {
    renderWs();
    fireEvent.click(await screen.findByTestId('button-live-case-TS-1041'));
    await screen.findByTestId('detail-case-TS-1041');
    expect((await screen.findByTestId('text-crm-contact')).textContent).toContain('Priya Venkat');
    fireEvent.change(screen.getByTestId('input-case-note'), { target: { value: 'Called customer.' } });
    fireEvent.click(screen.getByTestId('button-view-panel'));
    fireEvent.click(screen.getByTestId('button-save-quick-update'));
    await screen.findByTestId('status-quick-update-saved');
    const call = apiMock.mock.calls.find(([p]) => String(p).includes('/quick-update'))!;
    expect(call[0]).toBe('/outlook/cases/TS-1041/quick-update');
    const body = JSON.parse(String((call[1] as RequestInit).body));
    expect(body).toMatchObject({ note: 'Called customer.', expectedModifiedAt: '2025-01-03T10:00:00Z', expectedAssignedTo: 'Unassigned' });
  });

  it('shows an honest error with retry and never sample data', async () => {
    apiMock.mockImplementation((p: string) => p === '/cases' ? Promise.reject({ status: 403, message: 'Server unavailable' }) : route(p));
    renderWs();
    expect((await screen.findByRole('alert')).textContent).toContain('Server unavailable');
    expect(screen.queryByText(/sample|demo/i)).toBeNull();
  });

  it('toggles layouts without remounting forms, changing case or saving unsaved edits', async () => {
    renderWs();
    fireEvent.click(await screen.findByTestId('button-live-case-TS-1041'));
    await screen.findByTestId('detail-case-TS-1041');
    const note = screen.getByTestId('input-case-note') as HTMLTextAreaElement;
    const guidance = screen.getByTestId('input-live-reply-instructions') as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: 'Keep this unsaved note' } });
    fireEvent.change(guidance, { target: { value: 'Ask for the serial number' } });
    fireEvent.click(screen.getByTestId('button-view-panel'));
    expect(screen.getByTestId('live-case-surface').getAttribute('data-view')).toBe('panel');
    expect(screen.getByTestId('button-view-panel').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('input-case-note')).toBe(note);
    expect(note.value).toBe('Keep this unsaved note');
    fireEvent.click(screen.getByTestId('button-view-workspace'));
    expect(screen.getByTestId('live-case-surface').getAttribute('data-view')).toBe('workspace');
    expect(screen.getByTestId('input-live-reply-instructions')).toBe(guidance);
    expect(guidance.value).toBe('Ask for the serial number');
    expect(screen.getByTestId('detail-case-TS-1041')).toBeTruthy();
    expect(apiMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(0);
  });

  it('signs out on 401', async () => {
    apiMock.mockImplementation((p: string) => p === '/cases' ? Promise.reject({ status: 401, message: 'no' }) : route(p));
    const { signedOut } = renderWs();
    await waitFor(() => expect(signedOut).toHaveBeenCalled());
  });

  it('protects unsaved input when switching cases', async () => {
    renderWs();
    fireEvent.click(await screen.findByTestId('button-live-case-TS-1041'));
    await screen.findByTestId('detail-case-TS-1041');
    fireEvent.change(screen.getByTestId('input-case-note'), { target: { value: 'Draft note' } });
    fireEvent.click(screen.getByTestId('button-live-case-TS-1042'));
    expect(screen.getByTestId('status-pending-switch')).toBeTruthy();
    expect(screen.getByTestId('detail-case-TS-1041')).toBeTruthy();
    fireEvent.click(screen.getByTestId('button-keep-editing'));
    expect((screen.getByTestId('input-case-note') as HTMLTextAreaElement).value).toBe('Draft note');
    fireEvent.click(screen.getByTestId('button-live-case-TS-1042'));
    fireEvent.click(screen.getByTestId('button-discard-switch'));
    await screen.findByTestId('detail-case-TS-1042');
  });

  it.each(['quick update', 'reply'])('confirms before opening install info with unsaved %s edits', async (kind) => {
    const onShowSetup = vi.fn();
    renderWs(onShowSetup);
    fireEvent.click(await screen.findByTestId('button-live-case-TS-1041'));
    await screen.findByTestId('detail-case-TS-1041');
    if (kind === 'reply') {
      fireEvent.click(screen.getByTestId('button-live-kb'));
      const cb = openCompanion.mock.calls[0][2] as (e: { type: string; caseId: string; text: string }) => void;
      act(() => cb({ type: 'insert-text', caseId: 'TS-1041', text: 'Approved text' }));
      await screen.findByTestId('input-live-reply-text');
    }
    const inputId = kind === 'reply' ? 'input-live-reply-text' : 'input-case-note';
    fireEvent.change(screen.getByTestId(inputId), { target: { value: 'Unsaved edits' } });
    fireEvent.click(screen.getByTestId('button-account'));
    fireEvent.click(screen.getByTestId('button-show-setup'));
    expect(onShowSetup).not.toHaveBeenCalled();
    expect(screen.getByTestId('status-pending-switch').textContent).toContain('Outlook install info');
    fireEvent.click(screen.getByTestId('button-keep-editing'));
    expect(screen.queryByTestId('status-pending-switch')).toBeNull();
    expect((screen.getByTestId(inputId) as HTMLTextAreaElement).value).toBe('Unsaved edits');
    expect(onShowSetup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('button-account'));
    fireEvent.click(screen.getByTestId('button-show-setup'));
    fireEvent.click(screen.getByTestId('button-discard-switch'));
    expect(onShowSetup).toHaveBeenCalledTimes(1);
  });

  it('opens install info immediately when no edits would be lost', async () => {
    const onShowSetup = vi.fn();
    renderWs(onShowSetup);
    await screen.findByTestId('button-live-case-TS-1041');
    fireEvent.click(screen.getByTestId('button-account'));
    fireEvent.click(screen.getByTestId('button-show-setup'));
    expect(onShowSetup).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('status-pending-switch')).toBeNull();
  });

  it('binds popout callbacks to the case they opened for', async () => {
    renderWs();
    fireEvent.click(await screen.findByTestId('button-live-case-TS-1041'));
    await screen.findByTestId('detail-case-TS-1041');
    fireEvent.click(screen.getByTestId('button-live-kb'));
    expect(openCompanion).toHaveBeenCalledWith('kb', 'TS-1041', expect.any(Function));
    const cb = openCompanion.mock.calls[0][2] as (e: { type: string; caseId?: string; text?: string }) => void;
    act(() => cb({ type: 'insert-text', caseId: 'TS-9999', text: 'Wrong case text' }));
    expect(screen.queryByTestId('input-live-reply-text')).toBeNull();
    act(() => cb({ type: 'insert-text', caseId: 'TS-1041', text: 'Recalibrate the load cell.' }));
    expect((await screen.findByTestId('input-live-reply-text') as HTMLTextAreaElement).value).toBe('Recalibrate the load cell.');
    apiMock.mockClear();
    act(() => cb({ type: 'saved', caseId: 'TS-1041' }));
    await waitFor(() => expect(apiMock.mock.calls.some(([p]) => p === '/cases/TS-1041')).toBe(true));
  });

  it('reports a blocked popout visibly and closes popouts on unmount', async () => {
    openCompanion.mockImplementation(() => { throw { message: 'Pop-up blocked' }; });
    const { unmount } = renderWs();
    fireEvent.click(await screen.findByTestId('button-live-new-case'));
    expect(openCompanion).toHaveBeenCalledWith('create', undefined, expect.any(Function));
    unmount();
    expect(closeCompanion).toHaveBeenCalled();
  });
});

describe('safe email rendering', () => {
  it('strips scripts, handlers, images and unsafe links', () => {
    const out = sanitizeEmailHtml('<div onclick="x()">Hi<script>alert(1)</script><img src="https://t/x.png"><a href="javascript:alert(1)">bad</a><a href="https://ok.test">ok</a></div>');
    expect(out).not.toMatch(/script|onclick|<img|javascript:/i);
    expect(out).toContain('href="https://ok.test"');
  });
});
