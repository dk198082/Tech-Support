/**
 * Retry malformed successful Graph reads once, without logging mailbox content.
 * A second failure is explicit so callers cannot advance a reconciliation cursor.
 * Never use this for send/move/write requests.
 */
export class GraphMailReadError extends Error {
  constructor(public status: number) { super(`Microsoft mail read failed (${status})`); }
}

export async function readGraphMailJson<T>(url: string, init: RequestInit): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new GraphMailReadError(response.status);
    try {
      return await response.json() as T;
    } catch {
      if (attempt === 1) {
        throw new Error(`Microsoft mail read returned invalid JSON twice (HTTP ${response.status}; request-id ${response.headers.get("request-id") ?? "unavailable"})`);
      }
    }
  }
  throw new Error("Microsoft mail read failed");
}
