import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixedClock } from '../src/lib/clock.ts';
import { runStartupRecovery } from '../src/startup.ts';
import { CartRepository } from '../src/repositories/cart-repository.ts';
import { SessionService } from '../src/services/session-service.ts';
import { SessionRepository } from '../src/repositories/session-repository.ts';
import { SEED_CUSTOMER_A_ID, SEED_CUSTOMER_B_ID } from '../db/seed/seed-data.ts';
import { createSeededDatabase, scalar, T0 } from './helpers/test-db.ts';
import { memoryLogger } from './helpers/test-app.ts';

let db: DatabaseSync;

beforeEach(() => {
  db = createSeededDatabase();
});

afterEach(() => {
  db.close();
});

describe('runStartupRecovery', () => {
  it('returns CHECKING_OUT carts to OPEN without touching CHECKED_OUT carts or items', () => {
    const carts = new CartRepository(db);
    const cart = carts.createOpen(SEED_CUSTOMER_A_ID, T0);
    carts.addOrIncrementItem(cart.id, 1, 2, T0);
    carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', T0);
    const logger = memoryLogger();

    const result = runStartupRecovery(db, fixedClock('2026-03-02T00:00:00.000Z'), logger);

    expect(result.releasedCarts).toBe(1);
    expect(carts.findById(cart.id)).toMatchObject({ status: 'OPEN', checkedOutAt: null });
    expect(carts.listItems(cart.id)).toMatchObject([{ productId: 1, quantity: 2 }]);
    expect(carts.findById(1)?.status).toBe('CHECKED_OUT');
    expect(scalar(db, 'SELECT count(*) FROM orders')).toBe(1);
    expect(logger.text()).toContain('1 cart');
  });

  it('deletes expired sessions and keeps valid ones', () => {
    const clock = fixedClock(T0);
    const sessions = new SessionService(new SessionRepository(db), clock);
    sessions.create(SEED_CUSTOMER_A_ID);
    clock.advanceMs(20 * 60_000);
    const fresh = sessions.create(SEED_CUSTOMER_B_ID);
    clock.advanceMs(15 * 60_000); // first session idle for 35 minutes, second for 15

    const result = runStartupRecovery(db, clock, memoryLogger());

    expect(result.deletedSessions).toBe(1);
    expect(sessions.authenticate(fresh)).toBe(SEED_CUSTOMER_B_ID);
  });

  it('is a no-op on the initial seeded state', () => {
    expect(runStartupRecovery(db, fixedClock(T0), memoryLogger())).toEqual({ releasedCarts: 0, deletedSessions: 0 });
  });
});
