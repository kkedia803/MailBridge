import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { CampaignError, createAndStartCampaign } from '../campaignService.js';
import { describe, NotConnectedError } from '../google.js';
import { DEFAULT_AUTO_REPLY } from '../mailService.js';
import { getAccount } from '../repo/accounts.js';
import { getCampaign, listCampaigns } from '../repo/campaigns.js';
import { listEmailsByCampaign } from '../repo/emails.js';
import { createUpload } from '../repo/uploads.js';
import { asyncRoute, requireAuth } from '../session.js';
import { parseSheet, SheetError } from '../sheet.js';
import type { ColumnMapping } from '../types.js';

export const campaignsRouter = Router();
campaignsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

/**
 * Step 1 of bulk send: parse the spreadsheet and hand back its columns plus a
 * preview, so the UI can offer the column-mapping step.
 */
campaignsRouter.post(
  '/uploads',
  upload.single('file'),
  asyncRoute(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Attach a .xlsx, .xls or .csv file.' });

    try {
      const sheet = await parseSheet(
        req.file.buffer,
        req.file.originalname,
        config.maxRecipients,
      );
      const saved = await createUpload({
        userId: req.user!.id,
        filename: req.file.originalname,
        columns: sheet.columns,
        rows: sheet.rows,
      });

      res.status(201).json({
        uploadId: saved.id,
        filename: saved.filename,
        columns: saved.columns,
        rowCount: saved.rows.length,
        preview: saved.rows.slice(0, 5),
        maxRecipients: config.maxRecipients,
      });
    } catch (err) {
      if (err instanceof SheetError) return res.status(400).json({ error: err.message });
      throw err;
    }
  }),
);

/** Step 2: map columns to fields and start sending. */
campaignsRouter.post(
  '/',
  asyncRoute(async (req, res) => {
    const userId = req.user!.id;
    if (!(await getAccount(userId))) {
      return res.status(409).json({ error: 'Connect a Gmail account first.' });
    }

    const body = req.body ?? {};
    const rawMapping = body.mapping ?? {};
    const mapping: ColumnMapping = {
      email: String(rawMapping.email ?? '').trim(),
      name: rawMapping.name ? String(rawMapping.name).trim() : null,
      subject: rawMapping.subject ? String(rawMapping.subject).trim() : null,
      body: rawMapping.body ? String(rawMapping.body).trim() : null,
    };

    const uploadId = String(body.uploadId ?? '').trim();
    if (!uploadId) return res.status(400).json({ error: 'uploadId is required.' });

    try {
      const result = await createAndStartCampaign(userId, {
        uploadId,
        name: String(body.name ?? '').trim() || 'Untitled campaign',
        mapping,
        subjectTemplate: String(body.subjectTemplate ?? ''),
        bodyTemplate: String(body.bodyTemplate ?? ''),
        autoReplyEnabled: body.autoReplyEnabled !== false,
        autoReplyBody: String(body.autoReplyBody ?? '').trim() || DEFAULT_AUTO_REPLY,
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof CampaignError) return res.status(400).json({ error: err.message });
      if (err instanceof NotConnectedError) return res.status(409).json({ error: err.message });
      console.error('[campaign] create failed:', describe(err));
      res.status(500).json({ error: describe(err) });
    }
  }),
);

campaignsRouter.get(
  '/',
  asyncRoute(async (req, res) => {
    res.json({ campaigns: await listCampaigns(req.user!.id) });
  }),
);

/** Campaign detail — used by the UI to poll live send progress. */
campaignsRouter.get(
  '/:id',
  asyncRoute(async (req, res) => {
    const userId = req.user!.id;
    const campaign = await getCampaign(userId, req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
    res.json({ campaign, emails: await listEmailsByCampaign(userId, campaign.id) });
  }),
);
