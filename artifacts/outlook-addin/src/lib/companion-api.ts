import { setAuthTokenGetter } from "@workspace/api-client-react";
let token: string | null = null;
// Office task panes cannot rely on third-party cookies. Unlike the normal web
// app, this host supplies a session bearer explicitly; never put it in JS storage.
// Reload recovery uses a server-scoped HttpOnly cookie, when the host permits it.
setAuthTokenGetter(() => token);

export class CompanionApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public caseIds?: string[]) { super(message); }
}
export function setSessionToken(value: string | null) { token = value; }
export function getSessionToken() { return token; }
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid API path.");
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (options.body) headers.set("Content-Type", "application/json");
  const requestToken = token;
  if (requestToken) headers.set("Authorization", `Bearer ${requestToken}`);
  const response = await fetch(new URL(`/api${path}`, location.origin), {
    ...options, headers, credentials: "include", cache: "no-store",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // A mailbox operation can fail independently of the TechDesk session.
    // Only the session endpoint is authoritative about signing the agent out.
    if (response.status === 401 && path === "/auth/user" && token === requestToken) setSessionToken(null);
    const caseIds = Array.isArray(data?.caseIds)
      ? data.caseIds.filter((id: unknown): id is string => typeof id === "string" && id.length <= 100).slice(0, 100)
      : undefined;
    throw new CompanionApiError(response.status, data?.error ?? `Request failed (${response.status}).`,
      typeof data?.code === "string" ? data.code : undefined, caseIds);
  }
  return data as T;
}
export async function restoreAuth(): Promise<void> {
  if (!token && window.Office?.context.mailbox) {
    const account = window.Office.context.mailbox.userProfile.emailAddress;
    try {
      const restored = await api<{ token: string }>("/outlook/auth/resume", {
        method: "POST", body: JSON.stringify({ account }),
      });
      setSessionToken(restored.token);
    } catch (error) {
      if (!(error instanceof CompanionApiError && error.status === 401)) throw error;
    }
  }
  // Older hosts which block all cookie recovery still use explicit sign-in.
  await getCurrentUser();
}
export async function getCurrentUser(): Promise<{ id: string; email: string; firstName?: string; lastName?: string } | null> {
  const requestToken = token;
  try {
    const response = await api<{ user: { id: string; email: string; firstName?: string; lastName?: string } | null }>("/auth/user");
    if (!response.user && token === requestToken) setSessionToken(null);
    return response.user;
  } catch (error) {
    if (error instanceof CompanionApiError && error.status === 401) return null;
    throw error;
  }
}
