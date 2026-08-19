import crypto from 'node:crypto';
import { one, query } from '../db.js';
import type { Reply, SentEmail } from '../types.js';

interface EmailRow {
  id: string;
  user_id: string;
  campaign_id: string | null;
  to_address: string;
  to_name: string | null;
  subject: string;
  body: string;
  send_status: SentEmail['sendStatus'];
  send_error: string | null;
  reply_status: SentEmail['replyStatus'];
  message_id: string | null;
  thread_id: string | null;
  auto_reply_claimed: boolean;
  our_message_ids: string[];
  created_at: Date;
  sent_at: Date | null;
  last_checked_at: Date | null;
}

interface ReplyRow {
  message_id: string;
  email_id: string;
  from_address: string;
  subject: string;
  body: string;
  snippet: string;
  received_at: Date;
  detected_at: Date;
  rfc_message_id: string | null;
  rfc_references: string | null;
  auto_reply_message_id: string | null;
}

const toReply = (r: ReplyRow): Reply => ({
  messageId: r.message_id,
  from: r.from_address,
  subject: r.subject,
  body: r.body,
  snippet: r.snippet,
  receivedAt: r.received_at.toISOString(),
  detectedAt: r.detected_at.toISOString(),
  autoReplyMessageId: r.auto_reply_message_id,
});

const toEmail = (r: EmailRow, replies: Reply[] = []): SentEmail => ({
  id: r.id,
  userId: r.user_id,
  campaignId: r.campaign_id,
  to: r.to_address,
  toName: r.to_name,
  subject: r.subject,
  body: r.body,
  sendStatus: r.send_status,
  sendError: r.send_error,
  replyStatus: r.reply_status,
  messageId: r.message_id,
  threadId: r.thread_id,
  autoReplyClaimed: r.auto_reply_claimed,
  ourMessageIds: r.our_message_ids ?? [],
  createdAt: r.created_at.toISOString(),
  sentAt: r.sent_at ? r.sent_at.toISOString() : null,
  lastCheckedAt: r.last_checked_at ? r.last_checked_at.toISOString() : null,
  replies,
});

/** Attaches replies to a batch of email rows in one extra query. */
async function withReplies(rows: EmailRow[]): Promise<SentEmail[]> {
  if (rows.length === 0) return [];
  const { rows: replyRows } = await query<ReplyRow>(
    'SELECT * FROM replies WHERE email_id = ANY($1::uuid[]) ORDER BY received_at ASC',
    [rows.map((r) => r.id)],
  );
  const byEmail = new Map<string, Reply[]>();
  for (const r of replyRows) {
    const list = byEmail.get(r.email_id) ?? [];
    list.push(toReply(r));
    byEmail.set(r.email_id, list);
  }
  return rows.map((r) => toEmail(r, byEmail.get(r.id) ?? []));
}

// --- reads ------------------------------------------------------------------

export async function listEmails(userId: string, limit = 200): Promise<SentEmail[]> {
  const { rows } = await query<EmailRow>(
    'SELECT * FROM emails WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
    [userId, limit],
  );
  return withReplies(rows);
}

export async function listEmailsByCampaign(
  userId: string,
  campaignId: string,
): Promise<SentEmail[]> {
  const { rows } = await query<EmailRow>(
    'SELECT * FROM emails WHERE user_id = $1 AND campaign_id = $2 ORDER BY created_at ASC',
    [userId, campaignId],
  );
  return withReplies(rows);
}

/** Sent messages with a live thread — what the reply poller scans. */
export async function listTrackedEmails(userId: string): Promise<SentEmail[]> {
  const { rows } = await query<EmailRow>(
    `SELECT * FROM emails
     WHERE user_id = $1 AND thread_id IS NOT NULL AND send_status = 'sent'
     ORDER BY created_at DESC`,
    [userId],
  );
  return withReplies(rows);
}

export async function getEmail(id: string): Promise<SentEmail | undefined> {
  const row = await one<EmailRow>('SELECT * FROM emails WHERE id = $1', [id]);
  if (!row) return undefined;
  return (await withReplies([row]))[0];
}

/** Recipients of a campaign still waiting to go out (also used to resume after a restart). */
export async function listQueuedForCampaign(campaignId: string): Promise<SentEmail[]> {
  const { rows } = await query<EmailRow>(
    "SELECT * FROM emails WHERE campaign_id = $1 AND send_status = 'queued' ORDER BY created_at ASC",
    [campaignId],
  );
  return rows.map((r) => toEmail(r));
}

// --- writes -----------------------------------------------------------------

export interface NewEmail {
  userId: string;
  campaignId: string | null;
  to: string;
  toName: string | null;
  subject: string;
  body: string;
}

