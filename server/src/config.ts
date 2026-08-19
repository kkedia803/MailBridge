import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** server/ (works from both src/ under tsx and dist/ after a build) */
export const SERVER_ROOT = path.resolve(here, '..');
export const DATA_DIR = path.join(SERVER_ROOT, 'data');
export const KEY_FILE = path.join(DATA_DIR, 'encryption.key');

function required(name: string, hint: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(
      `\n[config] Missing required env var ${name}.\n` +
        `          ${hint}\n` +
        '          Copy server/.env.example to server/.env and fill it in.\n',
    );
    process.exit(1);
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  clientUrl: process.env.CLIENT_URL ?? 'http://localhost:5173',

  /** Neon Postgres connection string. */
  databaseUrl: required(
    'DATABASE_URL',
    'Paste your Neon connection string (the pooled one ending in -pooler).',
  ),

  /** Signs the session cookie. Rotating it logs everyone out. */
  sessionSecret: required(
    'SESSION_SECRET',
    'Any long random string: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
  ),

  google: {
    clientId: required('GOOGLE_CLIENT_ID', 'From Google Cloud Console -> Credentials.'),
    clientSecret: required('GOOGLE_CLIENT_SECRET', 'From Google Cloud Console -> Credentials.'),
    redirectUri:
      process.env.GOOGLE_REDIRECT_URI ??
      `http://localhost:${process.env.PORT ?? 4000}/api/auth/google/callback`,
  },

  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS ?? 15_000),
  /** Pause between bulk sends, to stay clear of Gmail's rate limits. */
  bulkSendDelayMs: Number(process.env.BULK_SEND_DELAY_MS ?? 400),
  /** Hard cap on rows accepted from one spreadsheet. */
  maxRecipients: Number(process.env.MAX_RECIPIENTS ?? 500),

  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY?.trim() || null,
  isProduction: process.env.NODE_ENV === 'production',
};

/** The exact scope set this app requests. */
export const SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
];
