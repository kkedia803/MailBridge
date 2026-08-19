import crypto from 'node:crypto';
import fs from 'node:fs';
import { config, DATA_DIR, KEY_FILE } from './config.js';

/**
 * AES-256-GCM encryption for the Google refresh token, so the token never sits
 * in plaintext in data/store.json. The key comes from TOKEN_ENCRYPTION_KEY, or
 * is generated once and persisted to data/encryption.key with mode 0600.
 */

function loadKey(): Buffer {
  if (config.tokenEncryptionKey) {
    const key = Buffer.from(config.tokenEncryptionKey, 'hex');
    if (key.length !== 32) {
      throw new Error(
        'TOKEN_ENCRYPTION_KEY must be 32 bytes hex-encoded (64 hex characters).',
      );
    }
    return key;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(KEY_FILE)) {
    return Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
  }

  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 });
  console.warn(
    '[crypto] No TOKEN_ENCRYPTION_KEY set — generated one at data/encryption.key.',
  );
  return key;
}

let cachedKey: Buffer | null = null;
function key(): Buffer {
  if (!cachedKey) cachedKey = loadKey();
  return cachedKey;
}

/** Returns "iv:authTag:ciphertext", all hex. */
export function encrypt(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), enc.toString('hex')].join(':');
}

export function decrypt(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Stored token is malformed — disconnect and reconnect Gmail.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key(),
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}
