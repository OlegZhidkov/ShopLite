import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Password hashing with crypto.scrypt.
 * Stored format: scrypt$N$r$p$<salt base64>$<hash base64>
 */
export const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLength: 64, saltLength: 16 } as const;

const MAX_MEM = 64 * 1024 * 1024;

export class PasswordHashFormatError extends Error {
  override name = 'PasswordHashFormatError';
}

interface ParsedHash {
  readonly N: number;
  readonly r: number;
  readonly p: number;
  readonly salt: Buffer;
  readonly hash: Buffer;
}

function format(N: number, r: number, p: number, salt: Buffer, hash: Buffer): string {
  return `scrypt$${String(N)}$${String(r)}$${String(p)}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function parse(stored: string): ParsedHash {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    throw new PasswordHashFormatError('Unrecognized password hash format.');
  }
  const [, nText, rText, pText, saltText, hashText] = parts as [string, string, string, string, string, string];
  const N = Number(nText);
  const r = Number(rText);
  const p = Number(pText);
  if (![N, r, p].every((v) => Number.isSafeInteger(v) && v > 0)) {
    throw new PasswordHashFormatError('Invalid scrypt parameters.');
  }
  const salt = Buffer.from(saltText, 'base64');
  const hash = Buffer.from(hashText, 'base64');
  if (salt.length === 0 || hash.length === 0) {
    throw new PasswordHashFormatError('Invalid salt or hash.');
  }
  return { N, r, p, salt, hash };
}

/**
 * Deterministic hash with a caller-supplied salt. Used by the seed so the
 * seeded database is reproducible. Application code uses hashPassword().
 */
export function hashPasswordWithSalt(password: string, salt: Buffer): string {
  if (salt.length !== SCRYPT_PARAMS.saltLength) {
    throw new RangeError(`Salt must be ${String(SCRYPT_PARAMS.saltLength)} bytes.`);
  }
  const { N, r, p, keyLength } = SCRYPT_PARAMS;
  const hash = scryptSync(password, salt, keyLength, { N, r, p, maxmem: MAX_MEM });
  return format(N, r, p, salt, hash);
}

function scryptAsync(password: string, salt: Buffer, keyLength: number, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, { N, r, p, maxmem: MAX_MEM }, (err, derived) => {
      if (err !== null) {
        reject(err);
        return;
      }
      resolve(derived);
    });
  });
}

/** Hashes a password with a new random salt. */
export async function hashPassword(password: string): Promise<string> {
  const { N, r, p, keyLength, saltLength } = SCRYPT_PARAMS;
  const salt = randomBytes(saltLength);
  const hash = await scryptAsync(password, salt, keyLength, N, r, p);
  return format(N, r, p, salt, hash);
}

/** Constant-time verification of a password against a stored hash. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  const derived = await scryptAsync(password, parsed.salt, parsed.hash.length, parsed.N, parsed.r, parsed.p);
  return derived.length === parsed.hash.length && timingSafeEqual(derived, parsed.hash);
}
