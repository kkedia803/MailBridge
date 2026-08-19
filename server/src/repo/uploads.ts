import crypto from 'node:crypto';
import { one, query } from '../db.js';
import type { Upload } from '../types.js';

interface UploadRow {
  id: string;
  user_id: string;
  filename: string;
  columns: string[];
  rows: Record<string, string>[];
  created_at: Date;
}

const toUpload = (r: UploadRow): Upload => ({
  id: r.id,
  userId: r.user_id,
  filename: r.filename,
  columns: r.columns,
  rows: r.rows,
  createdAt: r.created_at.toISOString(),
});

export async function getUpload(userId: string, id: string): Promise<Upload | undefined> {
  const row = await one<UploadRow>('SELECT * FROM uploads WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
  return row && toUpload(row);
}

export async function createUpload(input: {
  userId: string;
  filename: string;
  columns: string[];
  rows: Record<string, string>[];
}): Promise<Upload> {
  const row = await one<UploadRow>(
    `INSERT INTO uploads (id, user_id, filename, columns, rows)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
     RETURNING *`,
    [
      crypto.randomUUID(),
      input.userId,
      input.filename,
      JSON.stringify(input.columns),
      JSON.stringify(input.rows),
    ],
  );

  // Uploads are scratch data — keep only this user's 5 most recent.
  await query(
    `DELETE FROM uploads
     WHERE user_id = $1
       AND id NOT IN (
         SELECT id FROM uploads WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5
       )`,
    [input.userId],
  );

  return toUpload(row!);
}
