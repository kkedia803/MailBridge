import pg from 'pg';
import { config } from './config.js';

/**
 * Neon Postgres access. One pool for the process; the schema is created on
 * boot with CREATE TABLE IF NOT EXISTS so there's no migration tool to run.
 */

const isLocal = /localhost|127\.0\.0\.1/.test(config.databaseUrl);

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: isLocal ? undefined : { rejectUnauthorized: true },
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
});

pool.on('error', (err) => {
  console.error('[db] idle client error:', err.message);
});

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return pool.query<T>(text, params);
}

/** First row, or undefined. */
export async function one<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  const { rows } = await query<T>(text, params);
  return rows[0];
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  name          text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- One linked Gmail mailbox per app user (user_id is the primary key).
CREATE TABLE IF NOT EXISTS gmail_accounts (
  user_id                  uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email                    text NOT NULL,
  google_id                text,
  refresh_token_encrypted  text NOT NULL,
  scopes                   text[] NOT NULL DEFAULT '{}',
  connected_at             timestamptz NOT NULL DEFAULT now()
);

-- Parsed spreadsheets, held between upload and campaign creation.
CREATE TABLE IF NOT EXISTS uploads (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename   text NOT NULL,
  columns    jsonb NOT NULL,
  rows       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS campaigns (
  id                 uuid PRIMARY KEY,
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name               text NOT NULL,
  status             text NOT NULL,
  subject_template   text NOT NULL DEFAULT '',
  body_template      text NOT NULL DEFAULT '',
  mapping            jsonb NOT NULL,
  auto_reply_enabled boolean NOT NULL DEFAULT true,
  auto_reply_body    text NOT NULL,
  total              integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz
);

CREATE TABLE IF NOT EXISTS emails (
  id                    uuid PRIMARY KEY,
  user_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_id           uuid REFERENCES campaigns(id) ON DELETE CASCADE,
  to_address            text NOT NULL,
  to_name               text,
  subject               text NOT NULL,
  body                  text NOT NULL,
  send_status           text NOT NULL DEFAULT 'queued',
  send_error            text,
  reply_status          text NOT NULL DEFAULT 'waiting_for_reply',
  message_id            text,
  thread_id             text,
  -- Claimed exactly once, by the first checker to see a reply on this thread.
  auto_reply_claimed    boolean NOT NULL DEFAULT false,
  our_message_ids       text[] NOT NULL DEFAULT '{}',
  created_at            timestamptz NOT NULL DEFAULT now(),
  sent_at               timestamptz,
  last_checked_at       timestamptz
);

-- The idempotency guard. message_id is Gmail's id for the inbound reply, and
-- it is the PRIMARY KEY: "INSERT ... ON CONFLICT DO NOTHING RETURNING" is an
-- atomic claim, so the same reply can never be processed twice — even by two
-- server processes racing each other.
CREATE TABLE IF NOT EXISTS replies (
  message_id           text PRIMARY KEY,
  email_id             uuid NOT NULL REFERENCES emails(id) ON DELETE CASCADE,
  from_address         text NOT NULL,
  subject              text NOT NULL DEFAULT '',
  body                 text NOT NULL DEFAULT '',
  snippet              text NOT NULL DEFAULT '',
  received_at          timestamptz NOT NULL DEFAULT now(),
  detected_at          timestamptz NOT NULL DEFAULT now(),
  -- RFC822 headers off the inbound mail, needed to thread our acknowledgement.
  rfc_message_id       text,
  rfc_references       text,
  auto_reply_message_id text
);

CREATE INDEX IF NOT EXISTS emails_user_created_idx  ON emails (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS emails_campaign_idx      ON emails (campaign_id);
CREATE INDEX IF NOT EXISTS emails_thread_idx        ON emails (user_id, thread_id);
CREATE INDEX IF NOT EXISTS replies_email_idx        ON replies (email_id);
CREATE INDEX IF NOT EXISTS campaigns_user_idx       ON campaigns (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS uploads_user_idx         ON uploads (user_id, created_at DESC);
`;

export async function initSchema(): Promise<void> {
  const { rows } = await query<{ now: string; db: string }>(
    'SELECT now() AS now, current_database() AS db',
  );
  await query(SCHEMA);
  console.log(`[db] connected to "${rows[0].db}" and schema is ready`);
}

export async function closeDb(): Promise<void> {
  await pool.end();
}
