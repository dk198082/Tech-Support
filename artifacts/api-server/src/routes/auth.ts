import {
  GetCurrentAuthUserResponse,
  LogoutMobileSessionResponse,
} from '@workspace/api-zod';
import { Router, type IRouter, type Request, type Response } from 'express';
import * as oidc from 'openid-client';
import { logger } from '../lib/logger';

import {
  clearSession,
  deleteSession,
  ENTRA_CLIENT_ID,
  getCanonicalAppOrigin,
  getEntraOidcConfig,
  getSafeReturnPath,
  getSession,
  getSessionId,
} from '../lib/auth';

const router: IRouter = Router();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getErrorStatus(
  value: Record<string, unknown>,
): number | string | undefined {
  if (typeof value.status === 'number' || typeof value.status === 'string') {
    return value.status;
  }
  if (
    typeof value.statusCode === 'number' ||
    typeof value.statusCode === 'string'
  ) {
    return value.statusCode;
  }
  return undefined;
}

function getSafeErrorMetadata(error: unknown) {
  if (!isRecord(error)) {
    return { errorName: typeof error };
  }

  const errorStatus = getErrorStatus(error);
  const causeStatus = isRecord(error.cause)
    ? getErrorStatus(error.cause)
    : undefined;

  return {
    errorName: error instanceof Error ? error.name : 'Error',
    errorStatus: errorStatus ?? causeStatus,
  };
}

router.get('/auth/user', (req: Request, res: Response) => {
  res.json(
    GetCurrentAuthUserResponse.parse({
      user: req.isAuthenticated() ? req.user : null,
    }),
  );
});

router.get('/login', (_req: Request, res: Response) => {
  res.status(410).send('Replit sign-in is disabled. Sign in with Microsoft Entra.');
});

router.get('/callback', (_req: Request, res: Response) => {
  res.status(410).send('Replit sign-in is disabled. Sign in with Microsoft Entra.');
});

router.get('/logout', async (req: Request, res: Response) => {
  const returnTo = getSafeReturnPath(req.query.returnTo);
  const sid = getSessionId(req);
  const session = sid ? await getSession(sid) : null;
  await clearSession(res, sid);
  const origin = getCanonicalAppOrigin();
  if (!origin) {
    res.redirect(returnTo);
    return;
  }
  const postLogoutRedirectUrl = new URL(returnTo, `${origin}/`).href;

  if (session?.provider === "entra") {
    try {
      const config = await getEntraOidcConfig();
      const endSessionUrl = oidc.buildEndSessionUrl(config, {
        client_id: ENTRA_CLIENT_ID,
        post_logout_redirect_uri: postLogoutRedirectUrl,
      });
      res.redirect(endSessionUrl.href);
    } catch (error) {
      logger.warn({ ...getSafeErrorMetadata(error) }, "Azure Entra logout redirect unavailable");
      res.redirect(returnTo);
    }
    return;
  }

  res.redirect(returnTo);
});

router.post(
  '/mobile-auth/token-exchange',
  (_req: Request, res: Response) => {
    res.status(410).json({ error: 'Replit mobile sign-in is disabled. Sign in with Microsoft Entra.' });
  },
);

router.post('/mobile-auth/logout', async (req: Request, res: Response) => {
  const sid = getSessionId(req);
  if (sid) {
    await deleteSession(sid);
  }
  res.json(LogoutMobileSessionResponse.parse({ success: true }));
});

export default router;
