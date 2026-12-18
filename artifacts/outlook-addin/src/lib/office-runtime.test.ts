// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  document.head.querySelectorAll('script').forEach(script => script.remove());
  window.history.replaceState(null, '', '/');
  delete window.Office;
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('Office runtime entry boundary', () => {
  it('never loads Office.js in an ordinary browser preview frame', async () => {
    const append = vi.spyOn(document.head, 'appendChild');
    const { loadOfficeRuntime } = await import('./office-runtime');
    await loadOfficeRuntime();
    expect(append).not.toHaveBeenCalled();
  });

  it('requires an explicit Outlook manifest entry, not merely an iframe', async () => {
    const { isOutlookEntry } = await import('./office-runtime');
    expect(isOutlookEntry('')).toBe(false);
    expect(isOutlookEntry('?demo=true')).toBe(false);
    expect(isOutlookEntry('?host=outlook')).toBe(true);
  });

  it('loads the Office SDK only for an installed manifest entry', async () => {
    window.history.replaceState(null, '', '/?host=outlook');
    const append = vi.spyOn(document.head, 'appendChild').mockImplementation(node => {
      queueMicrotask(() => {
        window.Office = {} as NonNullable<Window['Office']>;
        (node as HTMLScriptElement).dispatchEvent(new Event('load'));
      });
      return node;
    });
    const { loadOfficeRuntime } = await import('./office-runtime');
    await loadOfficeRuntime();
    expect(append).toHaveBeenCalledOnce();
    expect((append.mock.calls[0][0] as HTMLScriptElement).src).toContain('appsforoffice.microsoft.com');
  });
});
