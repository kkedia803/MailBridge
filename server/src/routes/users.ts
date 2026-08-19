import { Router } from 'express';
import { getAccount } from '../repo/accounts.js';
import { createUser, emailTaken, findUserByEmail, verifyPassword } from '../repo/users.js';
import { asyncRoute, endSession, requireAuth, startSession } from '../session.js';
import type { User } from '../types.js';

export const usersRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

/** The user shape sent to the browser — never includes the password hash. */
async function publicUser(user: User) {
  const account = await getAccount(user.id);
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.createdAt,
    gmail: account
      ? { connected: true as const, email: account.email, connectedAt: account.connectedAt }
      : { connected: false as const, email: null, connectedAt: null },
  };
}

usersRouter.post(
  '/signup',
  asyncRoute(async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const name = String(req.body?.name ?? '').trim();
    const password = String(req.body?.password ?? '');

    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    if (password.length < MIN_PASSWORD) {
      return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters.` });
    }
    if (await emailTaken(email)) {
      return res.status(409).json({ error: 'An account with that email already exists.' });
    }

    const user = await createUser({ email, name, password });
    startSession(res, user.id);
    console.log(`[users] signed up ${user.email}`);
    res.status(201).json({ user: await publicUser(user) });
  }),
);

usersRouter.post(
  '/login',
  asyncRoute(async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    const user = await findUserByEmail(email);
    // Same message either way — don't reveal which addresses are registered.
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }

    startSession(res, user.id);
    res.json({ user: await publicUser(user) });
  }),
);

usersRouter.post('/logout', (_req, res) => {
  endSession(res);
  res.json({ ok: true });
});

/** Who am I? Drives the app's auth gate on load. */
usersRouter.get(
  '/me',
  asyncRoute(async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    res.json({ user: await publicUser(req.user) });
  }),
);

usersRouter.get(
  '/me/gmail',
  requireAuth,
  asyncRoute(async (req, res) => {
    const account = await getAccount(req.user!.id);
    res.json({
      connected: Boolean(account),
      email: account?.email ?? null,
      connectedAt: account?.connectedAt ?? null,
      scopes: account?.scopes ?? [],
    });
  }),
);
