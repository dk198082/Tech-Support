// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DemoPanel } from './DemoPanel';

describe('isolated interactive browser preview', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Demo must not make network requests'); }));
    vi.spyOn(window, 'open').mockImplementation(() => { throw new Error('Demo must not open real windows'); });
    vi.spyOn(Storage.prototype, 'setItem');
  });
  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('inserts only reviewed sample text and resets the whole preview', () => {
    render(<DemoPanel />);
    fireEvent.change(screen.getByTestId('input-demo-proposal'), { target: { value: 'Reviewed sample reply.' } });
    fireEvent.click(screen.getByTestId('button-demo-insert'));
    expect(screen.getByTestId('text-demo-compose').textContent).toContain('Reviewed sample reply.');
    fireEvent.click(screen.getByTestId('button-demo-reset'));
    expect(screen.getByTestId('text-demo-compose').textContent).not.toContain('Reviewed sample reply.');
    expect(screen.queryByTestId('status-demo-saved')).toBeNull();
  });

  it('uses the real shared quick-update control but saves only locally', async () => {
    render(<DemoPanel />);
    fireEvent.change(screen.getByTestId('input-case-note'), { target: { value: 'Sample follow-up note.' } });
    fireEvent.click(screen.getByTestId('button-save-quick-update'));
    await waitFor(() => expect(screen.getByTestId('status-demo-saved').textContent).toContain('Saved locally'));
    expect(screen.getByTestId('text-demo-note-0').textContent).toContain('Sample follow-up note.');
    expect(screen.getByTestId('status-quick-update-saved').textContent).not.toContain('Saved to TechDesk');
    fireEvent.click(screen.getByTestId('button-demo-reset'));
    expect(screen.queryByTestId('text-demo-note-0')).toBeNull();
    expect((screen.getByTestId('input-case-note') as HTMLTextAreaElement).value).toBe('');
  });

  it('opens a KB dialog, supports Escape, and inserts a sample solution into the draft', () => {
    render(<DemoPanel />);
    const opener = screen.getByTestId('button-demo-open-kb');
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    fireEvent.click(opener);
    fireEvent.click(screen.getAllByRole('button', { name: /Use solution in draft/i })[0]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByTestId('input-demo-proposal') as HTMLTextAreaElement).value).toContain('KB-DEMO-112');
  });

  it('keeps resolution switches on by default and closes only the sample case', () => {
    render(<DemoPanel />);
    fireEvent.click(screen.getByTestId('button-demo-open-resolve'));
    for (const checkbox of screen.getAllByRole('checkbox')) expect((checkbox as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByTestId('button-demo-cancel-resolve'));
    expect(screen.queryByTestId('status-demo-resolved')).toBeNull();
    fireEvent.click(screen.getByTestId('button-demo-open-resolve'));
    fireEvent.click(screen.getByTestId('button-demo-confirm-resolve'));
    expect(screen.getByTestId('status-demo-case').textContent).toContain('Closed');
    expect(screen.getByTestId('status-demo-resolved').textContent).toContain('no mail sent');
    fireEvent.click(screen.getByTestId('button-demo-reset'));
    expect(screen.getByTestId('status-demo-case').textContent).toContain('In Progress');
  });

  it('demonstrates No Response as pending, not immediately closed', () => {
    render(<DemoPanel />);
    fireEvent.click(screen.getByTestId('button-demo-open-resolve'));
    fireEvent.click(screen.getByTestId('radio-demo-outcome-no-response'));
    fireEvent.click(screen.getByTestId('button-demo-confirm-resolve'));
    expect(screen.getByTestId('status-demo-case').textContent).toContain('Pending Resolution');
    expect(screen.getByTestId('status-demo-resolved').textContent).toContain('seven days');
  });
});
