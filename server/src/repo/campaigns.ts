import crypto from 'node:crypto';
import { one, query } from '../db.js';
import type { Campaign, CampaignStatus, ColumnMapping } from '../types.js';

interface CampaignRow {
  id: string;
  user_id: string;
  name: string;
  status: CampaignStatus;
  subject_template: string;
  body_template: string;
  mapping: ColumnMapping;
  auto_reply_enabled: boolean;
  auto_reply_body: string;
  total: number;
  created_at: Date;
  completed_at: Date | null;
}

const toCampaign = (r: CampaignRow): Campaign => ({
  id: r.id,
  userId: r.user_id,
  name: r.name,
  status: r.status,
  subjectTemplate: r.subject_template,
  bodyTemplate: r.body_template,
  mapping: r.mapping,
  autoReplyEnabled: r.auto_reply_enabled,
  autoReplyBody: r.auto_reply_body,
  total: r.total,
  createdAt: r.created_at.toISOString(),
  completedAt: r.completed_at ? r.completed_at.toISOString() : null,
});

/** Campaign plus the live per-recipient counters, computed from `emails`. */
export interface CampaignWithStats extends Campaign {
  sentCount: number;
  failedCount: number;
  queuedCount: number;
  repliedCount: number;
}

const STATS_SELECT = `
  SELECT c.*,
    COALESCE(s.sent,    0)::int AS sent_count,
    COALESCE(s.failed,  0)::int AS failed_count,
    COALESCE(s.queued,  0)::int AS queued_count,
    COALESCE(s.replied, 0)::int AS replied_count
  FROM campaigns c
  LEFT JOIN (
    SELECT campaign_id,
      COUNT(*) FILTER (WHERE send_status = 'sent')             AS sent,
      COUNT(*) FILTER (WHERE send_status = 'failed')           AS failed,
      COUNT(*) FILTER (WHERE send_status = 'queued')           AS queued,
      COUNT(*) FILTER (WHERE reply_status = 'replied')         AS replied
    FROM emails GROUP BY campaign_id
  ) s ON s.campaign_id = c.id
`;

type StatsRow = CampaignRow & {
  sent_count: number;
  failed_count: number;
  queued_count: number;
  replied_count: number;
};

const toStats = (r: StatsRow): CampaignWithStats => ({
  ...toCampaign(r),
  sentCount: r.sent_count,
  failedCount: r.failed_count,
  queuedCount: r.queued_count,
  repliedCount: r.replied_count,
});

export async function listCampaigns(userId: string): Promise<CampaignWithStats[]> {
  const { rows } = await query<StatsRow>(
    `${STATS_SELECT} WHERE c.user_id = $1 ORDER BY c.created_at DESC`,
    [userId],
  );
  return rows.map(toStats);
}

export async function getCampaign(
  userId: string,
  id: string,
): Promise<CampaignWithStats | undefined> {
  const row = await one<StatsRow>(`${STATS_SELECT} WHERE c.id = $1 AND c.user_id = $2`, [
    id,
    userId,
  ]);
  return row && toStats(row);
}

/** Campaigns left mid-flight by a restart, so the sender can resume them. */
export async function listSendingCampaigns(): Promise<Campaign[]> {
  const { rows } = await query<CampaignRow>(
    "SELECT * FROM campaigns WHERE status = 'sending'",
  );
  return rows.map(toCampaign);
}

export async function createCampaign(input: {
  userId: string;
  name: string;
  subjectTemplate: string;
  bodyTemplate: string;
  mapping: ColumnMapping;
  autoReplyEnabled: boolean;
  autoReplyBody: string;
  total: number;
}): Promise<Campaign> {
  const row = await one<CampaignRow>(
    `INSERT INTO campaigns
       (id, user_id, name, status, subject_template, body_template, mapping,
        auto_reply_enabled, auto_reply_body, total)
     VALUES ($1, $2, $3, 'sending', $4, $5, $6::jsonb, $7, $8, $9)
     RETURNING *`,
    [
      crypto.randomUUID(),
      input.userId,
      input.name,
      input.subjectTemplate,
      input.bodyTemplate,
      JSON.stringify(input.mapping),
      input.autoReplyEnabled,
      input.autoReplyBody,
      input.total,
    ],
  );
  return toCampaign(row!);
}

export async function markCampaignFinished(
  id: string,
  status: CampaignStatus,
): Promise<void> {
  await query('UPDATE campaigns SET status = $2, completed_at = now() WHERE id = $1', [
    id,
    status,
  ]);
}
