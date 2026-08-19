import { one, query } from '../db.js';
import type { GmailAccount } from '../types.js';

interface AccountRow {
  user_id: string;
  email: string;
  google_id: string | null;
  refresh_token_encrypted: string;
  scopes: string[];
  connected_at: Date;
}

const toAccount = (r: AccountRow): GmailAccount => ({
  userId: r.user_id,
  email: r.email,
  googleId: r.google_id,
  refreshTokenEncrypted: r.refresh_token_encrypted,
  scopes: r.scopes ?? [],
  connectedAt: r.connected_at.toISOString(),
});

export async function getAccount(userId: string): Promise<GmailAccount | undefined> {
  const row = await one<AccountRow>('SELECT * FROM gmail_accounts WHERE user_id = $1', [userId]);
  return row && toAccount(row);
}

/** Every linked mailbox — the reply poller walks this. */
export async function listAccounts(): Promise<GmailAccount[]> {
  const { rows } = await query<AccountRow>('SELECT * FROM gmail_accounts');
  return rows.map(toAccount);
}

/** Insert or replace the link for this user. */
export async function upsertAccount(account: Omit<GmailAccount, 'connectedAt'>): Promise<void> {
  await query(
    `INSERT INTO gmail_accounts (user_id, email, google_id, refresh_token_encrypted, scopes, connected_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (user_id) DO UPDATE SET
       email = EXCLUDED.email,
       google_id = EXCLUDED.google_id,
       refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
       scopes = EXCLUDED.scopes,
       connected_at = now()`,
    [
      account.userId,
      account.email,
      account.googleId,
      account.refreshTokenEncrypted,
      account.scopes,
    ],
  );
}

/**
 * Unlinks Gmail. Campaigns and emails cascade from the user, not the account,
 * so they are removed explicitly here — disconnecting is meant to leave nothing
 * behind that referenced the mailbox.
 */
export async function clearAccount(userId: string): Promise<void> {
  await query('DELETE FROM emails WHERE user_id = $1', [userId]);
  await query('DELETE FROM campaigns WHERE user_id = $1', [userId]);
  await query('DELETE FROM uploads WHERE user_id = $1', [userId]);
  await query('DELETE FROM gmail_accounts WHERE user_id = $1', [userId]);
}
