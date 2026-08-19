import type { gmail_v1 } from 'googleapis';
import { describe, gmailClient } from './google.js';
import {
  buildRawMessage,
  emailAddressOf,
  extractBody,
  header,
  stripQuotedText,
} from './mime.js';
import { getAccount, listAccounts } from './repo/accounts.js';
import { getCampaign } from './repo/campaigns.js';
import * as emailsRepo from './repo/emails.js';
import type { SentEmail } from './types.js';

export const DEFAULT_AUTO_REPLY = 'Thanks, we received your reply.';

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/**
 * Sends one already-queued row through Gmail and records the result.
 * Never throws — a failure is written to the row as `send_status = 'failed'`
 * so one bad address can't abort a whole campaign.
 */
export async function deliver(
  gmail: gmail_v1.Gmail,
  fromAddress: string,
  email: SentEmail,
): Promise<boolean> {
  try {
    const raw = buildRawMessage({
      to: email.to,
      from: fromAddress,
      subject: email.subject,
      body: email.body,
    });

    const { data } = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw },
    });

    if (!data.id || !data.threadId) {
      throw new Error('Gmail accepted the message but returned no message/thread id.');
    }

    await emailsRepo.markSent(email.id, { messageId: data.id, threadId: data.threadId });
    console.log(`[send] to=${email.to} messageId=${data.id} threadId=${data.threadId}`);
    return true;
  } catch (err) {
    const reason = describe(err);
    await emailsRepo.markFailed(email.id, reason);
    console.error(`[send] FAILED to=${email.to}: ${reason}`);
    return false;
  }
}

/** One-off send from the Compose screen. */
export async function sendSingle(
  userId: string,
  input: { to: string; subject: string; body: string; toName?: string | null },
): Promise<SentEmail> {
  const account = await getAccount(userId);
  if (!account) throw new Error('No Gmail account is connected.');

  const [queued] = await emailsRepo.queueEmails([
    {
      userId,
      campaignId: null,
      to: input.to,
      toName: input.toName ?? null,
      subject: input.subject,
      body: input.body,
    },
  ]);

  const gmail = await gmailClient(userId);
  await deliver(gmail, account.email, queued);

  const saved = await emailsRepo.getEmail(queued.id);
  if (saved?.sendStatus === 'failed') {
    throw new Error(saved.sendError ?? 'Gmail rejected the message.');
  }
  return saved!;
}

// ---------------------------------------------------------------------------
// Reply detection
// ---------------------------------------------------------------------------

export interface CheckResult {
  checkedThreads: number;
  newReplies: number;
  autoRepliesSent: number;
  errors: string[];
}

const emptyResult = (): CheckResult => ({
  checkedThreads: 0,
  newReplies: 0,
  autoRepliesSent: 0,
  errors: [],
});

/** One in-flight check per user, so the poller and the manual button can't overlap. */
const inFlight = new Map<string, Promise<CheckResult>>();

export function checkUserThreads(
  userId: string,
  trigger: 'poll' | 'manual',
): Promise<CheckResult> {
  const existing = inFlight.get(userId);
  if (existing) return existing;

  const run = runCheck(userId, trigger).finally(() => inFlight.delete(userId));
  inFlight.set(userId, run);
  return run;
}

/** Sweeps every linked mailbox — what the background poller calls. */
export async function checkAllUsers(): Promise<void> {
  for (const account of await listAccounts()) {
    try {
      await checkUserThreads(account.userId, 'poll');
    } catch (err) {
      console.error(`[poll] user ${account.userId} failed: ${describe(err)}`);
    }
  }
}

async function runCheck(userId: string, trigger: 'poll' | 'manual'): Promise<CheckResult> {
  const result = emptyResult();

  const account = await getAccount(userId);
  if (!account) return result;

  const tracked = await emailsRepo.listTrackedEmails(userId);
  if (tracked.length === 0) return result;

  const gmail = await gmailClient(userId);

  for (const email of tracked) {
    try {
      const found = await checkThread(gmail, account.email, email);
      result.checkedThreads += 1;
      result.newReplies += found.newReplies;
      result.autoRepliesSent += found.autoRepliesSent;
    } catch (err) {
      const message = `thread ${email.threadId}: ${describe(err)}`;
      result.errors.push(message);
      console.error(`[check:${trigger}] ${message}`);
    }
  }

  if (result.newReplies > 0 || trigger === 'manual') {
    console.log(
      `[check:${trigger}] user=${account.email} threads=${result.checkedThreads} ` +
        `newReplies=${result.newReplies} autoReplies=${result.autoRepliesSent}`,
    );
  }
  return result;
}

