import { Router, type IRouter, type Response } from "express";
import {
  CreateTeamsThreadBody,
  CreateTeamsThreadParams,
  CreateTeamsThreadResponse,
  ListTeamsThreadMembersParams,
  ListTeamsThreadMembersResponse,
  ListTeamsThreadMessagesParams,
  ListTeamsThreadMessagesResponse,
  ListTeamsThreadsParams,
  ListTeamsThreadsResponse,
  ListTeamsMessagesParams,
  ListTeamsMessagesResponse,
  ListTeamsChatMembersParams,
  ListTeamsChatMembersResponse,
  SendTeamsMessageParams,
  SendTeamsMessageBody,
  SendTeamsMessageResponse,
  SendTeamsThreadMessageBody,
  SendTeamsThreadMessageParams,
  SendTeamsThreadMessageResponse,
} from "@workspace/api-zod";
import type { AuthUser } from "@workspace/api-zod";
import { getTeamsProvider, TeamsHistoryUnavailableError } from "../lib/teams-store";
import { getDelegatedTokenState, type DelegatedTokenState } from "../lib/microsoft-auth";

/**
 * Teams chat endpoints.
 *
 * GET  /teams/:caseId          — list messages for a case
 * GET  /teams/:caseId/members  — list current chat members
 * POST /teams/:caseId/message  — send a message to the case chat
 *
 * All endpoints delegate to the active TeamsProvider (mock or Graph). When
 * the agent has connected a Microsoft account, their delegated Graph token
 * is passed through so Teams reads/writes run as the agent — this is what
 * makes real two-way chat possible (app-only tokens cannot post to live
 * chats). Email/SharePoint continue to use the app-only token elsewhere.
 */
const router: IRouter = Router();

/** Resolve the agent's delegated-token state ("none" when not logged in). */
async function delegatedStateFor(user: AuthUser | undefined): Promise<DelegatedTokenState> {
  if (!user?.id) return { status: "none" };
  return getDelegatedTokenState(user.id);
}

const RECONNECT_MESSAGE =
  "Your Microsoft account connection has expired — please reconnect your Microsoft account to continue using Teams.";
const CONNECT_MESSAGE =
  "Connect your Microsoft account before creating or sending Teams messages.";

/**
 * Resolve the identity used for Graph chat resolution/creation.
 * When a delegated token is in play, chats must be resolved/created from the
 * agent's MICROSOFT identity (the OAuth /me email), not the Replit session
 * email — the two can differ, and Graph membership follows the token owner.
 */
function delegatedIdentity(
  delegated: DelegatedTokenState,
  user: AuthUser | undefined,
): { email?: string; name?: string; token?: string } {
  const sessionEmail = user?.email ?? undefined;
  const sessionName = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || undefined;
  if (delegated.status !== "valid") return { email: sessionEmail, name: sessionName };
  return {
    email: delegated.token.email ?? sessionEmail,
    name: delegated.token.displayName ?? sessionName,
    token: delegated.token.accessToken,
  };
}

/**
 * Graph writes must always run as the authenticated agent. Mock Teams remains
 * usable in local/test mode without requiring a Microsoft connection.
 */
function delegatedWriteIdentity(
  delegated: DelegatedTokenState,
  user: AuthUser | undefined,
): { email?: string; name?: string; token?: string } | null {
  if (delegated.status === "reconnect_required") return null;
  if (getTeamsProvider().source !== "graph") return delegatedIdentity(delegated, user);
  if (delegated.status !== "valid") return null;
  return delegatedIdentity(delegated, user);
}

function sendReadError(
  res: Response,
  err: unknown,
): void {
  const error = err instanceof TeamsHistoryUnavailableError
    ? err.message
    : "Teams history is temporarily unavailable.";
  res.status(503).json({ error });
}

router.get("/teams/:caseId", async (req, res) => {
  const { caseId } = ListTeamsMessagesParams.parse(req.params);
  const user = req.user as AuthUser | undefined;
  const delegated = await delegatedStateFor(user);
  const id = delegatedIdentity(delegated, user);
  try {
    const messages = await getTeamsProvider().listMessages(caseId, id.email, id.name, id.token);
    res.json(ListTeamsMessagesResponse.parse(messages));
  } catch (err) {
    sendReadError(res, err);
  }
});

router.get("/teams/:caseId/threads", async (req, res) => {
  const { caseId } = ListTeamsThreadsParams.parse(req.params);
  const user = req.user as AuthUser | undefined;
  const delegated = await delegatedStateFor(user);
  const id = delegatedIdentity(delegated, user);
  try {
    const threads = await getTeamsProvider().listThreads(caseId, id.email, id.name, id.token);
    res.json(ListTeamsThreadsResponse.parse(threads));
  } catch (err) {
    sendReadError(res, err);
  }
});

