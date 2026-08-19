import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { resumeInterruptedCampaigns } from './campaignService.js';
import { config } from './config.js';
import { closeDb, initSchema } from './db.js';
import { startPoller } from './poller.js';
import { authRouter } from './routes/auth.js';
import { campaignsRouter } from './routes/campaigns.js';
import { emailsRouter } from './routes/emails.js';
import { usersRouter } from './routes/users.js';
import { attachUser } from './session.js';

const app = express();

app.use(cors({ origin: config.clientUrl, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser(config.sessionSecret));
app.use(attachUser);

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/users', usersRouter);
app.use('/api/auth', authRouter);
app.use('/api/emails', emailsRouter);
app.use('/api/campaigns', campaignsRouter);

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// Multer and asyncRoute both surface failures here rather than hanging the request.
app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'That file is too large (5 MB max).' });
  }
  console.error('[server] unhandled route error:', err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

async function main() {
  await initSchema();
  await resumeInterruptedCampaigns();

  const server = app.listen(config.port, () => {
    console.log(`[server] listening on http://localhost:${config.port}`);
    console.log(`[server] OAuth redirect URI: ${config.google.redirectUri}`);
    startPoller();
  });

  const shutdown = async (signal: string) => {
    console.log(`\n[server] ${signal} received, shutting down`);
    server.close();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[server] failed to start:', err);
  process.exit(1);
});
