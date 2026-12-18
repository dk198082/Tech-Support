/**
 * routes/email-triage.ts
 *
 * Human-in-the-loop email triage endpoints.
 *
 *   GET  /api/email-triage            — list pending triage items
 *   POST /api/email-triage/:id/create — run full intake → create case
 *   POST /api/email-triage/:id/reject — move email to Deleted Items, no case
 */

import { Router, type Request, type Response } from "express";
import type { AuthUser } from "@workspace/api-zod";
import { emailHtmlText, EmailWorkspaceError } from "../lib/email-workspace-model.js";
import { withWorkspaceDraftDelivery } from "../lib/email-workspace-service.js";
import { prepareSignatureImages } from "../lib/signature-images.js";
import type { NewEmailAttachment } from "../lib/email-store.js";
import { attachWorkspaceFiles } from "../lib/email-workspace-attachments.js";
import {
  listPendingTriageItems,
  getTriageItemById,
  getPendingTriageIdsByGraphIds,
  getTriageCaseIdsByGraphIds,
  acceptTriageItem,
  rejectTriageItem,
} from "../lib/email-triage-store.js";
import {
  analyzeInboundEmail,
  processInboundEmail,
  markEmailProcessed,
  type InboundCaseReview,
  type InboundEmailMessage,
} from "../lib/email-case-intake.js";
import { logger } from "../lib/logger.js";
import {
  PersonalMailboxError,
  claimPersonalTriageItem,
  finishPersonalTriageItem,
  getPersonalMailboxConnection,
  getPendingPersonalTriageIdsByGraphIds,
  getPersonalTriageCaseIdsByGraphIds,
  getPersonalTriageItem,
  loadPersonalTriageBody,
  markPersonalMessageRead,
  movePersonalMessageToDeleted,
  releasePersonalTriageItem,
  syncAndListPersonalTriage,
  verifyPersonalMailboxAccess,
} from "../lib/personal-email-triage-store.js";
import { getAttachedCaseIdsByGraphIds } from "../lib/email-attach-store.js";
import { getGraphToken, GRAPH_BASE } from "../lib/graph-client.js";
import { getLastPersonalMailboxActivity } from "../lib/teams-subscriptions.js";
import { canRenderAttachmentInline } from "../lib/attachment-content.js";
import { getSupportMailboxEmail } from "../lib/support-mailbox.js";
import { linkMailboxCaseEmails } from "../lib/case-email-links.js";
import { canonicalCaseSubject } from "../lib/email-subject.js";
import { sendWithSharedCaseHistory } from "../lib/case-email-history.js";
import { GraphEmailProvider } from "../lib/email-store.js";

const router = Router();

const MAILBOX_FOLDER_IDS = ["inbox", "drafts", "sentitems", "archive", "deleteditems"] as const;
const MAILBOX_FOLDERS = new Set<string>(MAILBOX_FOLDER_IDS);
const WELL_KNOWN_FOLDER_LABELS: Record<(typeof MAILBOX_FOLDER_IDS)[number], string> = {
  inbox: "Inbox",
  drafts: "Drafts",
  sentitems: "Sent Items",
  archive: "Archive",
  deleteditems: "Deleted Items",
};
const MAILBOX_CURSOR_TTL_MS = 5 * 60_000;
const MAILBOX_PAGE_SIZE = 1000;
type MailboxMode = "support" | "personal";
type MailboxCursor = {
  agentId: string | null;
  mode: MailboxMode;
  folder: string;
  days: "30" | "90" | "all";
  search: string;
  nextLink: string;
  expiresAt: number;
};
const mailboxCursors = new Map<string, MailboxCursor>();
type MailboxFolderRef = {
  agentId: string | null;
  mode: MailboxMode;
  graphFolderId: string;
  expiresAt: number;
};
const mailboxFolderRefs = new Map<string, MailboxFolderRef>();

function parseMailboxRequest(req: Request): { mode: MailboxMode; folder?: string; days?: "30" | "90" | "all"; search: string } | null {
  const mode = req.query["mode"];
  const folder = req.query["folder"];
  const rawSearch = req.query["search"];
  if (rawSearch !== undefined && (typeof rawSearch !== "string" || rawSearch.length > 256 || /[\u0000-\u001f\u007f]/.test(rawSearch))) return null;
  // Keep user text inside the server-owned KQL/date expression.
  const search = typeof rawSearch === "string" ? rawSearch.replace(/[()"\\]/g, " ").replace(/\s+/g, " ").trim() : "";
  if (typeof rawSearch === "string" && rawSearch.trim() && !search) return null;
  // Tech Support Inbox defaults to the same 30-day view shown by the cockpit.
  // Keep Personal Email's historical API default unchanged for callers that
  // do not send an explicit range.
  const days = req.query["days"] ?? (mode === "support" ? "30" : "all");
  if ((mode !== "support" && mode !== "personal")
    || (folder !== undefined && (typeof folder !== "string" || folder.length === 0 || folder.length > 200))
    || (days !== "30" && days !== "90" && days !== "all")) return null;
  return { mode, ...(typeof folder === "string" ? { folder } : {}), days, search };
}

async function resolveMailbox(req: Request, mode: MailboxMode): Promise<{
  token: string;
  mailboxEmail: string;
  graphOwner: string;
  agentId: string | null;
}> {
  if (mode === "personal") {
    const agentId = authenticatedAgentId(req);
    if (!agentId) throw new PersonalMailboxError("Unauthorized", "not_connected");
    const mailbox = await getVerifiedPersonalMailbox(agentId);
    return { token: mailbox.accessToken, mailboxEmail: mailbox.mailboxEmail, graphOwner: "me", agentId };
  }
  const token = await getGraphToken();
  if (!token) throw new Error("Support mailbox is unavailable");
  const mailboxEmail = getSupportMailboxEmail();
  return { token, mailboxEmail, graphOwner: `users/${encodeURIComponent(mailboxEmail)}`, agentId: null };
}

function rememberFolderRef(mailbox: { agentId: string | null; mode: MailboxMode }, graphFolderId: string): string {
  const now = Date.now();
  for (const [token, ref] of mailboxFolderRefs) {
    if (ref.expiresAt < now) {
      mailboxFolderRefs.delete(token);
      continue;
    }
    if (ref.agentId === mailbox.agentId && ref.mode === mailbox.mode && ref.graphFolderId === graphFolderId) {
      ref.expiresAt = now + MAILBOX_CURSOR_TTL_MS;
      return token;
    }
  }
  const token = crypto.randomUUID();
  mailboxFolderRefs.set(token, {
    agentId: mailbox.agentId,
    mode: mailbox.mode,
    graphFolderId,
    expiresAt: now + MAILBOX_CURSOR_TTL_MS,
  });
  return token;
}

function resolveFolderGraphId(folder: string, mailbox: { agentId: string | null; mode: MailboxMode }): string | null {
  if (MAILBOX_FOLDERS.has(folder)) return folder;
  const ref = mailboxFolderRefs.get(folder);
  if (!ref || ref.expiresAt < Date.now() || ref.agentId !== mailbox.agentId || ref.mode !== mailbox.mode) return null;
  return ref.graphFolderId;
}

async function fetchPersonalFolderList(mailbox: {
  token: string;
  graphOwner: string;
  agentId: string | null;
  mode: MailboxMode;
}): Promise<Array<{
  id: string;
  displayName: string;
  unreadItemCount: number;
  totalItemCount: number;
}>> {
  const folders: Array<{
    id: string;
    displayName: string;
    unreadItemCount: number;
    totalItemCount: number;
  }> = [];
  let nextUrl: string | undefined =
    `${GRAPH_BASE}/${mailbox.graphOwner}/mailFolders?$top=100&$select=id,displayName,unreadItemCount,totalItemCount`;

  // Graph next links stay server-side. The browser receives only short-lived
  // opaque references, bound to this authenticated mailbox.
  for (let page = 0; nextUrl && page < 25; page += 1) {
    const response = await fetch(nextUrl, { headers: { Authorization: `Bearer ${mailbox.token}`, Prefer: 'IdType="ImmutableId"' } });
    if (!response.ok) {
      logger.warn({ status: response.status }, "mailbox: personal custom folders unavailable");
      break;
    }
    const payload = await response.json() as {
      value?: Array<Record<string, unknown>>;
      "@odata.nextLink"?: string;
    };
    for (const folder of payload.value ?? []) {
      const graphFolderId = typeof folder["id"] === "string" ? folder["id"] : "";
      const displayName = typeof folder["displayName"] === "string" ? folder["displayName"].trim() : "";
      if (!graphFolderId || !displayName) continue;
      if (new Set(["inbox", "drafts", "sent items", "archive", "deleted items"]).has(displayName.toLowerCase())) continue;
      folders.push({
        id: rememberFolderRef(mailbox, graphFolderId),
        displayName,
        unreadItemCount: Number(folder["unreadItemCount"] ?? 0),
        totalItemCount: Number(folder["totalItemCount"] ?? 0),
      });
    }
    nextUrl = payload["@odata.nextLink"];
  }
  return folders;
}

async function fetchChildFolderTree(
  mailbox: {
    token: string;
    graphOwner: string;
    agentId: string | null;
    mode: MailboxMode;
  },
  parentGraphFolderId: string,
  parentFolderId: string,
  depth = 0,
  budget = { remaining: 500 },
): Promise<Array<{
  id: string;
  displayName: string;
  unreadItemCount: number;
  totalItemCount: number;
  parentId: string;
}>> {
  // Mailbox folder trees are expected to be shallow. Cap recursion so a
  // malformed Graph response cannot turn folder discovery into unbounded work.
  if (depth >= 12 || budget.remaining <= 0) return [];

  const folders: Array<{
    id: string;
    displayName: string;
    unreadItemCount: number;
    totalItemCount: number;
    parentId: string;
  }> = [];
  let nextUrl: string | undefined =
    `${GRAPH_BASE}/${mailbox.graphOwner}/mailFolders/${encodeURIComponent(parentGraphFolderId)}/childFolders?$top=100&$select=id,displayName,unreadItemCount,totalItemCount,childFolderCount`;

  for (let page = 0; nextUrl && page < 25 && budget.remaining > 0; page += 1) {
    const response = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${mailbox.token}`, Prefer: 'IdType="ImmutableId"' },
    });
    if (!response.ok) {
      logger.warn({ status: response.status, mode: mailbox.mode, depth }, "mailbox: child folders unavailable");
      break;
    }
    const payload = await response.json() as {
      value?: Array<Record<string, unknown>>;
      "@odata.nextLink"?: string;
    };
    for (const folder of payload.value ?? []) {
      if (budget.remaining <= 0) break;
      const graphFolderId = typeof folder["id"] === "string" ? folder["id"] : "";
      const displayName = typeof folder["displayName"] === "string" ? folder["displayName"].trim() : "";
      if (!graphFolderId || !displayName) continue;
      const id = rememberFolderRef(mailbox, graphFolderId);
      folders.push({
        id,
        displayName,
        unreadItemCount: Number(folder["unreadItemCount"] ?? 0),
        totalItemCount: Number(folder["totalItemCount"] ?? 0),
        parentId: parentFolderId,
      });
      budget.remaining -= 1;
      // Some Graph tenants omit childFolderCount from the response even when
      // childFolders are available. Treat an omitted count as unknown and
      // probe the child collection rather than hiding the folder tree.
      if (Number(folder["childFolderCount"] ?? 0) > 0 || folder["childFolderCount"] === undefined) {
        folders.push(...await fetchChildFolderTree(mailbox, graphFolderId, id, depth + 1, budget));
      }
    }
    nextUrl = payload["@odata.nextLink"];
  }
  return folders;
}

async function fetchSupportCustomFolderTree(mailbox: {
  token: string;
  graphOwner: string;
  agentId: string | null;
  mode: MailboxMode;
}): Promise<Array<{
  id: string;
  displayName: string;
  unreadItemCount: number;
  totalItemCount: number;
  parentId?: string;
}>> {
  const folders: Array<{
    id: string;
    displayName: string;
    unreadItemCount: number;
    totalItemCount: number;
    parentId?: string;
  }> = [];
  const budget = { remaining: 500 };
  const standardNames = new Set(["inbox", "drafts", "sent items", "archive", "deleted items"]);
  let nextUrl: string | undefined =
    `${GRAPH_BASE}/${mailbox.graphOwner}/mailFolders?$top=100&$select=id,displayName,unreadItemCount,totalItemCount,childFolderCount,wellKnownName`;

  for (let page = 0; nextUrl && page < 25 && budget.remaining > 0; page += 1) {
    const response = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${mailbox.token}`, Prefer: 'IdType="ImmutableId"' },
    });
    if (!response.ok) {
      logger.warn({ status: response.status, mode: mailbox.mode }, "mailbox: root custom folders unavailable");
      break;
    }
    const payload = await response.json() as {
      value?: Array<Record<string, unknown>>;
      "@odata.nextLink"?: string;
    };
    for (const folder of payload.value ?? []) {
      if (budget.remaining <= 0) break;
      const graphFolderId = typeof folder["id"] === "string" ? folder["id"] : "";
      const displayName = typeof folder["displayName"] === "string" ? folder["displayName"].trim() : "";
      const wellKnownName = typeof folder["wellKnownName"] === "string" ? folder["wellKnownName"].toLowerCase() : "";
      if (!graphFolderId || !displayName || wellKnownName || standardNames.has(displayName.toLowerCase())) continue;

      const id = rememberFolderRef(mailbox, graphFolderId);
      folders.push({
        id,
        displayName,
        unreadItemCount: Number(folder["unreadItemCount"] ?? 0),
        totalItemCount: Number(folder["totalItemCount"] ?? 0),
      });
      budget.remaining -= 1;
      if (Number(folder["childFolderCount"] ?? 0) > 0 || folder["childFolderCount"] === undefined) {
        folders.push(...await fetchChildFolderTree(mailbox, graphFolderId, id, 0, budget));
      }
    }
    nextUrl = payload["@odata.nextLink"];
  }

  // Inbox is a well-known alias rather than a custom root in the Graph list.
  folders.push(...await fetchChildFolderTree(mailbox, "inbox", "inbox", 0, budget));
  return folders;
}

