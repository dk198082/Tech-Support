import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Case } from '@workspace/api-client-react';

const f = vi.hoisted(() => ({ crm: vi.fn() }));
vi.mock('@/hooks/use-companion', () => ({
  useCustomerContext: f.crm,
  useNextStep: () => ({ data: undefined }),
}));
import { CaseSummary } from './CaseSummary';

const c = {
  id: 'CASE-1', title: 'Case title', accountId: 'account-opaque', contactId: 'contact-opaque',
  assetId: 'asset-opaque', status: 'In Progress', priority: 'MEDIUM', assignedTo: 'Unassigned',
} as Case;
const render = (record = c) => renderToStaticMarkup(createElement(
  QueryClientProvider,
  { client: new QueryClient() },
  createElement(CaseSummary, { c: record, showNextStep: false }),
));

beforeEach(() => { vi.clearAllMocks(); });
describe('case customer labels', () => {
  it('shows selected customer, contact, machine and serial labels', () => {
    f.crm.mockReturnValue({ data: {
      account: { id: c.accountId, name: 'Selected customer', status: 'found' },
      contact: { id: c.contactId, name: 'Selected contact', status: 'found' },
      asset: { id: c.assetId, name: 'Selected machine', status: 'found', serialNumber: 'SERIAL-1' },
    } });
    const html = render();
    for (const label of ['Selected customer', 'Selected contact', 'Selected machine', 'SERIAL-1']) expect(html).toContain(label);
    expect(f.crm).toHaveBeenCalledWith('CASE-1');
  });
  it('distinguishes missing CRM records from no linked machine', () => {
    f.crm.mockReturnValue({ data: {
      account: { id: c.accountId, name: null, status: 'missing' },
      contact: { id: c.contactId, name: null, status: 'missing' },
      asset: { id: c.assetId, name: null, status: 'missing' },
    } });
    const html = render();
    expect(html).toContain('Customer record missing · account-opaque');
    expect(html).toContain('Contact record missing · contact-opaque');
    expect(html).toContain('machine record missing · asset-opaque');
    expect(html).not.toContain('No machine linked');
    expect(render({ ...c, assetId: null })).toContain('No machine linked');
  });
  it('shows loading and unavailable states without claiming the link is missing', () => {
    f.crm.mockReturnValue({ data: undefined, isError: false });
    expect(render()).toContain('Loading machine…');
    f.crm.mockReturnValue({ data: undefined, isError: true });
    const html = render();
    expect(html).toContain('machine details unavailable · asset-opaque');
    expect(html).not.toContain('No machine linked');
  });
  it('does not show stale labels after a case link changes', () => {
    f.crm.mockReturnValue({ data: {
      account: { id: 'previous-account', name: 'Wrong customer', status: 'found' },
      asset: { id: 'previous-asset', name: 'Wrong machine', serialNumber: 'Wrong serial', status: 'found' },
    } });
    const html = render();
    expect(html).toContain('Loading Customer…');
    expect(html).not.toContain('Wrong');
  });
});