router.post("/teams/:caseId/threads", async (req, res) => {
  const { caseId } = CreateTeamsThreadParams.parse(req.params);
  const parsed = CreateTeamsThreadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A thread label and at least one colleague are required." });
    return;
  }
  try {
    const user = req.user as AuthUser | undefined;
    const delegated = await delegatedStateFor(user);
    const id = delegatedWriteIdentity(delegated, user);
    if (!id) {
      res.status(409).json({
        error: delegated.status === "reconnect_required" ? RECONNECT_MESSAGE : CONNECT_MESSAGE,
      });
      return;
    }
    const thread = await getTeamsProvider().createThread(
      caseId,
      parsed.data.label,
      parsed.data.recipientEmails,
      id.email,
      id.name,
      id.token,
    );
    res.json(CreateTeamsThreadResponse.parse(thread));
  } catch (err) {
    req.log.warn({ err, caseId }, "Failed to create Teams thread");
    res.status(503).json({
      error: err instanceof Error ? err.message : "Teams service unavailable",
    });
  }
});

router.get("/teams/:caseId/threads/:threadId", async (req, res) => {
  const { caseId, threadId } = ListTeamsThreadMessagesParams.parse(req.params);
  const user = req.user as AuthUser | undefined;
  const delegated = await delegatedStateFor(user);
  const id = delegatedIdentity(delegated, user);
  try {
    const messages = await getTeamsProvider().listMessages(
      caseId,
      id.email,
      id.name,
      id.token,
      threadId,
    );
    res.json(ListTeamsThreadMessagesResponse.parse(messages));
  } catch (err) {
    sendReadError(res, err);
  }
});

router.get("/teams/:caseId/threads/:threadId/members", async (req, res) => {
  const { caseId, threadId } = ListTeamsThreadMembersParams.parse(req.params);
  const user = req.user as AuthUser | undefined;
  const delegated = await delegatedStateFor(user);
  const id = delegatedIdentity(delegated, user);
  try {
    const members = await getTeamsProvider().listMembers(caseId, id.email, id.token, threadId);
    res.json(ListTeamsThreadMembersResponse.parse(members));
  } catch (err) {
    sendReadError(res, err);
  }
});

router.post("/teams/:caseId/threads/:threadId/message", async (req, res) => {
  const { caseId, threadId } = SendTeamsThreadMessageParams.parse(req.params);
  const parsed = SendTeamsThreadMessageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "body is required and must not be empty." });
    return;
  }
  try {
    const user = req.user as AuthUser | undefined;
    const delegated = await delegatedStateFor(user);
    const id = delegatedWriteIdentity(delegated, user);
    if (!id) {
      res.status(409).json({
        error: delegated.status === "reconnect_required" ? RECONNECT_MESSAGE : CONNECT_MESSAGE,
      });
      return;
    }
    const message = await getTeamsProvider().sendMessage(
      caseId,
      parsed.data.body,
      id.email,
      parsed.data.recipientEmail,
      id.name,
      id.token,
      parsed.data.recipientEmails,
      threadId,
    );
    res.json(SendTeamsThreadMessageResponse.parse(message));
  } catch (err) {
    req.log.warn({ err, caseId, threadId }, "Failed to send Teams thread message");
    res.status(503).json({
      error: err instanceof Error ? err.message : "Teams service unavailable",
    });
  }
});

router.get("/teams/:caseId/members", async (req, res) => {
  const { caseId } = ListTeamsChatMembersParams.parse(req.params);
  const user = req.user as AuthUser | undefined;
  const delegated = await delegatedStateFor(user);
  const id = delegatedIdentity(delegated, user);
  try {
    const members = await getTeamsProvider().listMembers(caseId, id.email, id.token);
    res.json(ListTeamsChatMembersResponse.parse(members));
  } catch (err) {
    sendReadError(res, err);
  }
});

router.post("/teams/:caseId/message", async (req, res) => {
  const { caseId } = SendTeamsMessageParams.parse(req.params);
  const parsed = SendTeamsMessageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "body is required and must not be empty." });
    return;
  }

  try {
    const user = req.user as AuthUser | undefined;
    const delegated = await delegatedStateFor(user);

    const id = delegatedWriteIdentity(delegated, user);
    if (!id) {
      res.status(409).json({
        error: delegated.status === "reconnect_required" ? RECONNECT_MESSAGE : CONNECT_MESSAGE,
      });
      return;
    }
    const msg = await getTeamsProvider().sendMessage(
      caseId,
      parsed.data.body,
      id.email,
      parsed.data.recipientEmail,
      id.name,
      id.token,
      parsed.data.recipientEmails,
    );
    res.json(SendTeamsMessageResponse.parse(msg));
  } catch (err) {
    req.log.warn({ err, caseId }, "Failed to send Teams message");
    res.status(503).json({
      error: err instanceof Error ? err.message : "Teams service unavailable",
    });
  }
});

export default router;