function graphMessageListItem(message: Record<string, unknown>, folderId: string, triageId?: number) {
  const address = ((message["from"] as Record<string, unknown> | undefined)?.["emailAddress"] as Record<string, unknown> | undefined)
    ?? ((message["sender"] as Record<string, unknown> | undefined)?.["emailAddress"] as Record<string, unknown> | undefined);
  return {
    graphMessageId: String(message["id"] ?? ""),
    fromEmail: typeof address?.["address"] === "string" ? address["address"] : "",
    fromName: typeof address?.["name"] === "string" ? address["name"] : (typeof address?.["address"] === "string" ? address["address"] : ""),
    subject: String(message["subject"] ?? ""),
    receivedAt: String(message["receivedDateTime"] ?? ""),
    bodyPreview: typeof message["bodyPreview"] === "string" ? message["bodyPreview"] : "",
    hasAttachments: Boolean(message["hasAttachments"]),
    isRead: Boolean(message["isRead"]),
    folderId,
    ...(triageId !== undefined ? { triageId } : {}),
  };
}

// ---------------------------------------------------------------------------
// Mailbox browser. Browser input selects only a mode and well-known folder;
// mailbox identities, Graph tokens and continuation URLs remain server-owned.
// ---------------------------------------------------------------------------
router.get("/mailbox/folders", async (req, res) => {
  const input = parseMailboxRequest(req);
  if (!input) return void res.status(400).json({ error: "mode must be support or personal" });
  try {
    // Folder membership can change in Outlook while this page is open.
    // Do not let a browser 304 keep an older folder tree visible.
    res.set("Cache-Control", "no-store");
    const mailbox = await resolveMailbox(req, input.mode);
    const standardFolders = (await Promise.all(MAILBOX_FOLDER_IDS.map(async id => {
      const response = await fetch(
        `${GRAPH_BASE}/${mailbox.graphOwner}/mailFolders/${id}?$select=displayName,unreadItemCount,totalItemCount`,
        { headers: { Authorization: `Bearer ${mailbox.token}`, Prefer: 'IdType="ImmutableId"' } },
      );
      if (!response.ok) {
        logger.warn({ status: response.status, id, mode: input.mode }, "mailbox: standard folder unavailable");
        // Well-known folders are addressed by stable Graph aliases. Keep Inbox
        // visible when its metadata call is transiently unavailable so the
        // support mailbox does not appear to have lost its primary folder.
        if (id === "inbox") {
          return {
            id,
            displayName: WELL_KNOWN_FOLDER_LABELS[id],
            unreadItemCount: 0,
            totalItemCount: 0,
          };
        }
        return null;
      }
      const folder = await response.json() as Record<string, unknown>;
      return {
        // Always return the well-known alias, never Graph's opaque folder ID.
        id,
        displayName: String(folder["displayName"] ?? WELL_KNOWN_FOLDER_LABELS[id]),
        unreadItemCount: Number(folder["unreadItemCount"] ?? 0),
        totalItemCount: Number(folder["totalItemCount"] ?? 0),
      };
    }))).filter(folder => folder !== null);
    const customFolders = input.mode === "personal"
      ? await fetchPersonalFolderList({ ...mailbox, mode: input.mode })
      : await fetchSupportCustomFolderTree({ ...mailbox, mode: input.mode });
    logger.info(
      { mode: input.mode, customFolderCount: customFolders.length },
      "mailbox: custom folder discovery completed",
    );
    const folders = [...standardFolders, ...customFolders];
    res.json({ mailboxEmail: mailbox.mailboxEmail, folders });
  } catch (err) {
    if (input.mode === "personal" && !authenticatedAgentId(req)) return void res.status(401).json({ error: "Unauthorized" });
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err }, "mailbox: folder list failed");
    res.status(503).json({ error: "Mailbox unavailable" });
  }
});

