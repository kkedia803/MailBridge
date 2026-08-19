import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import type { gmail_v1 } from 'googleapis';
import { config, SCOPES } from './config.js';
import { decrypt } from './crypto.js';
import { getAccount } from './repo/accounts.js';

export function createOAuthClient(): OAuth2Client {
  return new google.auth.OAuth2(
    config.google.clientId,
    config.google.clientSecret,
    config.google.redirectUri,
  );
}

/**
 * Consent-screen URL. `access_type=offline` + `prompt=consent` guarantees a
 * refresh token even when the user has already authorised this client before.
 */
export function buildConsentUrl(state: string): string {
  return createOAuthClient().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
    scope: SCOPES,
    state,
  });
}

export class NotConnectedError extends Error {
  constructor() {
    super('No Gmail account is connected.');
    this.name = 'NotConnectedError';
  }
}

/** An OAuth client primed with this user's refresh token (auto-refreshes access tokens). */
export async function authorizedClient(userId: string): Promise<OAuth2Client> {
  const account = await getAccount(userId);
  if (!account) throw new NotConnectedError();
  const client = createOAuthClient();
  client.setCredentials({ refresh_token: decrypt(account.refreshTokenEncrypted) });
  return client;
}

export async function gmailClient(userId: string): Promise<gmail_v1.Gmail> {
  return google.gmail({ version: 'v1', auth: await authorizedClient(userId) });
}

/** Best-effort revocation at Google's end; local state is cleared regardless. */
export async function revokeStoredToken(userId: string): Promise<void> {
  const account = await getAccount(userId);
  if (!account) return;
  try {
    await createOAuthClient().revokeToken(decrypt(account.refreshTokenEncrypted));
  } catch (err) {
    console.warn('[auth] token revocation failed (clearing locally anyway):', describe(err));
  }
}

export function describe(err: unknown): string {
  if (err && typeof err === 'object') {
    const anyErr = err as { response?: { data?: unknown }; message?: string };
    if (anyErr.response?.data) {
      const data = anyErr.response.data as {
        error_description?: string;
        error?: { message?: string } | string;
      };
      if (typeof data.error === 'string') return data.error_description ?? data.error;
      return data.error_description ?? data.error?.message ?? JSON.stringify(data);
    }
    if (anyErr.message) return anyErr.message;
  }
  return String(err);
}
