import { Router } from 'express';
import { describe, NotConnectedError } from '../google.js';
import { checkUserThreads, sendSingle } from '../mailService.js';
import { getAccount } from '../repo/accounts.js';
import { listEmails } from '../repo/emails.js';
import { asyncRoute, requireAuth } from '../session.js';

export const emailsRouter = Router();
emailsRouter.use(requireAuth);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

emailsRouter.get(
  '/',
  asyncRoute(async (req, res) => {
    res.json({ emails: await listEmails(req.user!.id) });
  }),
);

emailsRouter.post(
  '/',
  asyncRoute(async (req, res) => {
    const userId = req.user!.id;
    if (!(await getAccount(userId))) {
      return res.status(409).json({ error: 'Connect a Gmail account first.' });
    }

    const to = String(req.body?.to ?? '').trim();
    const subject = String(req.body?.subject ?? '').trim();
    const body = String(req.body?.body ?? '');

    if (!EMAIL_RE.test(to)) return res.status(400).json({ error: 'A valid "to" address is required.' });
    if (!subject) return res.status(400).json({ error: '"subject" is required.' });
    if (!body.trim()) return res.status(400).json({ error: '"body" is required.' });

    try {
      res.status(201).json({ email: await sendSingle(userId, { to, subject, body }) });
    } catch (err) {
      if (err instanceof NotConnectedError) return res.status(409).json({ error: err.message });
      console.error('[send] failed:', describe(err));
      res.status(502).json({ error: `Gmail rejected the send: ${describe(err)}` });
    }
  }),
);

/** Manual "Check replies" — same code path as the background poller. */
emailsRouter.post(
  '/check',
  asyncRoute(async (req, res) => {
    const userId = req.user!.id;
    if (!(await getAccount(userId))) {
      return res.status(409).json({ error: 'Connect a Gmail account first.' });
    }
    try {
      const result = await checkUserThreads(userId, 'manual');
      res.json({ ...result, emails: await listEmails(userId) });
    } catch (err) {
      console.error('[check:manual] failed:', describe(err));
      res.status(502).json({ error: describe(err) });
    }
  }),
);