router.get("/mailbox/messages", async (req, res) => {
  const input = parseMailboxRequest(req);
  if (!input?.folder || !input.days) return void res.status(400).json({ error: "mode, allowlisted folder, and days are required" });
  try {
    const mailbox = await resolveMailbox(req, input.mode);
    const cursorToken = typeof req.query["cursor"] === "string" ? req.query["cursor"] : undefined;
    let url: string;
    if (cursorToken) {
      const cursor = mailboxCursors.get(cursorToken);
      if (!cursor || cursor.expiresAt < Date.now()
        || cursor.agentId !== mailbox.agentId || cursor.mode !== input.mode
        || cursor.folder !== input.folder || cursor.days !== input.days || cursor.search !== input.search) {
        return void res.status(400).json({ error: "Invalid or expired cursor" });
      }
      mailboxCursors.delete(cursorToken);
      url = cursor.nextLink;
    } else {
      const graphFolderId = resolveFolderGraphId(input.folder, { ...mailbox, mode: input.mode });
      if (!graphFolderId) return void res.status(400).json({ error: "Invalid or expired folder" });
      const select = "id,from,sender,subject,receivedDateTime,bodyPreview,hasAttachments,isRead,isDraft,conversationId,internetMessageId,internetMessageHeaders";
      const filter = input.days === "all" ? "" : `&$filter=${encodeURIComponent(`receivedDateTime ge ${new Date(Date.now() - Number(input.days) * 86400000).toISOString()}`)}`;
      // Graph message search targets from/subject/body. It does not support
      // combining $search with $filter/$orderby; use a KQL received-date clause.
      const searchDate = input.days === "all" ? "" : ` AND received>=${new Date(Date.now() - Number(input.days) * 86400000).toISOString().slice(0, 10)}`;
      const query = input.search
        ? `&$search=${encodeURIComponent(JSON.stringify(`(${input.search})${searchDate}`))}`
        : `&$orderby=receivedDateTime desc${filter}`;
      url = `${GRAPH_BASE}/${mailbox.graphOwner}/mailFolders/${encodeURIComponent(graphFolderId)}/messages?$top=${MAILBOX_PAGE_SIZE}&$select=${select}${query}`;
    }
    const response = await fetch(url, { headers: { Authorization: `Bearer ${mailbox.token}`, Prefer: 'IdType="ImmutableId"' } });
    if (!response.ok) throw new Error(`Graph message list failed (${response.status})`);
    const payload = await response.json() as { value?: Array<Record<string, unknown>>; "@odata.nextLink"?: string };
    const replyCases = input.folder !== "drafts" && input.folder !== "deleteditems"
      ? await linkMailboxCaseEmails(payload.value ?? [], {
          accessToken: mailbox.token, graphOwner: mailbox.graphOwner, mailboxEmail: mailbox.mailboxEmail,
        }, mailbox.agentId ?? "support-mailbox")
      : new Map<string, string>();
    const graphMessageIds = (payload.value ?? []).map(message => String(message["id"] ?? "")).filter(Boolean);
    const [triageByGraphId, triageCases, attachedCases] = await Promise.all([
      input.folder === "inbox"
      ? input.mode === "personal" && mailbox.agentId
        ? await getPendingPersonalTriageIdsByGraphIds(mailbox.agentId, graphMessageIds)
        : await getPendingTriageIdsByGraphIds(graphMessageIds)
      : new Map<string, number>(),
      input.mode === "personal" && mailbox.agentId
        ? getPersonalTriageCaseIdsByGraphIds(mailbox.agentId, graphMessageIds)
        : getTriageCaseIdsByGraphIds(graphMessageIds),
      getAttachedCaseIdsByGraphIds(graphMessageIds),
    ]);
    const items = (payload.value ?? []).map(message => {
      const graphMessageId = String(message["id"] ?? "");
      return {
        ...graphMessageListItem(message, input.folder!, triageByGraphId.get(graphMessageId)),
        ...((attachedCases.get(graphMessageId) ?? triageCases.get(graphMessageId) ?? replyCases.get(graphMessageId))
          ? { associatedCaseId: attachedCases.get(graphMessageId) ?? triageCases.get(graphMessageId) ?? replyCases.get(graphMessageId) }
          : {}),
      };
    });
    const nextLink = payload["@odata.nextLink"];
    let nextCursor: string | undefined;
    if (nextLink) {
      nextCursor = crypto.randomUUID();
      mailboxCursors.set(nextCursor, {
        agentId: mailbox.agentId, mode: input.mode, folder: input.folder, days: input.days,
        search: input.search,
        nextLink, expiresAt: Date.now() + MAILBOX_CURSOR_TTL_MS,
      });
    }
    res.json({ mailboxEmail: mailbox.mailboxEmail, items, ...(nextCursor ? { nextCursor } : {}) });
  } catch (err) {
    if (input.mode === "personal" && !authenticatedAgentId(req)) return void res.status(401).json({ error: "Unauthorized" });
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err }, "mailbox: message list failed");
    res.status(503).json({ error: input.search ? "Email search is unavailable. Try different search terms or clear the search." : "Mailbox unavailable" });
  }
});

router.get("/mailbox/messages/:messageId/body", async (req, res) => {
  const input = parseMailboxRequest(req);
  if (!input) return void res.status(400).json({ error: "mode must be support or personal" });
  try {
    const mailbox = await resolveMailbox(req, input.mode);
    const response = await fetch(
      `${GRAPH_BASE}/${mailbox.graphOwner}/messages/${encodeURIComponent(req.params["messageId"] ?? "")}?$select=body,bodyPreview`,
      { headers: { Authorization: `Bearer ${mailbox.token}`, Prefer: 'IdType="ImmutableId"' } },
    );
    if (response.status === 404) return void res.status(404).json({ error: "Email not found" });
    if (!response.ok) throw new Error(`Graph body fetch failed (${response.status})`);
    const message = await response.json() as Record<string, unknown>;
    const body = message["body"] as Record<string, unknown> | undefined;
    res.json({ bodyHtml: typeof body?.["content"] === "string" ? body["content"] : "", bodyPreview: String(message["bodyPreview"] ?? "") });
  } catch (err) {
    if (input.mode === "personal" && !authenticatedAgentId(req)) return void res.status(401).json({ error: "Unauthorized" });
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err }, "mailbox: body fetch failed");
    res.status(503).json({ error: "Mailbox unavailable" });
  }
});

router.get("/mailbox/messages/:messageId/attachments", async (req, res) => {
  const input = parseMailboxRequest(req);
  const messageId = req.params["messageId"] ?? "";
  if (!input || !messageId || messageId.length > 500) {
    return void res.status(400).json({ error: "mode and messageId are required" });
  }
  try {
    const mailbox = await resolveMailbox(req, input.mode);
    const graphMailbox = input.mode === "personal" ? null : mailbox.mailboxEmail;
    res.json({ attachments: await listGraphAttachments(mailbox.token, graphMailbox, messageId) });
  } catch (err) {
    if (input.mode === "personal" && !authenticatedAgentId(req)) {
      return void res.status(401).json({ error: "Unauthorized" });
    }
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err, mode: input.mode, messageId }, "mailbox: attachment list failed");
    res.status(503).json({ error: "Could not load email attachments" });
  }
});

router.get("/mailbox/messages/:messageId/attachments/:attachmentId/view", async (req, res) => {
  const input = parseMailboxRequest(req);
  const messageId = req.params["messageId"] ?? "";
  const attachmentId = req.params["attachmentId"] ?? "";
  if (!input || !messageId || !attachmentId || messageId.length > 500 || attachmentId.length > 1000) {
    return void res.status(400).json({ error: "mode, messageId, and attachmentId are required" });
  }
  try {
    const mailbox = await resolveMailbox(req, input.mode);
    const graphMailbox = input.mode === "personal" ? null : mailbox.mailboxEmail;
    await proxyGraphAttachment(res, mailbox.token, graphMailbox, messageId, attachmentId);
  } catch (err) {
    if (input.mode === "personal" && !authenticatedAgentId(req)) {
      return void res.status(401).json({ error: "Unauthorized" });
    }
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err, mode: input.mode, messageId }, "mailbox: attachment view failed");
    res.status(503).json({ error: "Could not load attachment" });
  }
});

router.post("/mailbox/messages/:messageId/analyze", async (req, res) => {
  const input = parseMailboxRequest(req);
  const graphMessageId = req.params["messageId"] ?? "";
  if (!input || !graphMessageId) return void res.status(400).json({ error: "mode and messageId are required" });
  try {
    const agentId = input.mode === "personal" ? authenticatedAgentId(req) : null;
    if (input.mode === "personal" && !agentId) {
      return void res.status(401).json({ error: "Unauthorized" });
    }
    const associatedCaseId = await getMailboxMessageCaseId(input.mode, agentId, graphMessageId);
    if (associatedCaseId) {
      return void res.status(409).json({
        error: `This email is already linked to ${associatedCaseId}.`,
        caseId: associatedCaseId,
      });
    }
    const suggestion = await analyzeInboundEmail(
      await loadMailboxInboundMessage(req, input.mode, graphMessageId),
    );
    res.json(publicCaseSuggestion(suggestion));
  } catch (err) {
    if (input.mode === "personal" && !authenticatedAgentId(req)) return void res.status(401).json({ error: "Unauthorized" });
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.error({ err, mode: input.mode, graphMessageId }, "mailbox: case analysis failed");
    res.status(err instanceof Error && err.message === "Email not found" ? 404 : 503)
      .json({ error: err instanceof Error ? err.message : "Could not analyze email" });
  }
});

