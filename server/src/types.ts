// ---------------------------------------------------------------------------
// Users & Gmail links
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  email: string;
  name: string;
  /** scrypt hash, stored as "salt:derivedKey" hex. */
  passwordHash: string;
  createdAt: string;
}

/** A Gmail mailbox linked to one app user. One per user in this PoC. */
export interface GmailAccount {
  userId: string;
  email: string;
  googleId: string | null;
  /** AES-256-GCM ciphertext — never leaves the backend. */
  refreshTokenEncrypted: string;
  scopes: string[];
  connectedAt: string;
}

// ---------------------------------------------------------------------------
// Spreadsheet uploads
// ---------------------------------------------------------------------------

/** A parsed .xlsx/.csv held between "upload" and "create campaign". */
export interface Upload {
  id: string;
  userId: string;
  filename: string;
  columns: string[];
  rows: Record<string, string>[];
  createdAt: string;
}

/** Which spreadsheet column feeds which email field. Only `email` is required. */
export interface ColumnMapping {
  email: string;
  name: string | null;
  subject: string | null;
  body: string | null;
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

export type CampaignStatus = 'sending' | 'completed' | 'failed';

export interface Campaign {
  id: string;
  userId: string;
  name: string;
  status: CampaignStatus;
  /** Used for rows where `mapping.subject` / `mapping.body` is unset. */
  subjectTemplate: string;
  bodyTemplate: string;
  mapping: ColumnMapping;
  /**
   * Groundwork for the deferred reply-triggered follow-up feature: the body of
   * the single automatic acknowledgement sent when a recipient replies.
   */
  autoReplyEnabled: boolean;
  autoReplyBody: string;
  total: number;
  createdAt: string;
  completedAt: string | null;
}

// ---------------------------------------------------------------------------
// Emails & replies
// ---------------------------------------------------------------------------

export interface Reply {
  /** Gmail message id of the inbound reply. Doubles as the dedupe key. */
  messageId: string;
  from: string;
  subject: string;
  body: string;
  snippet: string;
  receivedAt: string;
  detectedAt: string;
  /** Gmail message id of the automatic acknowledgement we sent back, if any. */
  autoReplyMessageId: string | null;
}

export type SendStatus = 'queued' | 'sent' | 'failed';
export type ReplyStatus = 'waiting_for_reply' | 'replied';

export interface SentEmail {
  id: string;
  userId: string;
  /** null for one-off sends from the Compose screen. */
  campaignId: string | null;
  to: string;
  toName: string | null;
  subject: string;
  body: string;
  sendStatus: SendStatus;
  sendError: string | null;
  replyStatus: ReplyStatus;
  /** null until Gmail accepts the message. */
  messageId: string | null;
  threadId: string | null;
  /**
   * Set exactly once, by whichever checker first sees a reply on this thread.
   * Claimed with a conditional UPDATE, so only one caller can ever win it.
   */
  autoReplyClaimed: boolean;
  /** Every Gmail message id we ourselves put in this thread (original + auto-replies). */
  ourMessageIds: string[];
  createdAt: string;
  sentAt: string | null;
  lastCheckedAt: string | null;
  replies: Reply[];
}
