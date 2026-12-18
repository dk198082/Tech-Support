/**
 * KB retry queue — persisted in localStorage so queued articles survive
 * tab closes. Each entry is stamped with `queuedAt` so stale items can be
 * surfaced with a persistent warning instead of a silent retry.
 */

export const KB_QUEUE_KEY = "cockpit:kbQueue";

/** Articles older than this many milliseconds get a persistent warning on mount. */
export const KB_QUEUE_STALE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface QueuedKBArticle {
  caseId: string;
  caseTitle: string;
  rootCause: string;
  category: string;
  summary: string;
  steps: Array<{ id: string; text: string }>;
  /** Unix timestamp (ms) when the article was first queued. */
  queuedAt: number;
}

export function getKbQueue(): QueuedKBArticle[] {
  try {
    const raw = localStorage.getItem(KB_QUEUE_KEY);
    if (raw) return JSON.parse(raw) as QueuedKBArticle[];
  } catch { /* ignore */ }
  return [];
}

export function setKbQueue(queue: QueuedKBArticle[]): void {
  try {
    if (queue.length === 0) localStorage.removeItem(KB_QUEUE_KEY);
    else localStorage.setItem(KB_QUEUE_KEY, JSON.stringify(queue));
  } catch { /* ignore */ }
}

export function enqueueKbArticle(article: Omit<QueuedKBArticle, "queuedAt">): void {
  const queue = getKbQueue().filter(a => a.caseId !== article.caseId);
  setKbQueue([...queue, { ...article, queuedAt: Date.now() }]);
}

export function dequeueKbArticle(caseId: string): void {
  setKbQueue(getKbQueue().filter(a => a.caseId !== caseId));
}

/**
 * One-time migration: if the old sessionStorage queue still has entries
 * (e.g. the tab was refreshed in the same session before the upgrade),
 * merge them into localStorage and remove the legacy key.
 */
export function migrateSessionStorageQueue(): void {
  try {
    const raw = sessionStorage.getItem(KB_QUEUE_KEY);
    if (!raw) return;
    const legacy = JSON.parse(raw) as Array<Omit<QueuedKBArticle, "queuedAt"> & { queuedAt?: number }>;
    if (!Array.isArray(legacy) || legacy.length === 0) {
      sessionStorage.removeItem(KB_QUEUE_KEY);
      return;
    }
    const existing = getKbQueue();
    const existingIds = new Set(existing.map(a => a.caseId));
    const merged = [
      ...existing,
      ...legacy
        .filter(a => !existingIds.has(a.caseId))
        .map(a => ({ ...a, queuedAt: a.queuedAt ?? Date.now() })),
    ];
    setKbQueue(merged);
    sessionStorage.removeItem(KB_QUEUE_KEY);
  } catch { /* ignore */ }
}