router.post("/mailbox/messages/:messageId/create", async (req, res) => {
  const input = parseMailboxRequest(req);
  const graphMessageId = req.params["messageId"] ?? "";
  const reviewed = parseInboundCaseReview(req.body);
  if (!input || !graphMessageId) return void res.status(400).json({ error: "mode and messageId are required" });
  if (!reviewed) return void res.status(400).json({ error: "Reviewed case details are invalid" });
  try {
    const agentId = input.mode === "personal" ? authenticatedAgentId(req) : null;
    if (input.mode === "personal" && !agentId) {
      return void res.status(401).json({ error: "Unauthorized" });
    }
    const associatedCaseId = await getMailboxMessageCaseId(input.mode, agentId, graphMessageId);
    if (associatedCaseId) {
      return void res.status(409).json({
        error: `This email is already linked to ${associatedCaseId}.`,
        caseId: associatedCaseId,
      });
    }
    const result = await processInboundEmail(
      await loadMailboxInboundMessage(req, input.mode, graphMessageId),
      reviewed,
    );
    if (result.skipped || !result.caseId) {
      return void res.status(422).json({
        error: result.skipReason ?? "Case creation failed — please try again.",
      });
    }
    res.json({
      ok: true,
      caseId: result.caseId,
      title: reviewed.title,
      category: reviewed.category,
      owner: reviewed.owner ?? "",
      assignedTo: reviewed.assignedTo ?? "",
      matchedAccount: result.matchedAccount,
      matchedContact: result.matchedContact,
      matchedAsset: result.matchedAsset,
      ...(result.contact ? { contact: result.contact } : {}),
      ...(result.asset ? { asset: result.asset } : {}),
    });
  } catch (err) {
    if (input.mode === "personal" && !authenticatedAgentId(req)) return void res.status(401).json({ error: "Unauthorized" });
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.error({ err, mode: input.mode, graphMessageId }, "mailbox: reviewed case creation failed");
    res.status(err instanceof Error && err.message === "Email not found" ? 404 : 503)
      .json({ error: err instanceof Error ? err.message : "Failed to create case" });
  }
});

router.get("/mailbox/messages/:messageId/routing", async (req, res) => {
  const input = parseMailboxRequest(req);
  if (!input) return void res.status(400).json({ error: "mode must be support or personal" });
  try {
    const mailbox = await resolveMailbox(req, input.mode);
    res.json(await getGraphRouting(mailbox.token, input.mode === "personal" ? "me" : mailbox.mailboxEmail, req.params["messageId"] ?? ""));
  } catch (err) {
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err }, "mailbox: routing fetch failed");
    res.status(503).json({ error: "Could not load email recipients" });
  }
});

router.post("/mailbox/send", async (req, res) => {
  const input = parseMailboxRequest(req);
  const message = parseSendInput(req.body);
  if (!input) return void res.status(400).json({ error: "mode must be support or personal" });
  if (!message) return void res.status(400).json({ error: "subject, body, and toEmail are required" });
  try {
    const mailbox = await resolveMailbox(req, input.mode);
    const result = await sendGraphMail(mailbox.token, input.mode === "personal" ? "me" : mailbox.mailboxEmail, message,
      { mailboxEmail: mailbox.mailboxEmail, actor: authenticatedAgentId(req) ?? "support-mailbox" });
    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err }, "mailbox: send failed");
    if (err instanceof EmailWorkspaceError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof GraphMailSendError) {
      return void sendGraphMailError(res, err, input.mode);
    }
    res.status(503).json({ error: err instanceof Error ? err.message : "Could not send email" });
  }
});

