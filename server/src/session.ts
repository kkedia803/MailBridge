import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';
import { getUser } from './repo/users.js';
import type { User } from './types.js';

/**
 * Session = a signed, httpOnly cookie holding the user id. Signing is handled
 * by cookie-parser with `config.sessionSecret`, so the value can't be forged
 * client-side. Stateless, so a server restart doesn't log anyone out.
 */

const COOKIE = 'mb_session';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export function startSession(res: Response, userId: string): void {
  res.cookie(COOKIE, userId, {
    httpOnly: true,
    signed: true,
    sameSite: 'lax',
    secure: config.isProduction,
    maxAge: MAX_AGE_MS,
    path: '/',
  });
}

export function endSession(res: Response): void {
  res.clearCookie(COOKIE, { path: '/' });
}

async function resolveUser(req: Request): Promise<User | undefined> {
  const id = req.signedCookies?.[COOKIE];
  if (typeof id !== 'string' || !id) return undefined;
  return getUser(id);
}

/** Attaches req.user when a valid session cookie is present. Never rejects. */
export async function attachUser(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    req.user = await resolveUser(req);
  } catch {
    req.user = undefined;
  }
  next();
}

/** Gate for every route that touches user data. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Not signed in.' });
    return;
  }
  next();
}

/** Wraps an async handler so a rejected promise becomes a 500 instead of a hang. */
export function asyncRoute(
  handler: (req: Request, res: Response) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };
}
