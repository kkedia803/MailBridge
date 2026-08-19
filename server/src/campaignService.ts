import { config } from './config.js';
import { describe, gmailClient, NotConnectedError } from './google.js';
import { deliver } from './mailService.js';
import { getAccount } from './repo/accounts.js';
import * as campaignsRepo from './repo/campaigns.js';
import * as emailsRepo from './repo/emails.js';
import { getUpload } from './repo/uploads.js';
import { renderTemplate } from './sheet.js';
import type { Campaign, ColumnMapping } from './types.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class CampaignError extends Error {}

/** Campaign ids currently being sent by this process — guards against double-starts. */
const running = new Set<string>();

export interface BuildResult {
  campaign: Campaign;
  skipped: { row: number; reason: string }[];
}

/**
 * Turns an upload + column mapping into a campaign with one queued email per
 * valid row, then kicks off sending in the background.
 */
export async function createAndStartCampaign(
  userId: string,
  input: {
    uploadId: string;
    name: string;
    mapping: ColumnMapping;
    subjectTemplate: string;
    bodyTemplate: string;
    autoReplyEnabled: boolean;
    autoReplyBody: string;
  },
): Promise<BuildResult> {
  const account = await getAccount(userId);
  if (!account) throw new NotConnectedError();

  const upload = await getUpload(userId, input.uploadId);
  if (!upload) throw new CampaignError('That upload has expired — please upload the file again.');

  const { mapping } = input;
  if (!mapping.email || !upload.columns.includes(mapping.email)) {
    throw new CampaignError('Map a spreadsheet column to the Email field.');
  }
  for (const [field, column] of Object.entries(mapping)) {
    if (column && !upload.columns.includes(column)) {
      throw new CampaignError(`Column "${column}" (mapped to ${field}) is not in the file.`);
    }
  }

  const skipped: { row: number; reason: string }[] = [];
  const recipients: emailsRepo.NewEmail[] = [];
  const seen = new Set<string>();

  upload.rows.forEach((row, index) => {
    const rowNumber = index + 2; // +1 for zero-index, +1 for the header row
    const to = (row[mapping.email] ?? '').trim();

    if (!to) return skipped.push({ row: rowNumber, reason: 'no email address' });
    if (!EMAIL_RE.test(to)) return skipped.push({ row: rowNumber, reason: `invalid address "${to}"` });

    const key = to.toLowerCase();
    if (seen.has(key)) return skipped.push({ row: rowNumber, reason: `duplicate of ${to}` });
    seen.add(key);

    // A mapped column wins over the template; the template is the fallback.
    const subject = mapping.subject
      ? (row[mapping.subject] ?? '').trim()
      : renderTemplate(input.subjectTemplate, row).trim();
    const body = mapping.body
      ? (row[mapping.body] ?? '')
      : renderTemplate(input.bodyTemplate, row);

    if (!subject) return skipped.push({ row: rowNumber, reason: 'empty subject' });
    if (!body.trim()) return skipped.push({ row: rowNumber, reason: 'empty body' });

    recipients.push({
      userId,
      campaignId: null, // filled in below, once the campaign row exists
      to,
      toName: mapping.name ? (row[mapping.name] ?? '').trim() || null : null,
      subject,
      body,
    });
  });

  if (recipients.length === 0) {
    throw new CampaignError(
      `No sendable rows. ${skipped.length} row(s) skipped: ` +
        skipped.slice(0, 3).map((s) => `row ${s.row} (${s.reason})`).join(', '),
    );
  }

  const campaign = await campaignsRepo.createCampaign({
    userId,
    name: input.name,
    subjectTemplate: input.subjectTemplate,
    bodyTemplate: input.bodyTemplate,
    mapping,
    autoReplyEnabled: input.autoReplyEnabled,
    autoReplyBody: input.autoReplyBody,
    total: recipients.length,
  });

  await emailsRepo.queueEmails(recipients.map((r) => ({ ...r, campaignId: campaign.id })));

  console.log(
    `[campaign] "${campaign.name}" created with ${recipients.length} recipient(s), ` +
      `${skipped.length} skipped`,
  );

  // Fire and forget — the UI polls the campaign for progress.
  void runCampaign(campaign.id, userId);

  return { campaign, skipped };
}

/**
 * Sends every queued row of a campaign, one at a time with a small pause.
 * Safe to call again after a crash: it only picks up rows still marked
 * `queued`, so nothing is sent twice.
 */
export async function runCampaign(campaignId: string, userId: string): Promise<void> {
  if (running.has(campaignId)) return;
  running.add(campaignId);

  try {
    const account = await getAccount(userId);
    if (!account) throw new NotConnectedError();

    const gmail = await gmailClient(userId);
    const queued = await emailsRepo.listQueuedForCampaign(campaignId);

    let sent = 0;
    let failed = 0;

    for (const email of queued) {
      const ok = await deliver(gmail, account.email, email);
      if (ok) sent += 1;
      else failed += 1;
      if (config.bulkSendDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, config.bulkSendDelayMs));
      }
    }

    // Every recipient failing almost always means one systemic problem
    // (revoked token, missing scope) rather than bad addresses.
    const status = sent === 0 && failed > 0 ? 'failed' : 'completed';
    await campaignsRepo.markCampaignFinished(campaignId, status);
    console.log(`[campaign] ${campaignId} ${status}: ${sent} sent, ${failed} failed`);
  } catch (err) {
    await campaignsRepo.markCampaignFinished(campaignId, 'failed');
    console.error(`[campaign] ${campaignId} aborted: ${describe(err)}`);
  } finally {
    running.delete(campaignId);
  }
}

/** On boot, pick up any campaign a restart interrupted mid-send. */
export async function resumeInterruptedCampaigns(): Promise<void> {
  const pending = await campaignsRepo.listSendingCampaigns();
  if (pending.length === 0) return;
  console.log(`[campaign] resuming ${pending.length} interrupted campaign(s)`);
  for (const campaign of pending) {
    void runCampaign(campaign.id, campaign.userId);
  }
}