router.post("/mailbox/messages/:messageId/delete", async (req, res) => {
  const input = parseMailboxRequest(req);
  if (!input) return void res.status(400).json({ error: "mode must be support or personal" });
  try {
    const mailbox = await resolveMailbox(req, input.mode);
    const response = await fetch(`${GRAPH_BASE}/${mailbox.graphOwner}/messages/${encodeURIComponent(req.params["messageId"] ?? "")}/move`, {
      method: "POST",
      headers: { Authorization: `Bearer ${mailbox.token}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' },
      body: JSON.stringify({ destinationId: "deleteditems" }),
    });
    if (!response.ok) throw new Error(`Microsoft could not delete this email (${response.status})`);
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err }, "mailbox: delete failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "Could not delete email" });
  }
});

router.post("/mailbox/messages/:messageId/move", async (req, res) => {
  const input = parseMailboxRequest(req);
  const moveInput = parseMoveInput(req.body);
  const messageId = typeof req.params["messageId"] === "string" ? req.params["messageId"].trim() : "";
  if (!input || !moveInput || !messageId || messageId.length > 500) {
    return void res.status(400).json({ error: "mode, message ID, and destination folder are required" });
  }
  try {
    const mailbox = await resolveMailbox(req, input.mode);
    const destinationId = resolveFolderGraphId(moveInput.destinationFolder, {
      ...mailbox,
      mode: input.mode,
    });
    if (!destinationId) return void res.status(400).json({ error: "Invalid or expired destination folder" });

    const response = await fetch(
      `${GRAPH_BASE}/${mailbox.graphOwner}/messages/${encodeURIComponent(messageId)}/move`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${mailbox.token}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' },
        body: JSON.stringify({ destinationId }),
      },
    );
    if (!response.ok) throw new Error(`Microsoft could not move this email (${response.status})`);
    res.json({ ok: true, folderId: moveInput.destinationFolder });
  } catch (err) {
    if (input.mode === "personal" && !authenticatedAgentId(req)) return void res.status(401).json({ error: "Unauthorized" });
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.warn({ err }, "mailbox: move failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "Could not move email" });
  }
});

function authenticatedAgentId(req: Request): string | null {
  const user = req.user as AuthUser | undefined;
  return req.isAuthenticated() && user?.id ? user.id : null;
}

function parseItemId(value: string | undefined): number | null {
  if (!/^\d+$/.test(value ?? "")) return null;
  return Number(value);
}

function parseInboundCaseReview(value: unknown): InboundCaseReview | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const accountId = typeof input.accountId === "string" ? input.accountId.trim() : "";
  const priority = typeof input.priority === "string" ? input.priority.trim() : "";
  const category = typeof input.category === "string" ? input.category.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (!title || !accountId || !["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(priority) || !category) return null;
  const nullableId = (candidate: unknown): string | null =>
    typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
  const newContact = input.newContact && typeof input.newContact === "object"
    ? input.newContact as Record<string, unknown>
    : null;
  const newAsset = input.newAsset && typeof input.newAsset === "object"
    ? input.newAsset as Record<string, unknown>
    : null;
  if (newContact && (
    newContact.accountId !== accountId
    || typeof newContact.name !== "string"
    || !newContact.name.trim()
  )) return null;
  if (newAsset && (
    newAsset.accountId !== accountId
    || typeof newAsset.name !== "string"
    || !newAsset.name.trim()
    || typeof newAsset.serialNumber !== "string"
    || !newAsset.serialNumber.trim()
  )) return null;
  return {
    title,
    accountId,
    contactId: nullableId(input.contactId),
    assetId: nullableId(input.assetId),
    priority,
    category,
    description,
    ...(typeof input.owner === "string" && input.owner.trim() ? { owner: input.owner.trim() } : {}),
    ...(typeof input.assignedTo === "string" && input.assignedTo.trim() ? { assignedTo: input.assignedTo.trim() } : {}),
    ...(newContact ? {
      newContact: {
        accountId,
        name: String(newContact.name).trim(),
        ...(typeof newContact.phone === "string" && newContact.phone.trim() ? { phone: newContact.phone.trim() } : {}),
        ...(typeof newContact.email === "string" && newContact.email.trim() ? { email: newContact.email.trim() } : {}),
      },
    } : {}),
    ...(newAsset ? {
      newAsset: {
        accountId,
        name: String(newAsset.name).trim(),
        serialNumber: String(newAsset.serialNumber).trim(),
      },
    } : {}),
  };
}

function publicCaseSuggestion(suggestion: Awaited<ReturnType<typeof analyzeInboundEmail>>) {
  return {
    title: suggestion.title,
    accountId: suggestion.accountId,
    contactId: suggestion.contactId,
    assetId: suggestion.assetId,
    priority: suggestion.priority,
    category: suggestion.category,
    description: suggestion.description,
    assignedTo: suggestion.assignedTo,
    matchedAccount: suggestion.matchedAccount,
    matchedContact: suggestion.matchedContact,
    matchedAsset: suggestion.matchedAsset,
    assetSerialNumber: suggestion.assetSerialNumber,
    suggestedContact: suggestion.suggestedContact,
  };
}

async function loadMailboxInboundMessage(
  req: Request,
  mode: MailboxMode,
  graphMessageId: string,
): Promise<InboundEmailMessage> {
  const mailbox = await resolveMailbox(req, mode);
  const response = await fetch(
    `${GRAPH_BASE}/${mailbox.graphOwner}/messages/${encodeURIComponent(graphMessageId)}?$select=id,subject,body,from,sender,receivedDateTime,hasAttachments,isRead`,
    { headers: { Authorization: `Bearer ${mailbox.token}`, Prefer: 'IdType="ImmutableId"' } },
  );
  if (response.status === 404) throw new Error("Email not found");
  if (!response.ok) throw new Error(`Microsoft could not load this email (${response.status})`);

  const message = await response.json() as Record<string, unknown>;
  const senderContainer =
    (message["sender"] as Record<string, unknown> | undefined) ??
    (message["from"] as Record<string, unknown> | undefined);
  const sender = senderContainer?.["emailAddress"] as Record<string, unknown> | undefined;
  const body = message["body"] as Record<string, unknown> | undefined;
  const hasAttachments = Boolean(message["hasAttachments"]);
  const attachments = hasAttachments
    ? await listGraphAttachments(
        mailbox.token,
        mode === "personal" ? null : mailbox.mailboxEmail,
        graphMessageId,
      )
    : [];

  return {
    id: mode === "personal" ? `personal:${mailbox.agentId}:${graphMessageId}` : graphMessageId,
    sourceGraphMessageId: graphMessageId,
    ...(mode === "personal" ? { sourceAccessToken: mailbox.token } : {}),
    mailboxEmail: mailbox.mailboxEmail,
    subject: typeof message["subject"] === "string" ? message["subject"] : "(no subject)",
    body: typeof body?.["content"] === "string" ? body["content"] : "",
    from: typeof sender?.["name"] === "string" ? sender["name"] : String(sender?.["address"] ?? "Unknown"),
    fromEmail: typeof sender?.["address"] === "string" ? sender["address"] : "",
    receivedAt: typeof message["receivedDateTime"] === "string" ? message["receivedDateTime"] : new Date().toISOString(),
    hasAttachments,
    isRead: Boolean(message["isRead"]),
    attachments,
  };
}

async function getMailboxMessageCaseId(
  mode: MailboxMode,
  agentId: string | null,
  graphMessageId: string,
): Promise<string | null> {
  const [triageCases, attachedCases] = await Promise.all([
    mode === "personal" && agentId
      ? getPersonalTriageCaseIdsByGraphIds(agentId, [graphMessageId])
      : getTriageCaseIdsByGraphIds([graphMessageId]),
    getAttachedCaseIdsByGraphIds([graphMessageId]),
  ]);
  return attachedCases.get(graphMessageId) ?? triageCases.get(graphMessageId) ?? null;
}

function parseMoveInput(body: unknown): { destinationFolder: string } | null {
  if (!body || typeof body !== "object") return null;
  const destinationFolder = (body as Record<string, unknown>)["destinationFolder"];
  if (typeof destinationFolder !== "string") return null;
  const normalized = destinationFolder.trim();
  return normalized && normalized.length <= 200 ? { destinationFolder: normalized } : null;
}

type TriageSendInput = {
  /** Populated only by the server after logo authorization. */
  fileAttachments?: NewEmailAttachment[];
  subject: string;
  body: string;
  bodyHtml?: string;
  workspaceDraftId?: string;
  workspaceDraftRevision?: number;
  toEmail: string;
  cc?: string;
  bcc?: string;
  replyToMessageId?: string;
  sourceMessageId?: string;
};

function parseSendInput(body: unknown): TriageSendInput | null {
  if (!body || typeof body !== "object") return null;
  const input = body as Record<string, unknown>;
  if (input.bodyHtml !== undefined && (typeof input.bodyHtml !== "string" || input.bodyHtml.length > 512_000)) return null;
  if (input.workspaceDraftId !== undefined && (typeof input.workspaceDraftId !== "string" || !/^[a-f0-9-]{36}$/i.test(input.workspaceDraftId))) return null;
  if (input.workspaceDraftId !== undefined && (!Number.isInteger(input.workspaceDraftRevision) || Number(input.workspaceDraftRevision) < 1)) return null;
  const subject = typeof input["subject"] === "string" ? input["subject"].trim() : "";
  const message = typeof input["body"] === "string" ? input["body"].trim() : "";
  const toEmail = typeof input["toEmail"] === "string" ? input["toEmail"].trim() : "";
  const recipientList = (value: string | undefined): string[] | null => {
    if (!value) return null;
    const recipients = value.split(",").map(address => address.trim());
    const email = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
    return recipients.length > 0 && recipients.every(address => email.test(address)) ? recipients : null;
  };
  const toRecipients = recipientList(toEmail);
  if (!subject || !message || !toRecipients) return null;
  const optional = (name: "cc" | "bcc") => {
    if (input[name] === undefined || input[name] === "") return undefined;
    if (typeof input[name] !== "string") return null;
    return recipientList(input[name] as string);
  };
  const ccRecipients = optional("cc");
  const bccRecipients = optional("bcc");
  if (ccRecipients === null || bccRecipients === null) return null;
  const replyToMessageId = input["replyToMessageId"];
  if (replyToMessageId !== undefined && (typeof replyToMessageId !== "string" || !replyToMessageId.trim() || replyToMessageId.length > 2048)) return null;
  const sourceMessageId = input["sourceMessageId"];
  if (sourceMessageId !== undefined && (typeof sourceMessageId !== "string" || !sourceMessageId.trim() || sourceMessageId.length > 2048)) return null;
  if (typeof sourceMessageId === "string" && typeof replyToMessageId === "string" && sourceMessageId.trim() !== replyToMessageId.trim()) return null;
  return {
    subject,
    body: message,
    ...(typeof input.bodyHtml === "string" ? { bodyHtml: input.bodyHtml } : {}),
    ...(typeof input.workspaceDraftId === "string" ? { workspaceDraftId: input.workspaceDraftId, workspaceDraftRevision: Number(input.workspaceDraftRevision) } : {}),
    toEmail: toRecipients.join(","),
    ...(typeof replyToMessageId === "string" ? { replyToMessageId: replyToMessageId.trim() } : {}),
    ...(typeof sourceMessageId === "string" ? { sourceMessageId: sourceMessageId.trim() } : {}),
    ...(ccRecipients ? { cc: ccRecipients.join(",") } : {}),
    ...(bccRecipients ? { bcc: bccRecipients.join(",") } : {}),
  };
}

function graphRecipients(value: string) {
  return value.split(",").map(address => address.trim()).filter(Boolean)
    .map(address => ({ emailAddress: { address } }));
}

async function sendGraphMail(
  token: string,
  senderPath: "me" | string,
  input: TriageSendInput,
  senderContext?: { mailboxEmail: string; actor: string },
): Promise<{ caseHistorySaved?: boolean; workspaceDraftCleanup?: boolean }> {
  const logos = await prepareSignatureImages({
    userId: senderContext?.actor ?? "", mode: senderPath === "me" ? "personal" : "support",
    mailboxEmail: senderContext?.mailboxEmail ?? "",
  }, input.bodyHtml);
  const html = logos.html;
  const safe = { ...input, fileAttachments: logos.attachments, ...(html !== undefined ? { bodyHtml: html, body: emailHtmlText(html) } : {}) };
  if (input.workspaceDraftId && !senderContext) throw new EmailWorkspaceError(401, "A verified sender is required.");
  return withWorkspaceDraftDelivery(safe, { userId: senderContext?.actor ?? "", mode: senderPath === "me" ? "personal" : "support", mailboxEmail: senderContext?.mailboxEmail ?? "" },
    (files, beforeDispatch) => dispatchGraphMail(token, senderPath, safe, senderContext, files, beforeDispatch));
}

async function dispatchGraphMail(
  token: string,
  senderPath: "me" | string,
  input: TriageSendInput,
  senderContext?: { mailboxEmail: string; actor: string },
  workspaceAttachments: import("../lib/email-workspace-attachments.js").OutgoingEmailAttachment[] = [],
  beforeDispatch?: () => Promise<void>,
): Promise<{ caseHistorySaved?: boolean }> {
  const mailbox = senderPath === "me" ? "me" : `users/${encodeURIComponent(senderPath)}`;
  const fileAttachments = [...workspaceAttachments, ...(input.fileAttachments ?? [])];
  const graphAttachments = (input.fileAttachments ?? []).map(file => ({
    "@odata.type": "#microsoft.graph.fileAttachment", name: file.name, contentType: file.contentType,
    contentBytes: file.contentBytes, isInline: file.isInline, contentId: file.contentId,
  }));
  const sourceId = input.sourceMessageId ?? input.replyToMessageId;
  if (sourceId && senderContext) {
    const cases = await getAttachedCaseIdsByGraphIds([sourceId]);
    const caseId = cases.get(sourceId);
    if (caseId) {
      const source = await fetch(`${GRAPH_BASE}/${mailbox}/messages/${encodeURIComponent(sourceId)}?$select=id`, {
        headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId"' },
      });
      if (!source.ok) throw new GraphMailSendError(source.status, "Original email unavailable in this mailbox. Email was not sent.");
      const sent = await sendWithSharedCaseHistory(caseId, {
        ...input, fileAttachments, beforeDispatch, senderEmail: senderContext.mailboxEmail,
        mailboxAccess: { accessToken: token, graphOwner: mailbox, mailboxEmail: senderContext.mailboxEmail },
        replyToGraphMessageId: input.replyToMessageId,
        ...(!input.replyToMessageId ? { originalAttachments: (await listGraphAttachments(token, senderPath === "me" ? null : senderPath, sourceId)).map(file => ({
          sourceMessageId: sourceId, attachmentId: file.id, name: file.name, contentType: file.contentType,
          sourceMailboxEmail: senderContext.mailboxEmail,
        })) } : {}),
      }, senderContext.actor, new GraphEmailProvider());
      return { caseHistorySaved: sent.caseHistorySaved };
    }
  }
  if (sourceId || workspaceAttachments.length) {
    const cases = sourceId ? await getAttachedCaseIdsByGraphIds([sourceId]) : new Map<string, string>();
    const caseId = sourceId ? cases.get(sourceId) : undefined;
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' };
    const draftResponse = await fetch(sourceId
      ? `${GRAPH_BASE}/${mailbox}/messages/${encodeURIComponent(sourceId)}/${input.replyToMessageId ? "createReply" : "createForward"}`
      : `${GRAPH_BASE}/${mailbox}/messages`, {
      method: "POST", headers, body: JSON.stringify({}),
    });
    if (!draftResponse.ok) throw new GraphMailSendError(draftResponse.status, (await draftResponse.text()).slice(0, 200));
    const draft = await draftResponse.json() as { id?: string };
    if (!draft.id) throw new Error("Microsoft did not return a reply draft ID. Email was not sent.");
    const draftUrl = `${GRAPH_BASE}/${mailbox}/messages/${encodeURIComponent(draft.id)}`;
    let dispatchStarted = false;
    try {
      const patch = await fetch(draftUrl, {
        method: "PATCH", headers, body: JSON.stringify({
          subject: caseId ? canonicalCaseSubject(input.subject, caseId) : input.subject,
          body: { contentType: input.bodyHtml ? "HTML" : "Text", content: input.bodyHtml ?? input.body },
          toRecipients: graphRecipients(input.toEmail),
          ccRecipients: graphRecipients(input.cc ?? ""),
          bccRecipients: graphRecipients(input.bcc ?? ""),
        }),
      });
      if (!patch.ok) throw new GraphMailSendError(patch.status, (await patch.text()).slice(0, 200));
      await attachWorkspaceFiles(fileAttachments, token, mailbox, draft.id);
      await beforeDispatch?.();
      dispatchStarted = true;
      const sent = await fetch(`${draftUrl}/send`, { method: "POST", headers });
      if (!sent.ok) throw new GraphMailSendError(sent.status, (await sent.text()).slice(0, 200));
    } catch (err) {
      if (dispatchStarted) {
        if (!(err instanceof GraphMailSendError) || err.status >= 500) throw new Error("Microsoft did not confirm delivery. Check Sent Items before retrying; the email may have been sent.", { cause: err });
        throw err;
      }
      try { await fetch(draftUrl, { method: "DELETE", headers }); }
      catch (cleanupError) { logger.warn({ err: cleanupError }, "Unsent inbox reply draft cleanup failed"); }
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), { emailNotSent: true });
    }
    return {};
  }
  try { await beforeDispatch?.(); }
  catch (error) { throw Object.assign(error instanceof Error ? error : new Error(String(error)), { emailNotSent: true }); }
  const response = await fetch(`${GRAPH_BASE}/${mailbox}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        subject: input.subject,
        ...(graphAttachments.length ? { attachments: graphAttachments } : {}),
        body: { contentType: input.bodyHtml ? "HTML" : "Text", content: input.bodyHtml ?? input.body },
        toRecipients: graphRecipients(input.toEmail),
        ...(input.cc ? { ccRecipients: graphRecipients(input.cc) } : {}),
        ...(input.bcc ? { bccRecipients: graphRecipients(input.bcc) } : {}),
      },
      saveToSentItems: true,
    }),
  });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 200);
    throw new GraphMailSendError(response.status, body);
  }
  return {};
}

