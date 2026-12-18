/**
 * KB queue utility — unit tests
 *
 * Covers:
 *  - getKbQueue / setKbQueue round-trip
 *  - enqueueKbArticle: adds timestamp, deduplicates by caseId
 *  - dequeueKbArticle: removes only the matching entry
 *  - migrateSessionStorageQueue: one-time move from sessionStorage → localStorage
 *    - preserves existing timestamp when present
 *    - assigns Date.now() when timestamp is absent (legacy entry)
 *    - skips caseIds already in localStorage (no duplicates)
 *    - removes the sessionStorage key after migration
 *    - handles empty / corrupt sessionStorage gracefully
 *  - KB_QUEUE_STALE_MS is 7 days
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  KB_QUEUE_KEY,
  KB_QUEUE_STALE_MS,
  getKbQueue,
  setKbQueue,
  enqueueKbArticle,
  dequeueKbArticle,
  migrateSessionStorageQueue,
} from "./kbQueue";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeArticle(caseId: string, queuedAt = Date.now()) {
  return {
    caseId,
    caseTitle: `Case ${caseId}`,
    rootCause: "Software",
    category: "Hardware",
    summary: "Fix applied.",
    steps: [{ id: "s1", text: "Step 1" }],
    queuedAt,
  };
}

// ---------------------------------------------------------------------------
// Reset storage before each test
// ---------------------------------------------------------------------------

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// getKbQueue / setKbQueue
// ---------------------------------------------------------------------------

describe("getKbQueue", () => {
  it("returns an empty array when localStorage has no entry", () => {
    expect(getKbQueue()).toEqual([]);
  });

  it("returns parsed articles from localStorage", () => {
    const articles = [makeArticle("C-1"), makeArticle("C-2")];
    localStorage.setItem(KB_QUEUE_KEY, JSON.stringify(articles));
    expect(getKbQueue()).toEqual(articles);
  });

  it("returns an empty array when localStorage contains invalid JSON", () => {
    localStorage.setItem(KB_QUEUE_KEY, "not-json");
    expect(getKbQueue()).toEqual([]);
  });
});

describe("setKbQueue", () => {
  it("persists articles to localStorage", () => {
    const articles = [makeArticle("C-1")];
    setKbQueue(articles);
    expect(JSON.parse(localStorage.getItem(KB_QUEUE_KEY)!)).toEqual(articles);
  });

  it("removes the localStorage key when given an empty array", () => {
    localStorage.setItem(KB_QUEUE_KEY, JSON.stringify([makeArticle("C-1")]));
    setKbQueue([]);
    expect(localStorage.getItem(KB_QUEUE_KEY)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// enqueueKbArticle
// ---------------------------------------------------------------------------

describe("enqueueKbArticle", () => {
  it("adds a new article to an empty queue with a queuedAt timestamp", () => {
    const before = Date.now();
    enqueueKbArticle({ caseId: "C-1", caseTitle: "Case 1", rootCause: "R", category: "C", summary: "S", steps: [] });
    const after = Date.now();

    const queue = getKbQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].caseId).toBe("C-1");
    expect(queue[0].queuedAt).toBeGreaterThanOrEqual(before);
    expect(queue[0].queuedAt).toBeLessThanOrEqual(after);
  });

  it("replaces an existing entry for the same caseId (no duplicates)", () => {
    enqueueKbArticle({ caseId: "C-1", caseTitle: "Old", rootCause: "R", category: "C", summary: "S1", steps: [] });
    enqueueKbArticle({ caseId: "C-1", caseTitle: "New", rootCause: "R", category: "C", summary: "S2", steps: [] });

    const queue = getKbQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].summary).toBe("S2");
  });

  it("appends a second article for a different caseId", () => {
    enqueueKbArticle({ caseId: "C-1", caseTitle: "Case 1", rootCause: "R", category: "C", summary: "S", steps: [] });
    enqueueKbArticle({ caseId: "C-2", caseTitle: "Case 2", rootCause: "R", category: "C", summary: "S", steps: [] });

    expect(getKbQueue()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// dequeueKbArticle
// ---------------------------------------------------------------------------

describe("dequeueKbArticle", () => {
  it("removes the matching article", () => {
    setKbQueue([makeArticle("C-1"), makeArticle("C-2")]);
    dequeueKbArticle("C-1");

    const queue = getKbQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].caseId).toBe("C-2");
  });

  it("is a no-op when the caseId is not in the queue", () => {
    setKbQueue([makeArticle("C-1")]);
    dequeueKbArticle("C-999");
    expect(getKbQueue()).toHaveLength(1);
  });

  it("removes the localStorage key when the queue becomes empty", () => {
    setKbQueue([makeArticle("C-1")]);
    dequeueKbArticle("C-1");
    expect(localStorage.getItem(KB_QUEUE_KEY)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// migrateSessionStorageQueue
// ---------------------------------------------------------------------------

describe("migrateSessionStorageQueue", () => {
  it("does nothing when sessionStorage has no entry", () => {
    migrateSessionStorageQueue();
    expect(getKbQueue()).toEqual([]);
  });

  it("moves a legacy entry (no queuedAt) into localStorage and assigns a timestamp", () => {
    const legacy = [{ caseId: "C-1", caseTitle: "Case 1", rootCause: "R", category: "C", summary: "S", steps: [] }];
    sessionStorage.setItem(KB_QUEUE_KEY, JSON.stringify(legacy));

    const before = Date.now();
    migrateSessionStorageQueue();
    const after = Date.now();

    const queue = getKbQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].caseId).toBe("C-1");
    expect(queue[0].queuedAt).toBeGreaterThanOrEqual(before);
    expect(queue[0].queuedAt).toBeLessThanOrEqual(after);
  });

  it("preserves an existing queuedAt from the legacy entry", () => {
    const ts = Date.now() - 3 * 24 * 60 * 60 * 1000; // 3 days ago
    const legacy = [{ caseId: "C-1", caseTitle: "Case 1", rootCause: "R", category: "C", summary: "S", steps: [], queuedAt: ts }];
    sessionStorage.setItem(KB_QUEUE_KEY, JSON.stringify(legacy));

    migrateSessionStorageQueue();

    expect(getKbQueue()[0].queuedAt).toBe(ts);
  });

  it("removes the sessionStorage key after migration", () => {
    const legacy = [{ caseId: "C-1", caseTitle: "Case 1", rootCause: "R", category: "C", summary: "S", steps: [] }];
    sessionStorage.setItem(KB_QUEUE_KEY, JSON.stringify(legacy));

    migrateSessionStorageQueue();

    expect(sessionStorage.getItem(KB_QUEUE_KEY)).toBeNull();
  });

  it("does not duplicate entries already in localStorage", () => {
    setKbQueue([makeArticle("C-1")]);
    const legacy = [{ caseId: "C-1", caseTitle: "Case 1", rootCause: "R", category: "C", summary: "S", steps: [] }];
    sessionStorage.setItem(KB_QUEUE_KEY, JSON.stringify(legacy));

    migrateSessionStorageQueue();

    expect(getKbQueue()).toHaveLength(1);
  });

  it("merges new legacy entries alongside existing localStorage entries", () => {
    setKbQueue([makeArticle("C-1")]);
    const legacy = [{ caseId: "C-2", caseTitle: "Case 2", rootCause: "R", category: "C", summary: "S", steps: [] }];
    sessionStorage.setItem(KB_QUEUE_KEY, JSON.stringify(legacy));

    migrateSessionStorageQueue();

    const queue = getKbQueue();
    expect(queue).toHaveLength(2);
    expect(queue.map(a => a.caseId).sort()).toEqual(["C-1", "C-2"]);
  });

  it("handles corrupt sessionStorage JSON without throwing", () => {
    sessionStorage.setItem(KB_QUEUE_KEY, "not-json");
    expect(() => migrateSessionStorageQueue()).not.toThrow();
  });

  it("clears an empty sessionStorage array and leaves localStorage untouched", () => {
    setKbQueue([makeArticle("C-1")]);
    sessionStorage.setItem(KB_QUEUE_KEY, JSON.stringify([]));

    migrateSessionStorageQueue();

    expect(getKbQueue()).toHaveLength(1);
    expect(sessionStorage.getItem(KB_QUEUE_KEY)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// KB_QUEUE_STALE_MS constant
// ---------------------------------------------------------------------------

describe("KB_QUEUE_STALE_MS", () => {
  it("equals exactly 7 days in milliseconds", () => {
    expect(KB_QUEUE_STALE_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });
});
