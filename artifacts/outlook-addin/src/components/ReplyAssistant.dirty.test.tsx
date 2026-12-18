// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ propose: vi.fn(), insert: vi.fn() }));
vi.mock('@/hooks/use-companion', () => ({ proposeReply: f.propose, errorText: () => 'Insertion failed' }));
vi.mock('@/lib/office-host', () => ({ insertReply: f.insert }));
import { ReplyAssistant } from './ReplyAssistant';
beforeEach(() => { f.propose.mockReset().mockResolvedValue({ text: 'AI suggestion', sources: [] }); f.insert.mockReset().mockResolvedValue(undefined); });
afterEach(cleanup);
function mount() {
  const dirty = vi.fn();
  render(<ReplyAssistant caseId="CASE-001" reference={{ messageId: 'mail', mode: 'personal' }} onDirtyChange={dirty} />);
  fireEvent.click(screen.getByTestId('button-toggle-reply'));
  return dirty;
}
it('does not protect untouched AI text, but protects actual edits and clears when reverted', async () => {
  const dirty = mount();
  fireEvent.click(screen.getByTestId('button-generate-reply'));
  const text = await screen.findByTestId('input-reply-text');
  expect(dirty).toHaveBeenLastCalledWith(false);
  fireEvent.change(text, { target: { value: 'Manual edit' } });
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.change(text, { target: { value: 'AI suggestion' } });
  expect(dirty).toHaveBeenLastCalledWith(false);
});
it('protects guidance and edits on failure, clears only after successful insertion, and protects later edits', async () => {
  const dirty = mount();
  fireEvent.change(screen.getByTestId('input-reply-instructions'), { target: { value: 'Check cable' } });
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByTestId('button-generate-reply'));
  const text = await screen.findByTestId('input-reply-text');
  fireEvent.change(text, { target: { value: 'Reviewed reply' } });
  f.insert.mockRejectedValueOnce(new Error('Cancelled'));
  fireEvent.click(screen.getByTestId('button-insert-reply'));
  await screen.findByText('Insertion failed');
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByTestId('button-insert-reply'));
  await screen.findByText('Inserted into your Outlook reply. Review and send from Outlook.');
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  fireEvent.change(text, { target: { value: 'Another edit' } });
  expect(dirty).toHaveBeenLastCalledWith(true);
});
