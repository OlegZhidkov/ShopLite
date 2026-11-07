import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normalizeEmail } from '../../src/domain/types.ts';
import { CustomerRepository } from '../../src/repositories/customer-repository.ts';
import { SessionRepository } from '../../src/repositories/session-repository.ts';
import { hashSessionToken } from '../../src/security/tokens.ts';
import { createSeededDatabase, T0 } from '../helpers/test-db.ts';

let db: DatabaseSync;
let customers: CustomerRepository;
let sessions: SessionRepository;

const HASH = 'scrypt$16384$8$1$c2FsdA==$aGFzaA==';

beforeEach(() => {
  db = createSeededDatabase();
  customers = new CustomerRepository(db);
  sessions = new SessionRepository(db);
});

afterEach(() => {
  db.close();
});

describe('CustomerRepository', () => {
  it('finds seeded customers by id and normalized email', () => {
    expect(customers.findById(1)).toMatchObject({ email: 'alice@shoplite.test', firstName: 'Alice' });
    expect(customers.findByEmailNormalized(normalizeEmail('  BEN@ShopLite.TEST '))?.id).toBe(2);
    expect(customers.findByEmailNormalized('nobody@shoplite.test')).toBeUndefined();
  });

  it('inserts a customer and returns the stored record', () => {
    const created = customers.insert({
      email: 'Carol@Example.test',
      emailNormalized: normalizeEmail('Carol@Example.test'),
      firstName: 'Carol',
      lastName: 'Clark',
      passwordHash: HASH,
      now: T0,
    });

    expect(created).toMatchObject({ id: 3, email: 'Carol@Example.test', emailNormalized: 'carol@example.test', createdAt: T0 });
  });

  it('rejects a duplicate email case-insensitively', () => {
    expect(() =>
      customers.insert({
        email: 'ALICE@shoplite.test',
        emailNormalized: normalizeEmail('ALICE@shoplite.test'),
        firstName: 'A',
        lastName: 'B',
        passwordHash: HASH,
        now: T0,
      }),
    ).toThrow(/UNIQUE constraint failed: customers.email_normalized/);
  });
});

describe('SessionRepository', () => {
  const tokenHash = hashSessionToken('token-1');
  const session = {
    tokenHash,
    customerId: 1,
    createdAt: '2026-03-01T12:00:00.000Z',
    lastSeenAt: '2026-03-01T12:00:00.000Z',
    idleExpiresAt: '2026-03-01T12:30:00.000Z',
    absoluteExpiresAt: '2026-03-01T20:00:00.000Z',
  };

  it('stores and finds sessions by token hash', () => {
    sessions.insert(session);

    expect(sessions.findByTokenHash(tokenHash)).toEqual(session);
    expect(sessions.findByTokenHash(hashSessionToken('other'))).toBeUndefined();
  });

  it('touch extends the idle expiry', () => {
    sessions.insert(session);

    expect(sessions.touch(tokenHash, '2026-03-01T12:20:00.000Z', '2026-03-01T12:50:00.000Z')).toBe(true);
    expect(sessions.findByTokenHash(tokenHash)?.idleExpiresAt).toBe('2026-03-01T12:50:00.000Z');
    expect(sessions.touch(hashSessionToken('missing'), T0, T0)).toBe(false);
  });

  it('delete invalidates a session', () => {
    sessions.insert(session);

    expect(sessions.delete(tokenHash)).toBe(true);
    expect(sessions.findByTokenHash(tokenHash)).toBeUndefined();
    expect(sessions.delete(tokenHash)).toBe(false);
  });

  it('deleteExpired removes idle-expired and absolute-expired sessions only', () => {
    sessions.insert(session);
    sessions.insert({ ...session, tokenHash: hashSessionToken('fresh'), idleExpiresAt: '2026-03-01T13:30:00.000Z' });
    sessions.insert({
      ...session,
      tokenHash: hashSessionToken('old'),
      idleExpiresAt: '2026-03-01T23:00:00.000Z',
      absoluteExpiresAt: '2026-03-01T12:40:00.000Z',
    });

    expect(sessions.deleteExpired('2026-03-01T12:45:00.000Z')).toBe(2);
    expect(sessions.findByTokenHash(hashSessionToken('fresh'))).toBeDefined();
  });
});