class GraphMailSendError extends Error {
  constructor(
    readonly status: number,
    readonly graphResponse: string,
  ) {
    super(`Microsoft could not send this email (${status})`);
  }
}

function sendGraphMailError(
  res: Response,
  error: GraphMailSendError,
  mode: MailboxMode,
): void {
  if (error.status === 403 && mode === "support") {
    res.status(503).json({
      code: "support_mail_send_permission_required",
      error: "The support mailbox is not authorized to send email. Ask a Microsoft 365 administrator to grant this TechDesk app Mail.Send application permission and access to the configured support mailbox.",
    });
    return;
  }
  if (error.status === 403 && mode === "personal") {
    res.status(403).json({
      code: "personal_mail_send_permission_required",
      error: "Your Microsoft connection does not have permission to send email. Reconnect your Microsoft account and try again.",
    });
    return;
  }
  res.status(503).json({
    code: "microsoft_mail_send_failed",
    error: `Microsoft could not send this email (${error.status}). Try again later.`,
  });
}

async function getGraphRouting(
  token: string,
  mailbox: "me" | string,
  messageId: string,
) {
  const owner = mailbox === "me" ? "me" : `users/${encodeURIComponent(mailbox)}`;
  const response = await fetch(
    `${GRAPH_BASE}/${owner}/messages/${encodeURIComponent(messageId)}?$select=toRecipients,ccRecipients`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!response.ok) throw new Error(`Microsoft could not load message recipients (${response.status})`);
  const payload = await response.json() as Record<string, unknown>;
  const readRecipients = (key: "toRecipients" | "ccRecipients") => {
    const values = payload[key];
    if (!Array.isArray(values)) return [];
    return values.flatMap(value => {
      const details = (value as Record<string, unknown>)["emailAddress"] as Record<string, unknown> | undefined;
      const address = typeof details?.["address"] === "string" ? details["address"] : "";
      return address ? [{ address, ...(typeof details?.["name"] === "string" ? { name: details["name"] } : {}) }] : [];
    });
  };
  return { toRecipients: readRecipients("toRecipients"), ccRecipients: readRecipients("ccRecipients") };
}

function sendPersonalMailboxError(res: Response, err: unknown) {
  if (err instanceof PersonalMailboxError) {
    const status = err.code === "mailbox_unavailable" ? 503 : 409;
    res.status(status).json({ error: err.message, code: err.code });
    return;
  }
  throw err;
}

async function getVerifiedPersonalMailbox(agentId: string) {
  const mailbox = await getPersonalMailboxConnection(agentId);
  await verifyPersonalMailboxAccess(mailbox.accessToken);
  return mailbox;
}

type GraphAttachment = {
  id: string;
  name: string;
  sizeBytes?: number;
  contentType?: string;
  isInline?: boolean;
};

function attachmentBaseUrl(mailbox: string | null, messageId: string): string {
  const messagePath = `/messages/${encodeURIComponent(messageId)}/attachments`;
  return mailbox
    ? `${GRAPH_BASE}/users/${encodeURIComponent(mailbox)}${messagePath}`
    : `${GRAPH_BASE}/me${messagePath}`;
}

