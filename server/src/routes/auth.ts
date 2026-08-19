import crypto from 'node:crypto';
import { Router } from 'express';
import { google } from 'googleapis';
import { config, SCOPES } from '../config.js';
import { encrypt } from '../crypto.js';
import {
  buildConsentUrl,
  createOAuthClient,
  describe,
  revokeStoredToken,
} from '../google.js';
import { clearAccount, upsertAccount } from '../repo/accounts.js';
import { asyncRoute, requireAuth } from '../session.js';

export const authRouter = Router();

/**
 * Short-lived CSRF `state` values. Each one is bound to the user who started
 * the flow, so a callback can only ever link a mailbox to the account that
 * initiated it.
 */
const pendingStates = new Map<string, { userId: string; expiresAt: number }>();
const STATE_TTL_MS = 10 * 60 * 1000;

function issueState(userId: string): string {
  const now = Date.now();
  for (const [value, entry] of pendingStates) {
    if (entry.expiresAt < now) pendingStates.delete(value);
  }
  const state = crypto.randomBytes(24).toString('hex');
  pendingStates.set(state, { userId, expiresAt: now + STATE_TTL_MS });
  return state;
}

function consumeState(state: string | undefined): string | null {
  if (!state) return null;
  const entry = pendingStates.get(state);
  pendingStates.delete(state);
  if (!entry || entry.expiresAt < Date.now()) return null;
  return entry.userId;
}

/** Step 1 — bounce the browser to Google's consent screen. */
authRouter.get('/google', requireAuth, (req, res) => {
  res.redirect(buildConsentUrl(issueState(req.user!.id)));
});

/** Step 2 — Google redirects here with ?code=... */
authRouter.get(
  '/google/callback',
  asyncRoute(async (req, res) => {
    const { code, state, error } = req.query as Record<string, string | undefined>;
    const back = (params: Record<string, string>) =>
      res.redirect(`${config.clientUrl}/?${new URLSearchParams(params).toString()}`);

    if (error) return back({ auth: 'error', reason: error });

    const userId = consumeState(state);
    if (!userId) return back({ auth: 'error', reason: 'invalid_state' });
    if (!code) return back({ auth: 'error', reason: 'missing_code' });

    try {
      const client = createOAuthClient();
      const { tokens } = await client.getToken(code);

      if (!tokens.refresh_token) return back({ auth: 'error', reason: 'no_refresh_token' });

      let email = '';
      let googleId: string | null = null;

      if (tokens.id_token) {
        const ticket = await client.verifyIdToken({
          idToken: tokens.id_token,
          audience: config.google.clientId,
        });
        const payload = ticket.getPayload();
        email = payload?.email ?? '';
        googleId = payload?.sub ?? null;
      }

      if (!email) {
        client.setCredentials(tokens);
        const { data } = await google.oauth2({ version: 'v2', auth: client }).userinfo.get();
        email = data.email ?? '';
        googleId = googleId ?? data.id ?? null;
      }

      if (!email) return back({ auth: 'error', reason: 'no_email' });

      await upsertAccount({
        userId,
        email,
        googleId,
        refreshTokenEncrypted: encrypt(tokens.refresh_token),
        scopes: tokens.scope ? tokens.scope.split(' ') : SCOPES,
      });

      console.log(`[auth] linked ${email} to user ${userId} (refresh token stored encrypted)`);
      return back({ auth: 'success' });
    } catch (err) {
      console.error('[auth] callback failed:', describe(err));
      return back({ auth: 'error', reason: 'exchange_failed' });
    }
  }),
);

/** Revoke at Google, then wipe this user's mailbox data. */
authRouter.post(
  '/disconnect',
  requireAuth,
  asyncRoute(async (req, res) => {
    const userId = req.user!.id;
    await revokeStoredToken(userId);
    await clearAccount(userId);
    console.log(`[auth] disconnected Gmail for user ${userId}; their mail data cleared`);
    res.json({ connected: false, email: null, connectedAt: null, scopes: [] });
  }),
);