/** Exported so it can be driven directly against a stubbed Gmail client in tests. */
export async function checkThread(
  gmail: gmail_v1.Gmail,
  accountEmail: string,
  email: SentEmail,
): Promise<{ newReplies: number; autoRepliesSent: number }> {
  const { data: thread } = await gmail.users.threads.get({
    userId: 'me',
    id: email.threadId!,
    format: 'full',
  });

  await emailsRepo.touchChecked(email.id);

  let newReplies = 0;

  // --- pass 1: record every inbound message we haven't already claimed ------
  for (const message of thread.messages ?? []) {
    if (!message.id || isOurs(email, message)) continue;

    const fullBody = extractBody(message);
    const from = header(message, 'From');

    // The atomic claim: replies.message_id is the PRIMARY KEY, so exactly one
    // caller can ever insert a given Gmail message id. Anyone else gets
    // undefined back and moves on.
    const claimed = await emailsRepo.claimReply({
      emailId: email.id,
      messageId: message.id,
      from,
      subject: header(message, 'Subject'),
      body: stripQuotedText(fullBody) || fullBody,
      snippet: (message.snippet ?? '').trim(),
      receivedAt: message.internalDate
        ? new Date(Number(message.internalDate)).toISOString()
        : new Date().toISOString(),
      rfcMessageId: header(message, 'Message-ID'),
      rfcReferences: header(message, 'References'),
    });

    if (!claimed) continue; // already processed by an earlier check

    newReplies += 1;
    await emailsRepo.markReplied(email.id);
    console.log(
      `[reply] threadId=${email.threadId} messageId=${message.id} from=${from} ` +
        `subject="${claimed.subject}" snippet="${claimed.snippet.slice(0, 120)}"`,
    );
  }

  // --- pass 2: at most one automatic acknowledgement per thread -------------
  const autoRepliesSent = await maybeAutoReply(gmail, accountEmail, email);

  return { newReplies, autoRepliesSent };
}

/**
 * Sends the thread's single automatic reply, if one is due and not yet claimed.
 * Kept separate from reply recording so that a *failed* send can be retried on
 * the next poll without the reply itself being re-processed.
 */
async function maybeAutoReply(
  gmail: gmail_v1.Gmail,
  accountEmail: string,
  email: SentEmail,
): Promise<number> {
  // Fast path: this thread was acknowledged on an earlier pass.
  if (email.autoReplyClaimed) return 0;

  const latest = await emailsRepo.getLatestReply(email.id);
  if (!latest) return 0;

  let body = DEFAULT_AUTO_REPLY;
  if (email.campaignId) {
    const campaign = await getCampaign(email.userId, email.campaignId);
    if (campaign && !campaign.autoReplyEnabled) return 0;
    if (campaign?.autoReplyBody) body = campaign.autoReplyBody;
  }

  // Compare-and-set: only the first caller flips the flag and gets `true`.
  if (!(await emailsRepo.claimAutoReply(email.id))) return 0;

  try {
    const subject = /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject}`;
    const references = [latest.rfcReferences, latest.rfcMessageId]
      .filter(Boolean)
      .join(' ')
      .trim();

    const raw = buildRawMessage({
      to: emailAddressOf(latest.from),
      from: accountEmail,
      subject,
      body,
      inReplyTo: latest.rfcMessageId || null,
      references: references || null,
    });

    const { data } = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw, threadId: email.threadId! },
    });
    if (!data.id) throw new Error('Gmail returned no message id for the auto-reply.');

    await emailsRepo.recordAutoReply({
      emailId: email.id,
      replyMessageId: latest.messageId,
      autoReplyMessageId: data.id,
    });
    console.log(
      `[auto-reply] sent messageId=${data.id} threadId=${email.threadId} to=${emailAddressOf(latest.from)}`,
    );
    return 1;
  } catch (err) {
    // Release the claim so the next poll can try again. The reply itself stays
    // recorded, so this retries the send without re-reporting the reply.
    await emailsRepo.releaseAutoReply(email.id);
    console.error(`[auto-reply] FAILED for threadId=${email.threadId}: ${describe(err)}`);
    return 0;
  }
}

/** A thread message is "ours" if we sent it. */
function isOurs(email: SentEmail, message: gmail_v1.Schema$Message): boolean {
  if (email.ourMessageIds.includes(message.id!)) return true;

  // Anything sitting only in SENT (never delivered to this mailbox's inbox) was
  // written by the connected account — e.g. a manual reply from the Gmail UI.
  const labels = message.labelIds ?? [];
  return labels.includes('SENT') && !labels.includes('INBOX');
}
