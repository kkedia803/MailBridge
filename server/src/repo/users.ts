import crypto from 'node:crypto';
import { one, query } from '../db.js';
import type { User } from '../types.js';

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: Date;
}

const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  name: r.name,
  passwordHash: r.password_hash,
  createdAt: r.created_at.toISOString(),
});

// --- password hashing (scrypt, no external dependency) ---------------------

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64);
  return `${salt.toString('hex')}:${derived.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, keyHex] = stored.split(':');
  if (!saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  // Constant-time compare so a wrong password can't be narrowed down by timing.
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// --- queries ----------------------------------------------------------------

export async function findUserByEmail(email: string): Promise<User | undefined> {
  const row = await one<UserRow>('SELECT * FROM users WHERE email = $1', [
    email.trim().toLowerCase(),
  ]);
  return row && toUser(row);
}

export async function getUser(id: string): Promise<User | undefined> {
  const row = await one<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
  return row && toUser(row);
}

export async function createUser(input: {
  email: string;
  name: string;
  password: string;
}): Promise<User> {
  const row = await one<UserRow>(
    `INSERT INTO users (id, email, name, password_hash)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [
      crypto.randomUUID(),
      input.email.trim().toLowerCase(),
      input.name.trim(),
      hashPassword(input.password),
    ],
  );
  return toUser(row!);
}

/** True if the address is already taken — checked before insert for a clean error. */
export async function emailTaken(email: string): Promise<boolean> {
  const { rowCount } = await query('SELECT 1 FROM users WHERE email = $1', [
    email.trim().toLowerCase(),
  ]);
  return (rowCount ?? 0) > 0;
}