async function listGraphAttachments(
  token: string,
  mailbox: string | null,
  messageId: string,
): Promise<GraphAttachment[]> {
  const url = `${attachmentBaseUrl(mailbox, messageId)}?$select=id,name,size,contentType,isInline`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Graph attachment list failed: ${response.status}`);
  const payload = (await response.json()) as { value?: Array<Record<string, unknown>> };
  return (payload.value ?? [])
    .filter(attachment => typeof attachment["id"] === "string" && typeof attachment["name"] === "string")
    .map(attachment => ({
      id: String(attachment["id"]),
      name: String(attachment["name"]),
      ...(typeof attachment["size"] === "number" ? { sizeBytes: attachment["size"] } : {}),
      ...(typeof attachment["contentType"] === "string" ? { contentType: attachment["contentType"] } : {}),
      ...(typeof attachment["isInline"] === "boolean" ? { isInline: attachment["isInline"] } : {}),
    }));
}

async function proxyGraphAttachment(
  res: Response,
  token: string,
  mailbox: string | null,
  messageId: string,
  attachmentId: string,
) {
  const baseUrl = `${attachmentBaseUrl(mailbox, messageId)}/${encodeURIComponent(attachmentId)}`;
  const metadataResponse = await fetch(baseUrl, { headers: { Authorization: `Bearer ${token}` } });
  if (!metadataResponse.ok) {
    res.status(metadataResponse.status === 404 ? 404 : 503).json({ error: "Attachment not found" });
    return;
  }

  const metadata = (await metadataResponse.json()) as {
    name?: string;
    contentType?: string;
    contentBytes?: string;
  };
  let content: Buffer;
  let contentType = metadata.contentType ?? "application/octet-stream";

  if (metadata.contentBytes) {
    content = Buffer.from(metadata.contentBytes, "base64");
  } else {
    const valueResponse = await fetch(`${baseUrl}/$value`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!valueResponse.ok) {
      res.status(503).json({ error: "Attachment content unavailable" });
      return;
    }
    content = Buffer.from(await valueResponse.arrayBuffer());
    contentType = valueResponse.headers.get("content-type") ?? contentType;
  }

  const safeName = (metadata.name ?? "attachment").replace(/[^\w.\- ()]/g, "_");
  res.setHeader("Content-Type", contentType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Disposition",
    `${canRenderAttachmentInline(contentType) ? "inline" : "attachment"}; filename="${safeName}"`,
  );
  res.send(content);
}

// ---------------------------------------------------------------------------
// GET /api/email-triage — list pending items
// ---------------------------------------------------------------------------

router.get("/email-triage", async (_req, res) => {
  try {
    const items = await listPendingTriageItems();
    res.json(items);
  } catch (err) {
    logger.warn({ err }, "email-triage: list failed");
    res.status(503).json({ error: "Triage queue unavailable" });
  }
});

// ---------------------------------------------------------------------------
// Personal mailbox triage — every operation is bound to req.user.id and uses
// the owner's delegated /me Graph token. No mailbox address is client input.
// ---------------------------------------------------------------------------

router.get("/personal-email-triage", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  if (!agentId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    res.json(await syncAndListPersonalTriage(agentId));
  } catch (err) {
    try {
      sendPersonalMailboxError(res, err);
    } catch {
      logger.error({ err, agentId }, "personal-email-triage: list failed");
      res.status(503).json({ error: "Could not load personal inbox", code: "mailbox_unavailable" });
    }
  }
});

/**
 * Small owner-scoped change marker used by the cockpit to notice Graph
 * notifications without downloading and reconciling the whole inbox.
 * The inbox list remains the source of truth after this marker changes.
 */
router.get("/personal-email-triage/changes", (req, res) => {
  const agentId = authenticatedAgentId(req);
  if (!agentId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  res.json({ changedAt: getLastPersonalMailboxActivity(agentId) });
});

router.get("/personal-email-triage/:id/body", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  const id = parseItemId(req.params["id"]);
  if (!agentId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (id === null) {
    res.status(400).json({ error: "id must be a number" });
    return;
  }
  try {
    const existing = await getPersonalTriageItem(agentId, id);
    if (!existing) {
      res.status(404).json({ error: "Email not found" });
      return;
    }
    const mailbox = await getVerifiedPersonalMailbox(agentId);
    const item = existing.bodyHtml ? existing : await loadPersonalTriageBody(agentId, id, mailbox.accessToken);
    if (!item) {
      res.status(404).json({ error: "Email not found" });
      return;
    }
    res.json({ bodyHtml: item.bodyHtml, bodyPreview: item.bodyPreview });
  } catch (err) {
    logger.error({ err, agentId, id }, "personal-email-triage: body fetch failed");
    res.status(503).json({ error: "Could not load email body" });
  }
});

router.get("/personal-email-triage/:id/attachments", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  const id = parseItemId(req.params["id"]);
  if (!agentId) return void res.status(401).json({ error: "Unauthorized" });
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  try {
    const item = await getPersonalTriageItem(agentId, id);
    if (!item) return void res.status(404).json({ error: "Email not found" });
    const mailbox = await getVerifiedPersonalMailbox(agentId);
    res.json({ attachments: await listGraphAttachments(mailbox.accessToken, null, item.graphMessageId) });
  } catch (err) {
    logger.error({ err, agentId, id }, "personal-email-triage: attachment list failed");
    try {
      sendPersonalMailboxError(res, err);
    } catch {
      res.status(503).json({ error: "Could not load email attachments" });
    }
  }
});

router.get("/personal-email-triage/:id/attachments/:attachmentId/view", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  const id = parseItemId(req.params["id"]);
  if (!agentId) return void res.status(401).json({ error: "Unauthorized" });
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  try {
    const item = await getPersonalTriageItem(agentId, id);
    if (!item) return void res.status(404).json({ error: "Email not found" });
    const mailbox = await getVerifiedPersonalMailbox(agentId);
    await proxyGraphAttachment(res, mailbox.accessToken, null, item.graphMessageId, req.params["attachmentId"] ?? "");
  } catch (err) {
    logger.error({ err, agentId, id }, "personal-email-triage: attachment view failed");
    res.status(503).json({ error: "Could not load attachment" });
  }
});

router.get("/personal-email-triage/:id/routing", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  const id = parseItemId(req.params["id"]);
  if (!agentId) return void res.status(401).json({ error: "Unauthorized" });
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  try {
    const item = await getPersonalTriageItem(agentId, id);
    if (!item) return void res.status(404).json({ error: "Email not found" });
    const mailbox = await getVerifiedPersonalMailbox(agentId);
    res.json(await getGraphRouting(mailbox.accessToken, "me", item.graphMessageId));
  } catch (err) {
    logger.error({ err, agentId, id }, "personal-email-triage: routing fetch failed");
    res.status(503).json({ error: "Could not load email recipients" });
  }
});

router.post("/personal-email-triage/:id/send", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  const id = parseItemId(req.params["id"]);
  const input = parseSendInput(req.body);
  if (!agentId) return void res.status(401).json({ error: "Unauthorized" });
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  if (!input) return void res.status(400).json({ error: "subject, body, and toEmail are required" });
  try {
    const item = await getPersonalTriageItem(agentId, id);
    if (!item || item.status !== "pending") return void res.status(item ? 409 : 404).json({ error: item ? "Email is no longer awaiting triage" : "Email not found" });
    const mailbox = await getVerifiedPersonalMailbox(agentId);
    const result = await sendGraphMail(mailbox.accessToken, "me", input, { mailboxEmail: mailbox.mailboxEmail, actor: agentId });
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error({ err, agentId, id }, "personal-email-triage: send failed");
    if (err instanceof EmailWorkspaceError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof GraphMailSendError) {
      return void sendGraphMailError(res, err, "personal");
    }
    res.status(503).json({ error: err instanceof Error ? err.message : "Could not send email" });
  }
});

router.post("/personal-email-triage/:id/analyze", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  const id = parseItemId(req.params["id"]);
  if (!agentId) return void res.status(401).json({ error: "Unauthorized" });
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  try {
    const mailbox = await getVerifiedPersonalMailbox(agentId);
    const item = await getPersonalTriageItem(agentId, id);
    if (!item || item.status !== "pending") {
      return void res.status(item ? 409 : 404).json({ error: item ? "Email is no longer awaiting triage" : "Email not found" });
    }
    const itemWithBody = item.bodyHtml ? item : await loadPersonalTriageBody(agentId, id, mailbox.accessToken);
    if (!itemWithBody) return void res.status(404).json({ error: "Email not found" });
    const suggestion = await analyzeInboundEmail({
      id: `personal:${agentId}:${itemWithBody.graphMessageId}`,
      subject: itemWithBody.subject,
      body: itemWithBody.bodyHtml,
      from: itemWithBody.fromName,
      fromEmail: itemWithBody.fromEmail,
      receivedAt: itemWithBody.receivedAt,
      hasAttachments: false,
      attachments: [],
    });
    res.json(publicCaseSuggestion(suggestion));
  } catch (err) {
    if (err instanceof PersonalMailboxError) return void sendPersonalMailboxError(res, err);
    logger.error({ err, agentId, id }, "personal-email-triage: analysis failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "Could not analyze email" });
  }
});

router.post("/personal-email-triage/:id/create", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  const id = parseItemId(req.params["id"]);
  if (!agentId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (id === null) {
    res.status(400).json({ error: "id must be a number" });
    return;
  }
  const reviewed = req.body === undefined || Object.keys(req.body ?? {}).length === 0
    ? undefined
    : parseInboundCaseReview(req.body);
  if (req.body !== undefined && Object.keys(req.body ?? {}).length > 0 && !reviewed) {
    res.status(400).json({ error: "Reviewed case details are invalid" });
    return;
  }

  // Confirm the token can still reach the agent's mailbox before creating a
  // CRM record. Stored tokens may remain refreshable after Mail.ReadWrite
  // consent has been revoked.
  let mailbox: Awaited<ReturnType<typeof getVerifiedPersonalMailbox>>;
  try {
    mailbox = await getVerifiedPersonalMailbox(agentId);
  } catch (err) {
    if (err instanceof PersonalMailboxError) {
      sendPersonalMailboxError(res, err);
      return;
    }
    logger.error({ err, agentId, id }, "personal-email-triage: mailbox connection check failed");
    res.status(503).json({ error: "Could not verify personal inbox access", code: "mailbox_unavailable" });
    return;
  }

  const item = await claimPersonalTriageItem(agentId, id);
  if (!item) {
    res.status(409).json({ error: "This email is already being processed or no longer available." });
    return;
  }

  try {
    const itemWithBody = item.bodyHtml ? item : await loadPersonalTriageBody(agentId, id, mailbox.accessToken);
    if (!itemWithBody) {
      await releasePersonalTriageItem(agentId, id);
      res.status(404).json({ error: "Email not found" });
      return;
    }
    const inboundMessage: InboundEmailMessage = {
      id: `personal:${agentId}:${itemWithBody.graphMessageId}`,
      subject: itemWithBody.subject,
      body: itemWithBody.bodyHtml,
      from: itemWithBody.fromName,
      fromEmail: itemWithBody.fromEmail,
      receivedAt: itemWithBody.receivedAt,
      hasAttachments: false,
      attachments: [],
    };
    const result = reviewed
      ? await processInboundEmail(inboundMessage, reviewed)
      : await processInboundEmail(inboundMessage);
    if (result.skipped || !result.caseId) {
      await releasePersonalTriageItem(agentId, id);
      res.status(422).json({ error: result.skipReason ?? "Case creation failed — please try again." });
      return;
    }

    try {
      await markPersonalMessageRead(mailbox.accessToken, item.graphMessageId);
    } catch (err) {
      logger.warn({ err, agentId, id }, "personal-email-triage: case created but read state could not be updated");
    }
    await finishPersonalTriageItem(agentId, id, "accepted", result.caseId);
    res.json({
      ok: true,
      caseId: result.caseId,
      ...(reviewed ? {
        title: reviewed.title,
        category: reviewed.category,
        owner: reviewed.owner ?? "",
        assignedTo: reviewed.assignedTo ?? "",
      } : {}),
      matchedAccount: result.matchedAccount,
      matchedContact: result.matchedContact,
      matchedAsset: result.matchedAsset,
      ...(result.contact ? { contact: result.contact } : {}),
      ...(result.asset ? { asset: result.asset } : {}),
    });
  } catch (err) {
    await releasePersonalTriageItem(agentId, id);
    logger.error({ err, agentId, id }, "personal-email-triage: create failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "Failed to create case" });
  }
});

router.post("/personal-email-triage/:id/reject", async (req, res) => {
  const agentId = authenticatedAgentId(req);
  const id = parseItemId(req.params["id"]);
  if (!agentId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (id === null) {
    res.status(400).json({ error: "id must be a number" });
    return;
  }

  let mailbox: Awaited<ReturnType<typeof getVerifiedPersonalMailbox>>;
  try {
    mailbox = await getVerifiedPersonalMailbox(agentId);
  } catch (err) {
    if (err instanceof PersonalMailboxError) {
      sendPersonalMailboxError(res, err);
      return;
    }
    logger.error({ err, agentId, id }, "personal-email-triage: mailbox connection check failed");
    res.status(503).json({ error: "Could not verify personal inbox access", code: "mailbox_unavailable" });
    return;
  }

  const item = await claimPersonalTriageItem(agentId, id);
  if (!item) {
    res.status(409).json({ error: "This email is already being processed or no longer available." });
    return;
  }
  try {
    await movePersonalMessageToDeleted(mailbox.accessToken, item.graphMessageId);
    await finishPersonalTriageItem(agentId, id, "rejected");
    res.json({ ok: true });
  } catch (err) {
    await releasePersonalTriageItem(agentId, id);
    if (err instanceof PersonalMailboxError) {
      sendPersonalMailboxError(res, err);
      return;
    }
    logger.error({ err, agentId, id }, "personal-email-triage: reject failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "Failed to reject email" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/email-triage/:id/create — promote to case
// ---------------------------------------------------------------------------

router.post("/email-triage/:id/analyze", async (req, res) => {
  const id = parseInt(req.params["id"] ?? "", 10);
  if (isNaN(id)) return void res.status(400).json({ error: "id must be a number" });
  try {
    const item = await getTriageItemById(id);
    if (!item) return void res.status(404).json({ error: "Triage item not found" });
    if (item.status !== "pending") return void res.status(409).json({ error: `Item is already ${item.status}` });
    const suggestion = await analyzeInboundEmail({
      id: item.graphMessageId,
      subject: item.subject,
      body: item.bodyHtml,
      from: item.fromName,
      fromEmail: item.fromEmail,
      receivedAt: item.receivedAt,
      hasAttachments: item.hasAttachments,
      attachments: [],
    });
    res.json(publicCaseSuggestion(suggestion));
  } catch (err) {
    logger.error({ err, id }, "email-triage: analysis failed");
    res.status(503).json({ error: err instanceof Error ? err.message : "Could not analyze email" });
  }
});

router.post("/email-triage/:id/create", async (req, res) => {
  const id = parseInt(req.params["id"] ?? "", 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "id must be a number" });
    return;
  }
  const reviewed = req.body === undefined || Object.keys(req.body ?? {}).length === 0
    ? undefined
    : parseInboundCaseReview(req.body);
  if (req.body !== undefined && Object.keys(req.body ?? {}).length > 0 && !reviewed) {
    res.status(400).json({ error: "Reviewed case details are invalid" });
    return;
  }

  try {
    const item = await getTriageItemById(id);
    if (!item) {
      res.status(404).json({ error: "Triage item not found" });
      return;
    }
    if (item.status !== "pending") {
      res.status(409).json({ error: `Item is already ${item.status}` });
      return;
    }

    // Reconstruct the InboundEmailMessage from stored fields and run the
    // full intake pipeline (parse, CRM match, AI summary, case insert).
    const msg: InboundEmailMessage = {
      id:             item.graphMessageId,
      subject:        item.subject,
      body:           item.bodyHtml,
      from:           item.fromName,
      fromEmail:      item.fromEmail,
      receivedAt:     item.receivedAt,
      hasAttachments: false,
      attachments:    [],
    };

    const result = reviewed
      ? await processInboundEmail(msg, reviewed)
      : await processInboundEmail(msg);

    if (result.skipped || !result.caseId) {
      res.status(422).json({
        error: result.skipReason ?? "Case creation failed — check CRM connectivity",
      });
      return;
    }

    await acceptTriageItem(id, result.caseId);

    logger.info(
      { triageId: id, caseId: result.caseId, account: result.matchedAccount },
      "email-triage: case created from triage item",
    );

    res.json({
      ok:             true,
      caseId:         result.caseId,
      ...(reviewed ? {
        title: reviewed.title,
        category: reviewed.category,
        owner: reviewed.owner ?? "",
        assignedTo: reviewed.assignedTo ?? "",
      } : {}),
      matchedAccount: result.matchedAccount,
      matchedContact: result.matchedContact,
      matchedAsset:   result.matchedAsset,
      ...(result.contact ? { contact: result.contact } : {}),
      ...(result.asset ? { asset: result.asset } : {}),
    });
  } catch (err) {
    logger.error({ err, id }, "email-triage: create failed");
    res.status(503).json({
      error: err instanceof Error ? err.message : "Failed to create case",
    });
  }
});

// ---------------------------------------------------------------------------
// GET /api/email-triage/:id/body — return stored HTML body for full-view modal
// ---------------------------------------------------------------------------

router.get("/email-triage/:id/body", async (req, res) => {
  const id = parseInt(req.params["id"] ?? "", 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "id must be a number" });
    return;
  }
  try {
    const item = await getTriageItemById(id);
    if (!item) {
      res.status(404).json({ error: "Triage item not found" });
      return;
    }
    res.json({ bodyHtml: item.bodyHtml ?? "", bodyPreview: item.bodyPreview });
  } catch (err) {
    logger.error({ err, id }, "email-triage: body fetch failed");
    res.status(503).json({ error: "Failed to load email body" });
  }
});

router.get("/email-triage/:id/routing", async (req, res) => {
  const id = parseItemId(req.params["id"]);
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  try {
    const item = await getTriageItemById(id);
    if (!item) return void res.status(404).json({ error: "Triage item not found" });
    const token = await getGraphToken();
    if (!token) return void res.status(503).json({ error: "Email routing is unavailable" });
    res.json(await getGraphRouting(token, getSupportMailboxEmail(), item.graphMessageId));
  } catch (err) {
    logger.error({ err, id }, "email-triage: routing fetch failed");
    res.status(503).json({ error: "Could not load email recipients" });
  }
});

router.post("/email-triage/:id/send", async (req, res) => {
  const id = parseItemId(req.params["id"]);
  const input = parseSendInput(req.body);
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  if (!input) return void res.status(400).json({ error: "subject, body, and toEmail are required" });
  try {
    const item = await getTriageItemById(id);
    if (!item) return void res.status(404).json({ error: "Triage item not found" });
    if (item.status !== "pending") return void res.status(409).json({ error: `Item is already ${item.status}` });
    const token = await getGraphToken();
    if (!token) return void res.status(503).json({ error: "Email sending is unavailable" });
    const result = await sendGraphMail(token, getSupportMailboxEmail(), input,
      { mailboxEmail: getSupportMailboxEmail(), actor: authenticatedAgentId(req) ?? "support-mailbox" });
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error({ err, id }, "email-triage: send failed");
    if (err instanceof EmailWorkspaceError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof GraphMailSendError) {
      return void sendGraphMailError(res, err, "support");
    }
    res.status(503).json({ error: err instanceof Error ? err.message : "Could not send email" });
  }
});

router.get("/email-triage/:id/attachments", async (req, res) => {
  const id = parseItemId(req.params["id"]);
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  try {
    const item = await getTriageItemById(id);
    if (!item) return void res.status(404).json({ error: "Triage item not found" });
    const token = await getGraphToken();
    if (!token) return void res.status(503).json({ error: "Email attachments are unavailable" });
    res.json({ attachments: await listGraphAttachments(token, getSupportMailboxEmail(), item.graphMessageId) });
  } catch (err) {
    logger.error({ err, id }, "email-triage: attachment list failed");
    res.status(503).json({ error: "Could not load email attachments" });
  }
});

router.get("/email-triage/:id/attachments/:attachmentId/view", async (req, res) => {
  const id = parseItemId(req.params["id"]);
  if (id === null) return void res.status(400).json({ error: "id must be a number" });
  try {
    const item = await getTriageItemById(id);
    if (!item) return void res.status(404).json({ error: "Triage item not found" });
    const token = await getGraphToken();
    if (!token) return void res.status(503).json({ error: "Email attachments are unavailable" });
    await proxyGraphAttachment(res, token, getSupportMailboxEmail(), item.graphMessageId, req.params["attachmentId"] ?? "");
  } catch (err) {
    logger.error({ err, id }, "email-triage: attachment view failed");
    res.status(503).json({ error: "Could not load attachment" });
  }
});

// ---------------------------------------------------------------------------
// POST /api/email-triage/:id/reject — move to Deleted Items, no case created
// ---------------------------------------------------------------------------

router.post("/email-triage/:id/reject", async (req, res) => {
  const id = parseInt(req.params["id"] ?? "", 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "id must be a number" });
    return;
  }

  try {
    const item = await getTriageItemById(id);
    if (!item) {
      res.status(404).json({ error: "Triage item not found" });
      return;
    }
    if (item.status !== "pending") {
      res.status(409).json({ error: `Item is already ${item.status}` });
      return;
    }

    await rejectTriageItem(id, item.graphMessageId);
    // Add to in-memory dedup so a restart doesn't re-queue this message
    markEmailProcessed(item.graphMessageId);

    logger.info(
      { triageId: id, graphMessageId: item.graphMessageId },
      "email-triage: item rejected — email moved to Deleted Items",
    );

    res.json({ ok: true });
  } catch (err) {
    logger.error({ err, id }, "email-triage: reject failed");
    res.status(503).json({
      error: err instanceof Error ? err.message : "Failed to reject item",
    });
  }
});

export default router;
