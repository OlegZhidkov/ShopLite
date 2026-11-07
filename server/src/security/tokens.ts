import { createHash, randomBytes } from 'node:crypto';

/** Opaque session token for the cookie: 32 random bytes, base64url. */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Only this SHA-256 hex digest is stored in the sessions table. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
