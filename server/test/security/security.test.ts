import { describe, expect, it } from 'vitest';
import { fixedClock, parseIsoTimestamp, toIsoTimestamp } from '../../src/lib/clock.ts';
import {
  hashPassword,
  hashPasswordWithSalt,
  PasswordHashFormatError,
  verifyPassword,
} from '../../src/security/password.ts';
import { generateSessionToken, hashSessionToken } from '../../src/security/tokens.ts';

const SALT = Buffer.alloc(16, 7);

describe('password hashing', () => {
  it('produces the documented scrypt format', () => {
    expect(hashPasswordWithSalt('correct horse', SALT)).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  });

  it('is deterministic for a fixed salt', () => {
    expect(hashPasswordWithSalt('correct horse', SALT)).toBe(hashPasswordWithSalt('correct horse', SALT));
  });

  it('rejects salts of the wrong length', () => {
    expect(() => hashPasswordWithSalt('x', Buffer.alloc(8))).toThrow(RangeError);
  });

  it('uses a random salt for application hashes', async () => {
    const [first, second] = await Promise.all([hashPassword('same password'), hashPassword('same password')]);

    expect(first === second).toBe(false);
  });

  it('verifies correct passwords and rejects wrong ones', async () => {
    const stored = await hashPassword('correct horse');

    expect(await verifyPassword('correct horse', stored)).toBe(true);
    expect(await verifyPassword('correct horsf', stored)).toBe(false);
  });

  it.each(['plain', 'scrypt$1$2$3', 'bcrypt$16384$8$1$a$b', 'scrypt$x$8$1$YQ==$YQ=='])(
    'rejects the malformed hash %j',
    async (stored) => {
      await expect(verifyPassword('x', stored)).rejects.toThrow(PasswordHashFormatError);
    },
  );
});

describe('session tokens', () => {
  it('generates unique, URL-safe tokens of 256 bits', () => {
    const a = generateSessionToken();
    const b = generateSessionToken();

    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a === b).toBe(false);
  });

  it('stores only a 64-character SHA-256 hex digest', () => {
    const hash = hashSessionToken('token');

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashSessionToken('token'));
  });
});

describe('clock', () => {
  it('fixedClock only moves when told to', () => {
    const clock = fixedClock('2026-01-01T00:00:00.000Z');
    clock.advanceMs(30 * 60 * 1000);

    expect(toIsoTimestamp(clock.now())).toBe('2026-01-01T00:30:00.000Z');
    clock.set('2026-02-01T00:00:00.000Z');
    expect(toIsoTimestamp(clock.now())).toBe('2026-02-01T00:00:00.000Z');
  });

  it.each(['2026-01-01', '2026-01-01T00:00:00Z', '2026-13-01T00:00:00.000Z', 'nonsense'])(
    'rejects the non-canonical timestamp %j',
    (iso) => {
      expect(() => parseIsoTimestamp(iso)).toThrow(RangeError);
    },
  );
});
