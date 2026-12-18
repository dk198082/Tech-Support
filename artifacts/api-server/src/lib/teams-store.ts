import crypto from "crypto";
import type { TeamsChatMember, TeamsMessage, TeamsThread } from "@workspace/api-zod";
import { getGraphToken, GRAPH_BASE, readGraphCredentials } from "./graph-client";
import { ensureChatSubscription } from "./teams-subscriptions";
import { logger } from "./logger";
import {
  getStoredTeamsThread,
  listStoredTeamsThreads,
  saveStoredTeamsThread,
  touchStoredTeamsThread,
  type StoredTeamsThread,
} from "./teams-thread-store";

type TeamsMessageWithDelivery = TeamsMessage & {
  deliveredVia?: "teams" | "email_fallback";
};

/** Stable opaque identifier for the pre-existing single case chat. */
export const LEGACY_TEAMS_THREAD_ID = "legacy";

/**
 * Teams providers expose a case thread rather than resolving a chat from a
 * case ID at every call. This keeps Graph chat IDs server-only and makes a
 * case capable of owning more than one independent internal conversation.
 */
export interface TeamsProvider {
  readonly source: "mock" | "graph";
  listThreads(
    caseId: string,
    userEmail?: string,
    userName?: string,
    delegatedToken?: string,
  ): Promise<TeamsThread[]>;
  createThread(
    caseId: string,
    label: string,
    recipientEmails: string[],
    userEmail?: string,
    userName?: string,
    delegatedToken?: string,
  ): Promise<TeamsThread>;
  listMessages(
    caseId: string,
    userEmail?: string,
    userName?: string,
    delegatedToken?: string,
    threadId?: string,
  ): Promise<TeamsMessage[]>;
  sendMessage(
    caseId: string,
    body: string,
    userEmail?: string,
    recipientEmail?: string,
    userName?: string,
    delegatedToken?: string,
    recipientEmails?: string[],
    threadId?: string,
  ): Promise<TeamsMessageWithDelivery>;
  listMembers(
    caseId: string,
    userEmail?: string,
    delegatedToken?: string,
    threadId?: string,
  ): Promise<TeamsChatMember[]>;
}

/**
 * Reading a stored case chat must never silently appear as an empty thread
 * when Graph denies the access. Routes turn this into an explicit service
 * error so the cockpit can distinguish it from a genuinely empty discussion.
 */
export class TeamsHistoryUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TeamsHistoryUnavailableError";
  }
}

/** Return the canonical Microsoft Teams topic for a TechDesk case. */
export function formatTeamsCaseTopic(caseId: string): string {
  const numericOrOpaqueId = caseId.trim().replace(/^(?:case-)+/i, "");
  return `[CASE-${numericOrOpaqueId}]`;
}

export function formatTeamsThreadTopic(caseId: string, label: string): string {
  return `${formatTeamsCaseTopic(caseId)} · ${label.trim() || "Discussion"}`;
}

