export interface GmailLink {
  connected: boolean;
  email: string | null;
  connectedAt: string | null;
}

export interface CurrentUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  gmail: GmailLink;
}

export interface Reply {
  messageId: string;
  from: string;
  subject: string;
  body: string;
  snippet: string;
  receivedAt: string;
  detectedAt: string;
  autoReplyMessageId: string | null;
}

export type SendStatus = 'queued' | 'sent' | 'failed';
export type ReplyStatus = 'waiting_for_reply' | 'replied';

export interface SentEmail {
  id: string;
  userId: string;
  campaignId: string | null;
  to: string;
  toName: string | null;
  subject: string;
  body: string;
  sendStatus: SendStatus;
  sendError: string | null;
  replyStatus: ReplyStatus;
  messageId: string | null;
  threadId: string | null;
  autoReplyClaimed: boolean;
  ourMessageIds: string[];
  createdAt: string;
  sentAt: string | null;
  lastCheckedAt: string | null;
  replies: Reply[];
}

export interface ColumnMapping {
  email: string;
  name: string | null;
  subject: string | null;
  body: string | null;
}

export type CampaignStatus = 'sending' | 'completed' | 'failed';

export interface Campaign {
  id: string;
  name: string;
  status: CampaignStatus;
  subjectTemplate: string;
  bodyTemplate: string;
  mapping: ColumnMapping;
  autoReplyEnabled: boolean;
  autoReplyBody: string;
  total: number;
  createdAt: string;
  completedAt: string | null;
  sentCount: number;
  failedCount: number;
  queuedCount: number;
  repliedCount: number;
}

export interface UploadResult {
  uploadId: string;
  filename: string;
  columns: string[];
  rowCount: number;
  preview: Record<string, string>[];
  maxRecipients: number;
}

export interface CheckResult {
  checkedThreads: number;
  newReplies: number;
  autoRepliesSent: number;
  errors: string[];
  emails: SentEmail[];
}

export interface SkippedRow {
  row: number;
  reason: string;
}