/** Bulk-inserts recipients in `queued` state. Returns them in insertion order. */
export async function queueEmails(items: NewEmail[]): Promise<SentEmail[]> {
  if (items.length === 0) return [];

  const values: unknown[] = [];
  const tuples = items.map((item, i) => {
    const base = i * 7;
    values.push(
      crypto.randomUUID(),
      item.userId,
      item.campaignId,
      item.to,
      item.toName,
      item.subject,
      item.body,
    );
    return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`;
  });

  const { rows } = await query<EmailRow>(
    `INSERT INTO emails (id, user_id, campaign_id, to_address, to_name, subject, body)
     VALUES ${tuples.join(', ')}
     RETURNING *`,
    values,
  );
  return rows.map((r) => toEmail(r));
}

export async function markSent(
  id: string,
  gmail: { messageId: string; threadId: string },
): Promise<void> {
  await query(
    `UPDATE emails
     SET send_status = 'sent', send_error = NULL, message_id = $2, thread_id = $3,
         our_message_ids = ARRAY[$2]::text[], sent_at = now()
     WHERE id = $1`,
    [id, gmail.messageId, gmail.threadId],
  );
}

export async function markFailed(id: string, error: string): Promise<void> {
  await query("UPDATE emails SET send_status = 'failed', send_error = $2 WHERE id = $1", [
    id,
    error.slice(0, 500),
  ]);
}

export async function touchChecked(id: string): Promise<void> {
  await query('UPDATE emails SET last_checked_at = now() WHERE id = $1', [id]);
}

/**
 * Atomically claim an inbound Gmail message as a not-yet-processed reply.
 *
 * `replies.message_id` is the PRIMARY KEY, so ON CONFLICT DO NOTHING makes this
 * a true compare-and-set: exactly one caller gets a row back, everyone else
 * gets undefined. This is what guarantees a reply is never processed twice,
 * even across concurrent checks or multiple server processes.
 */
export async function claimReply(input: {
  emailId: string;
  messageId: string;
  from: string;
  subject: string;
  body: string;
  snippet: string;
  receivedAt: string;
  rfcMessageId: string;
  rfcReferences: string;
}): Promise<Reply | undefined> {
  const row = await one<ReplyRow>(
    `INSERT INTO replies
       (message_id, email_id, from_address, subject, body, snippet, received_at,
        detected_at, rfc_message_id, rfc_references)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8, $9)
     ON CONFLICT (message_id) DO NOTHING
     RETURNING *`,
    [
      input.messageId,
      input.emailId,
      input.from,
      input.subject,
      input.body,
      input.snippet,
      input.receivedAt,
      input.rfcMessageId,
      input.rfcReferences,
    ],
  );
  return row && toReply(row);
}

/** The newest reply on a thread, with the raw headers needed to thread a response. */
export interface ThreadableReply extends Reply {
  rfcMessageId: string;
  rfcReferences: string;
}

export async function getLatestReply(emailId: string): Promise<ThreadableReply | undefined> {
  const row = await one<ReplyRow>(
    'SELECT * FROM replies WHERE email_id = $1 ORDER BY received_at DESC LIMIT 1',
    [emailId],
  );
  if (!row) return undefined;
  return {
    ...toReply(row),
    rfcMessageId: row.rfc_message_id ?? '',
    rfcReferences: row.rfc_references ?? '',
  };
}

export async function markReplied(emailId: string): Promise<void> {
  await query("UPDATE emails SET reply_status = 'replied' WHERE id = $1", [emailId]);
}

/**
 * Atomically claim the right to send this thread's one automatic reply.
 * The `AND auto_reply_claimed = false` predicate means only the first caller
 * gets a row back; every later caller gets nothing and must not send.
 */
export async function claimAutoReply(emailId: string): Promise<boolean> {
  const row = await one(
    `UPDATE emails SET auto_reply_claimed = true
     WHERE id = $1 AND auto_reply_claimed = false
     RETURNING id`,
    [emailId],
  );
  return Boolean(row);
}

/** Releases the claim so a failed auto-reply can be retried on the next poll. */
export async function releaseAutoReply(emailId: string): Promise<void> {
  await query('UPDATE emails SET auto_reply_claimed = false WHERE id = $1', [emailId]);
}

export async function recordAutoReply(input: {
  emailId: string;
  replyMessageId: string;
  autoReplyMessageId: string;
}): Promise<void> {
  await query('UPDATE replies SET auto_reply_message_id = $2 WHERE message_id = $1', [
    input.replyMessageId,
    input.autoReplyMessageId,
  ]);
  await query(
    'UPDATE emails SET our_message_ids = array_append(our_message_ids, $2) WHERE id = $1',
    [input.emailId, input.autoReplyMessageId],
  );
}