function formatLegacyTeamsCaseTopic(caseId: string): string {
  return `[CASE-${caseId.trim()}]`;
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  const timeStr = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  if (sameDay(d, now)) return `Today ${timeStr}`;
  if (sameDay(d, yesterday)) return `Yesterday ${timeStr}`;
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${timeStr}`;
}

function displayNameFromEmail(email: string): string {
  const name = email.split("@")[0]?.replace(/[._-]+/g, " ").trim() || email;
  return name.replace(/\b\w/g, letter => letter.toUpperCase());
}

function normalizedRecipients(
  userEmail: string | undefined,
  recipientEmail: string | undefined,
  recipientEmails: string[] = [],
): string[] {
  return [...new Set(
    [recipientEmail, ...recipientEmails]
      .map(email => email?.trim())
      .filter((email): email is string => Boolean(email))
      .filter(email => email.toLowerCase() !== userEmail?.toLowerCase()),
  )];
}

function preview(body: string): string {
  return body.replace(/\s+/g, " ").trim().slice(0, 120);
}

// ---------------------------------------------------------------------------
// Mock provider
// ---------------------------------------------------------------------------

interface MockThread {
  id: string;
  label: string;
  isLegacy: boolean;
  createdAt: string;
  updatedAt: string;
  members: TeamsChatMember[];
  messages: TeamsMessage[];
}

const SEED: Record<string, TeamsMessage[]> = {
  "CASE-1042": [
    { id: "t1", from: "T. Williams", role: "Engineering", direction: "inbound", timestamp: "Yesterday 3:10 PM", body: "Hey — forwarded me the diagnostic logs from CASE-1042. Looking at the B-rail voltage readings now. Spike pattern matches error E-402 exactly." },
    { id: "t2", from: "You", role: "You", direction: "outbound", timestamp: "Yesterday 3:14 PM", body: "Thanks Tom. Is this definitely a PSU failure or could it be firmware-induced?" },
    { id: "t3", from: "T. Williams", role: "Engineering", direction: "inbound", timestamp: "Yesterday 3:22 PM", body: "Confirmed PSU fault on the B rail. The firmware update caused a voltage spike that burned the secondary capacitor. Customer needs a replacement unit — PSU-2000W-B." },
    { id: "t4", from: "S. Connor", role: "Field Service", direction: "inbound", timestamp: "Yesterday 4:05 PM", body: "I can arrange next-day on-site dispatch if you create the RMA. Acme Corp is in our zone. Just tag me when the parts ship." },
    { id: "t5", from: "You", role: "You", direction: "outbound", timestamp: "Today 09:00 AM", body: "RMA submitted. Part number PSU-2000W-B, priority shipping. Should arrive tomorrow AM. Can you confirm on-site slot for tomorrow 10–12?" },
    { id: "t6", from: "S. Connor", role: "Field Service", direction: "inbound", timestamp: "Today 09:18 AM", body: "Confirmed. Tomorrow 10 AM. I'll reach out to the customer contact to confirm access." },
  ],
  "CASE-1038": [
    { id: "t1", from: "R. Park", role: "Engineering", direction: "inbound", timestamp: "Yesterday 11:00 AM", body: "Looked at the SAML trace you shared. The issue is clear — the IdP entityID changed after their migration but the SP metadata on our side wasn't updated. We need the new metadata XML from them." },
    { id: "t2", from: "S. Nguyen", role: "You", direction: "outbound", timestamp: "Yesterday 11:05 AM", body: "That makes sense. I've emailed them twice now. They're being slow to respond." },
    { id: "t3", from: "R. Park", role: "Engineering", direction: "inbound", timestamp: "Yesterday 11:08 AM", body: "Nothing we can do on our side until we have that XML. Set the next action to Waiting on Customer and follow up tomorrow if there is still no response." },
  ],
};

export class MockTeamsProvider implements TeamsProvider {
  readonly source = "mock" as const;
  private readonly store = new Map<string, Map<string, MockThread>>();

  constructor() {
    for (const [caseId, messages] of Object.entries(SEED)) {
      const now = new Date().toISOString();
      const members = new Map<string, TeamsChatMember>();
      messages.forEach(message => {
        const key = message.from.toLowerCase();
        if (!members.has(key)) {
          members.set(key, {
            id: `mock-member-${members.size + 1}`,
            displayName: message.from,
            email: null,
          });
        }
      });
      this.store.set(caseId, new Map([[
        LEGACY_TEAMS_THREAD_ID,
        {
          id: LEGACY_TEAMS_THREAD_ID,
          label: "Case discussion",
          isLegacy: true,
          createdAt: now,
          updatedAt: now,
          members: [...members.values()],
          messages: messages.map(message => ({ ...message })),
        },
      ]]));
    }
  }

  private thread(caseId: string, threadId = LEGACY_TEAMS_THREAD_ID, create = false): MockThread | null {
    const threads = this.store.get(caseId);
    const existing = threads?.get(threadId);
    if (existing || !create) return existing ?? null;
    const now = new Date().toISOString();
    const thread: MockThread = {
      id: threadId,
      label: "Case discussion",
      isLegacy: threadId === LEGACY_TEAMS_THREAD_ID,
      createdAt: now,
      updatedAt: now,
      members: [],
      messages: [],
    };
    const next = threads ?? new Map<string, MockThread>();
    next.set(threadId, thread);
    this.store.set(caseId, next);
    return thread;
  }

  private summary(thread: MockThread): TeamsThread {
    const latest = thread.messages.at(-1);
    return {
      id: thread.id,
      label: thread.label,
      isLegacy: thread.isLegacy,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      participants: thread.members,
      lastMessagePreview: latest ? preview(latest.body) : null,
      canSend: true,
    };
  }

  async listThreads(caseId: string): Promise<TeamsThread[]> {
    return [...(this.store.get(caseId)?.values() ?? [])]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(thread => this.summary(thread));
  }

  async createThread(
    caseId: string,
    label: string,
    recipientEmails: string[],
  ): Promise<TeamsThread> {
    const now = new Date().toISOString();
    const id = `thread-${crypto.randomUUID()}`;
    const thread: MockThread = {
      id,
      label: label.trim() || "New discussion",
      isLegacy: false,
      createdAt: now,
      updatedAt: now,
      members: recipientEmails.map((email, index) => ({
        id: `mock-member-${id}-${index}`,
        displayName: displayNameFromEmail(email),
        email,
      })),
      messages: [],
    };
    const threads = this.store.get(caseId) ?? new Map<string, MockThread>();
    threads.set(id, thread);
    this.store.set(caseId, threads);
    return this.summary(thread);
  }

  async listMessages(
    caseId: string,
    _userEmail?: string,
    userName?: string,
    _delegatedToken?: string,
    threadId = LEGACY_TEAMS_THREAD_ID,
  ): Promise<TeamsMessage[]> {
    return (this.thread(caseId, threadId)?.messages ?? []).map(message =>
      message.role === "You" && userName ? { ...message, from: userName } : message,
    );
  }

  async sendMessage(
    caseId: string,
    body: string,
    _userEmail?: string,
    recipientEmail?: string,
    userName?: string,
    _delegatedToken?: string,
    recipientEmails: string[] = [],
    threadId = LEGACY_TEAMS_THREAD_ID,
  ): Promise<TeamsMessageWithDelivery> {
    const thread = this.thread(caseId, threadId, true);
    if (!thread) throw new Error("Unable to create demo Teams thread");
    for (const email of normalizedRecipients(undefined, recipientEmail, recipientEmails)) {
      if (!thread.members.some(member => member.email?.toLowerCase() === email.toLowerCase())) {
        thread.members.push({
          id: `mock-member-${thread.id}-${thread.members.length + 1}`,
          displayName: displayNameFromEmail(email),
          email,
        });
      }
    }
    const message: TeamsMessage = {
      id: `tm-mock-${Date.now()}`,
      from: userName ?? "You",
      role: "You",
      direction: "outbound",
      timestamp: formatTimestamp(new Date().toISOString()),
      body,
    };
    thread.messages.push(message);
    thread.updatedAt = new Date().toISOString();
    return message;
  }

  async listMembers(
    caseId: string,
    _userEmail?: string,
    _delegatedToken?: string,
    threadId = LEGACY_TEAMS_THREAD_ID,
  ): Promise<TeamsChatMember[]> {
    return this.thread(caseId, threadId)?.members ?? [];
  }
}

// ---------------------------------------------------------------------------
// Graph provider
// ---------------------------------------------------------------------------

interface GraphChatMessage {
  id: string;
  messageType?: string;
  createdDateTime?: string;
  from?: { user?: { displayName?: string; userPrincipalName?: string } };
  body?: { content?: string; contentType?: string };
}

interface GraphChat {
  id: string;
  topic?: string;
  lastUpdatedDateTime?: string;
}

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function normalizeGraphMessage(
  message: GraphChatMessage,
  agentUser: string,
  agentName = "You",
): TeamsMessage {
  const senderUpn = message.from?.user?.userPrincipalName ?? "";
  const senderName = message.from?.user?.displayName ?? "Unknown";
  const isOutbound = senderUpn.toLowerCase() === agentUser.toLowerCase();
  return {
    id: message.id,
    from: isOutbound ? (senderName || agentName) : senderName,
    role: isOutbound ? "You" : "Team Member",
    direction: isOutbound ? "outbound" : "inbound",
    timestamp: formatTimestamp(message.createdDateTime ?? new Date().toISOString()),
    body: stripHtml(message.body?.content ?? ""),
  };
}

export class GraphTeamsProvider implements TeamsProvider {
  readonly source = "graph" as const;

  private async findLegacyThreads(
    caseId: string,
    userEmail: string,
    token: string,
    delegatedToken?: string,
  ): Promise<StoredTeamsThread[]> {
    const stored = (await listStoredTeamsThreads(caseId)).filter(thread => thread.isLegacy);
    if (stored.length > 0) return stored;

    const topic = formatTeamsCaseTopic(caseId);
    const legacyTopic = formatLegacyTeamsCaseTopic(caseId);
    const filter = legacyTopic === topic
      ? `topic eq '${topic}'`
      : `topic eq '${topic}' or topic eq '${legacyTopic}'`;
    const url = delegatedToken
      ? `${GRAPH_BASE}/me/chats?$filter=${encodeURIComponent(filter)}&$select=id,topic,lastUpdatedDateTime`
      : `${GRAPH_BASE}/users/${encodeURIComponent(userEmail)}/chats?$filter=${encodeURIComponent(filter)}&$select=id,topic,lastUpdatedDateTime`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return [];
    const data = (await response.json()) as { value?: GraphChat[] };
    const chats = data.value ?? [];
    return Promise.all(chats.map((chat, index) => saveStoredTeamsThread({
      // The original case chat retains its stable public "legacy" identifier.
      // Every other discovered chat receives a generated opaque ID; Graph IDs
      // must never be surfaced through the cockpit API.
      id: index === 0 ? LEGACY_TEAMS_THREAD_ID : undefined,
      caseId,
      chatId: chat.id,
      label: index === 0 ? "Case discussion" : `Legacy discussion ${index + 1}`,
      isLegacy: true,
      createdAt: chat.lastUpdatedDateTime ?? new Date().toISOString(),
      updatedAt: chat.lastUpdatedDateTime ?? new Date().toISOString(),
    })));
  }

  private async createGraphChat(
    caseId: string,
    label: string,
    userEmail: string,
    recipientEmails: string[],
    token: string,
    legacy = false,
  ): Promise<string | null> {
    const recipients = [...new Set(recipientEmails
      .map(email => email.trim())
      .filter(email => email && email.toLowerCase() !== userEmail.toLowerCase()))];
    if (recipients.length === 0) return null;
    const response = await fetch(`${GRAPH_BASE}/chats`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        chatType: "group",
        topic: legacy ? formatTeamsCaseTopic(caseId) : formatTeamsThreadTopic(caseId, label),
        members: [
          {
            "@odata.type": "#microsoft.graph.aadUserConversationMember",
            roles: ["owner"],
            "user@odata.bind": `${GRAPH_BASE}/users/${encodeURIComponent(userEmail)}`,
          },
          ...recipients.map(email => ({
            "@odata.type": "#microsoft.graph.aadUserConversationMember",
            roles: ["owner"],
            "user@odata.bind": `${GRAPH_BASE}/users/${encodeURIComponent(email)}`,
          })),
        ],
      }),
    });
    if (!response.ok) {
      const body = await response.text();
      logger.warn({ caseId, status: response.status, body }, "Failed to create Teams group chat");
      return null;
    }
    const created = (await response.json()) as { id: string };
    return created.id;
  }

  /**
   * Legacy helper kept for integrations and regression tests that still
   * resolve the original single case conversation directly.
   */
  async resolveChat(
    caseId: string,
    userEmail: string,
    delegatedToken?: string,
    initialMemberEmails: string[] = [],
  ): Promise<string | null> {
    if (!delegatedToken) {
      throw new Error("Connect your Microsoft account before creating a Teams thread.");
    }
    return this.resolveThreadChat(
      caseId,
      LEGACY_TEAMS_THREAD_ID,
      userEmail,
      delegatedToken,
      delegatedToken,
      initialMemberEmails,
    );
  }

  private async resolveThreadChat(
    caseId: string,
    threadId: string,
    userEmail: string,
    token: string,
    delegatedToken?: string,
    initialMemberEmails: string[] = [],
  ): Promise<string | null> {
    let thread = await getStoredTeamsThread(caseId, threadId);
    if (!thread && threadId === LEGACY_TEAMS_THREAD_ID) {
      thread = (await this.findLegacyThreads(caseId, userEmail, token, delegatedToken))
        .find(candidate => candidate.id === LEGACY_TEAMS_THREAD_ID) ?? null;
    }
    if (thread) {
      void ensureChatSubscription(thread.chatId, caseId, thread.id);
      return thread.chatId;
    }
    if (threadId !== LEGACY_TEAMS_THREAD_ID) return null;

    const chatId = await this.createGraphChat(
      caseId,
      "Case discussion",
      userEmail,
      initialMemberEmails,
      token,
      true,
    );
    if (!chatId) return null;
    await saveStoredTeamsThread({
      id: LEGACY_TEAMS_THREAD_ID,
      caseId,
      chatId,
      label: "Case discussion",
      isLegacy: true,
    });
    void ensureChatSubscription(chatId, caseId, LEGACY_TEAMS_THREAD_ID);
    return chatId;
  }

  private async fetchChatMembers(
    chatId: string,
    token: string,
  ): Promise<{ ok: true; members: TeamsChatMember[] } | { ok: false; status: number }> {
    const response = await fetch(`${GRAPH_BASE}/chats/${chatId}/members`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return { ok: false, status: response.status };
    const data = (await response.json()) as {
      value?: Array<{ id?: string; displayName?: string; email?: string }>;
    };
    return {
      ok: true,
      members: (data.value ?? []).map((member, index) => ({
        id: member.id ?? `member-${index}`,
        displayName: member.displayName ?? member.email ?? "Unknown",
        email: member.email ?? null,
      })),
    };
  }

  private async fetchChatMessages(
    chatId: string,
    token: string,
    userEmail: string,
    userName?: string,
  ): Promise<{ ok: true; messages: TeamsMessage[] } | { ok: false; status: number }> {
    let url: string | undefined = `${GRAPH_BASE}/chats/${chatId}/messages?$top=50`;
    const graphMessages: GraphChatMessage[] = [];
    while (url) {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) return { ok: false, status: response.status };
      const data = (await response.json()) as {
        value?: GraphChatMessage[];
        "@odata.nextLink"?: string;
      };
      graphMessages.push(...(data.value ?? []));
      url = data["@odata.nextLink"];
    }
    return {
      ok: true,
      messages: graphMessages
      .filter(message => message.messageType === "message" && !!message.body?.content)
      .map(message => normalizeGraphMessage(message, userEmail, userName))
      .reverse(),
    };
  }

  /**
   * A case's server-side thread mapping is the authority for cross-member
   * history reads. Prefer the user's delegated token, but when it cannot read
   * a known chat, use the tenant-approved app-only token for reads only.
   */
  private async readWithFallback<T>(
    delegatedToken: string | undefined,
    read: (token: string) => Promise<{ ok: true; value: T } | { ok: false; status: number }>,
  ): Promise<{ value: T; usedAppOnly: boolean }> {
    let delegatedStatus: number | undefined;
    if (delegatedToken) {
      const delegated = await read(delegatedToken);
      if (delegated.ok) return { value: delegated.value, usedAppOnly: false };
      delegatedStatus = delegated.status;
    }

    const appToken = await getGraphToken();
    if (appToken && appToken !== delegatedToken) {
      const app = await read(appToken);
      if (app.ok) return { value: app.value, usedAppOnly: true };
      throw new TeamsHistoryUnavailableError(
        `Case thread history is unavailable (Graph app access returned HTTP ${app.status}).`,
      );
    }

    throw new TeamsHistoryUnavailableError(
      delegatedStatus
        ? `Case thread history is unavailable (delegated access returned HTTP ${delegatedStatus}).`
        : "Case thread history is unavailable because no approved Graph read connection is configured.",
    );
  }

  private async listChatMembers(
    chatId: string,
    delegatedToken?: string,
  ): Promise<{ members: TeamsChatMember[]; usedAppOnly: boolean }> {
    return this.readWithFallback(delegatedToken, async token => {
      const result = await this.fetchChatMembers(chatId, token);
      return result.ok
        ? { ok: true, value: result.members }
        : result;
    }).then(result => ({ members: result.value, usedAppOnly: result.usedAppOnly }));
  }

  private async listChatMessages(
    chatId: string,
    userEmail: string,
    userName?: string,
    delegatedToken?: string,
  ): Promise<TeamsMessage[]> {
    const result = await this.readWithFallback(delegatedToken, async token => {
      const response = await this.fetchChatMessages(chatId, token, userEmail, userName);
      return response.ok
        ? { ok: true, value: response.messages }
        : response;
    });
    return result.value;
  }

  private async summary(
    thread: StoredTeamsThread,
    userEmail: string,
    userName?: string,
    delegatedToken?: string,
  ): Promise<TeamsThread> {
    const [memberResult, messages] = await Promise.all([
      this.listChatMembers(thread.chatId, delegatedToken),
      this.listChatMessages(thread.chatId, userEmail, userName, delegatedToken),
    ]);
    const latest = messages.at(-1);
    return {
      id: thread.id,
      label: thread.label,
      isLegacy: thread.isLegacy,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      participants: memberResult.members,
      lastMessagePreview: latest ? preview(latest.body) : null,
      canSend: Boolean(
        delegatedToken &&
        memberResult.members.some(member => member.email?.toLowerCase() === userEmail.toLowerCase()),
      ),
    };
  }

  async listThreads(
    caseId: string,
    userEmail?: string,
    userName?: string,
    delegatedToken?: string,
  ): Promise<TeamsThread[]> {
    const token = delegatedToken ?? (await getGraphToken());
    if (!userEmail) return [];
    let threads = await listStoredTeamsThreads(caseId);
    if (!token) {
      if (threads.length > 0) {
        throw new TeamsHistoryUnavailableError(
          "Case thread history is unavailable because no approved Graph read connection is configured.",
        );
      }
      return [];
    }
    // Only a member's delegated token may discover a pre-TechDesk legacy chat.
    // App-only access is intentionally limited to mappings TechDesk already
    // owns; it must never search a user's wider Teams history by topic.
    if (delegatedToken && !threads.some(thread => thread.isLegacy)) {
      const discovered = await this.findLegacyThreads(caseId, userEmail, token, delegatedToken);
      threads = [...threads, ...discovered.filter(candidate => !threads.some(thread => thread.id === candidate.id))];
    }
    const summaries = await Promise.all(
      threads.map(thread => this.summary(thread, userEmail, userName, delegatedToken)),
    );
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async createThread(
    caseId: string,
    label: string,
    recipientEmails: string[],
    userEmail?: string,
    userName?: string,
    delegatedToken?: string,
  ): Promise<TeamsThread> {
    if (!delegatedToken) {
      throw new Error("Connect your Microsoft account before creating a Teams thread.");
    }
    const token = delegatedToken;
    if (!userEmail) throw new Error("Logged-in user email not available — cannot create a Teams thread");
    const recipients = normalizedRecipients(userEmail, undefined, recipientEmails);
    if (recipients.length === 0) {
      throw new Error("Choose at least one colleague to start a Teams thread");
    }
    const chatId = await this.createGraphChat(caseId, label, userEmail, recipients, token);
    if (!chatId) throw new Error(`Could not create a Teams thread for case ${caseId}`);
    const stored = await saveStoredTeamsThread({
      caseId,
      chatId,
      label: label.trim() || "New discussion",
      isLegacy: false,
    });
    void ensureChatSubscription(chatId, caseId, stored.id);
    return this.summary(stored, userEmail, userName, delegatedToken);
  }

  async listMessages(
    caseId: string,
    userEmail?: string,
    userName?: string,
    delegatedToken?: string,
    threadId = LEGACY_TEAMS_THREAD_ID,
  ): Promise<TeamsMessage[]> {
    const token = delegatedToken ?? (await getGraphToken());
    if (!userEmail) return [];
    if (!token) {
      if (await getStoredTeamsThread(caseId, threadId)) {
        throw new TeamsHistoryUnavailableError(
          "Case thread history is unavailable because no approved Graph read connection is configured.",
        );
      }
      return [];
    }
    const stored = await getStoredTeamsThread(caseId, threadId);
    if (!stored && !delegatedToken) return [];
    const chatId = stored?.chatId ?? await this.resolveThreadChat(
      caseId,
      threadId,
      userEmail,
      token,
      delegatedToken,
    );
    if (!chatId) return [];
    return this.listChatMessages(chatId, userEmail, userName, delegatedToken);
  }

  private async ensureMember(chatId: string, token: string, memberEmail: string): Promise<void> {
    const response = await fetch(`${GRAPH_BASE}/chats/${chatId}/members`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        "@odata.type": "#microsoft.graph.aadUserConversationMember",
        roles: ["owner"],
        "user@odata.bind": `${GRAPH_BASE}/users/${encodeURIComponent(memberEmail)}`,
      }),
    });
    if (!response.ok && response.status !== 409) {
      const body = await response.text();
      logger.warn({ chatId, memberEmail, status: response.status, body }, "Teams: could not add member to chat");
    }
  }

  async listMembers(
    caseId: string,
    userEmail?: string,
    delegatedToken?: string,
    threadId = LEGACY_TEAMS_THREAD_ID,
  ): Promise<TeamsChatMember[]> {
    const token = delegatedToken ?? (await getGraphToken());
    if (!userEmail) return [];
    if (!token) {
      if (await getStoredTeamsThread(caseId, threadId)) {
        throw new TeamsHistoryUnavailableError(
          "Case thread history is unavailable because no approved Graph read connection is configured.",
        );
      }
      return [];
    }
    const stored = await getStoredTeamsThread(caseId, threadId);
    if (!stored && !delegatedToken) return [];
    const chatId = stored?.chatId ?? await this.resolveThreadChat(
      caseId,
      threadId,
      userEmail,
      token,
      delegatedToken,
    );
    return chatId ? (await this.listChatMembers(chatId, delegatedToken)).members : [];
  }

  async sendMessage(
    caseId: string,
    body: string,
    userEmail?: string,
    recipientEmail?: string,
    userName?: string,
    delegatedToken?: string,
    recipientEmails: string[] = [],
    threadId = LEGACY_TEAMS_THREAD_ID,
  ): Promise<TeamsMessageWithDelivery> {
    if (!delegatedToken) {
      throw new Error("Connect your Microsoft account before sending a Teams message.");
    }
    const token = delegatedToken;
    if (!userEmail) throw new Error("Logged-in user email not available — cannot send Teams message");
    const recipients = normalizedRecipients(userEmail, recipientEmail, recipientEmails);
    const chatId = await this.resolveThreadChat(
      caseId,
      threadId,
      userEmail,
      token,
      delegatedToken,
      recipients,
    );
    if (!chatId) {
      throw new Error(
        threadId === LEGACY_TEAMS_THREAD_ID
          ? "No Teams thread exists for this case yet — loop in a colleague to start one."
          : "The selected Teams thread is no longer available.",
      );
    }
    const membership = await this.fetchChatMembers(chatId, token);
    if (!membership.ok) {
      throw new Error(`Could not verify Teams thread membership (HTTP ${membership.status}).`);
    }
    if (!membership.members.some(member => member.email?.toLowerCase() === userEmail.toLowerCase())) {
      throw new Error("You can view this Teams thread, but only its members can send messages.");
    }
    for (const recipient of recipients) await this.ensureMember(chatId, token, recipient);

    const response = await fetch(`${GRAPH_BASE}/chats/${chatId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ body: { contentType: "text", content: body } }),
    });
    if (!response.ok) {
      logger.warn({ caseId, threadId, status: response.status }, "Teams message post failed with delegated token");
      throw new Error(`Teams message post failed (HTTP ${response.status})`);
    }
    const graphMessage = (await response.json()) as GraphChatMessage;
    await touchStoredTeamsThread(caseId, threadId);
    return {
      ...normalizeGraphMessage(graphMessage, userEmail, userName),
      deliveredVia: "teams",
    };
  }
}

let activeProvider: TeamsProvider = new MockTeamsProvider();

export function getTeamsProvider(): TeamsProvider {
  return activeProvider;
}

export function setTeamsProvider(provider: TeamsProvider): void {
  activeProvider = provider;
}

export function activateGraphTeamsIfConfigured(): void {
  const result = readGraphCredentials();
  if (!result.ok) {
    logger.info({ missing: result.missing }, "Graph credentials absent — using mock Teams provider");
    return;
  }
  activeProvider = new GraphTeamsProvider();
  logger.info("Graph Teams provider activated");
}