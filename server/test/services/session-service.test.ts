import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixedClock, type ControllableClock } from '../../src/lib/clock.ts';
import { SessionRepository } from '../../src/repositories/session-repository.ts';
import { hashSessionToken } from '../../src/security/tokens.ts';
import {
  SESSION_ABSOLUTE_TIMEOUT_MS,
  SESSION_IDLE_TIMEOUT_MS,
  SessionService,
} from '../../src/services/session-service.ts';
import { SEED_CUSTOMER_A_ID } from '../../db/seed/seed-data.ts';
import { createSeededDatabase, scalar, T0 } from '../helpers/test-db.ts';

const MINUTE = 60_000;

let db: DatabaseSync;
let clock: ControllableClock;
let repo: SessionRepository;
let service: SessionService;

beforeEach(() => {
  db = createSeededDatabase();
  clock = fixedClock(T0);
  repo = new SessionRepository(db);
  service = new SessionService(repo, clock);
});

afterEach(() => {
  db.close();
});

describe('SessionService', () => {
  it('uses a 30-minute idle timeout and an 8-hour absolute limit', () => {
    expect(SESSION_IDLE_TIMEOUT_MS).toBe(30 * MINUTE);
    expect(SESSION_ABSOLUTE_TIMEOUT_MS).toBe(8 * 60 * MINUTE);
  });

  it('creates a session storing only the token hash', () => {
    const token = service.create(SEED_CUSTOMER_A_ID);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(scalar(db, 'SELECT count(*) FROM sessions WHERE token_hash = ?', token)).toBe(0);
    expect(repo.findByTokenHash(hashSessionToken(token))).toEqual({
      tokenHash: hashSessionToken(token),
      customerId: SEED_CUSTOMER_A_ID,
      createdAt: T0,
      lastSeenAt: T0,
      idleExpiresAt: '2026-03-01T12:30:00.000Z',
      absoluteExpiresAt: '2026-03-01T20:00:00.000Z',
    });
  });

  it('authenticates a valid token and refreshes the idle expiry', () => {
    const token = service.create(SEED_CUSTOMER_A_ID);
    clock.advanceMs(10 * MINUTE);

    expect(service.authenticate(token)).toBe(SEED_CUSTOMER_A_ID);
    expect(repo.findByTokenHash(hashSessionToken(token))).toMatchObject({
      lastSeenAt: '2026-03-01T12:10:00.000Z',
      idleExpiresAt: '2026-03-01T12:40:00.000Z',
    });
  });

  it('rejects unknown and empty tokens', () => {
    expect(service.authenticate('unknown-token')).toBeUndefined();
    expect(service.authenticate('')).toBeUndefined();
  });

  it('stays valid just before the idle timeout and expires exactly at it', () => {
    const token = service.create(SEED_CUSTOMER_A_ID);
    clock.advanceMs(30 * MINUTE - 1);
    expect(service.authenticate(token)).toBe(SEED_CUSTOMER_A_ID);

    clock.advanceMs(30 * MINUTE);
    expect(service.authenticate(token)).toBeUndefined();
    expect(repo.findByTokenHash(hashSessionToken(token))).toBeUndefined();
  });

  it('expires at the absolute limit even when active', () => {
    const token = service.create(SEED_CUSTOMER_A_ID);
    for (let i = 0; i < 16; i++) {
      clock.advanceMs(29 * MINUTE);
      expect(service.authenticate(token)).toBe(SEED_CUSTOMER_A_ID);
    }
    // 16 × 29 = 464 minutes; the absolute limit is 480 minutes.
    clock.advanceMs(16 * MINUTE);
    expect(service.authenticate(token)).toBeUndefined();
  });

  it('never extends the idle expiry past the absolute expiry', () => {
    const token = service.create(SEED_CUSTOMER_A_ID);
    for (let i = 0; i < 16; i++) {
      clock.advanceMs(29 * MINUTE);
      service.authenticate(token);
    }
    clock.advanceMs(10 * MINUTE); // 474 minutes: within the absolute limit

    expect(service.authenticate(token)).toBe(SEED_CUSTOMER_A_ID);
    expect(repo.findByTokenHash(hashSessionToken(token))?.idleExpiresAt).toBe('2026-03-01T20:00:00.000Z');
  });

  it('destroys a session', () => {
    const token = service.create(SEED_CUSTOMER_A_ID);
    service.destroy(token);

    expect(service.authenticate(token)).toBeUndefined();
    expect(scalar(db, 'SELECT count(*) FROM sessions')).toBe(0);
  });
});
