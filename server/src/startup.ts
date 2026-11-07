import type { DatabaseSync } from 'node:sqlite';
import { runInTransaction } from './db/transaction.ts';
import { toIsoTimestamp, type Clock } from './lib/clock.ts';
import type { Logger } from './lib/logger.ts';
import { CartRepository } from './repositories/cart-repository.ts';
import { SessionRepository } from './repositories/session-repository.ts';

export interface StartupRecoveryResult {
  readonly releasedCarts: number;
  readonly deletedSessions: number;
}

/**
 * Runs once after the database is opened and before the server listens
 * (Build Specification §3.4.3). With one server process per run, no checkout
 * can be in progress, so every CHECKING_OUT cart is an interrupted checkout
 * and is returned to OPEN. Payments are never retried.
 */
export function runStartupRecovery(db: DatabaseSync, clock: Clock, logger: Logger): StartupRecoveryResult {
  const now = toIsoTimestamp(clock.now());
  const carts = new CartRepository(db);
  const sessions = new SessionRepository(db);
  const result = runInTransaction(db, () => ({
    releasedCarts: carts.releaseCheckingOutCarts(now),
    deletedSessions: sessions.deleteExpired(now),
  }));
  logger.info(
    `[startup] Recovery: ${String(result.releasedCarts)} cart(s) returned to OPEN, ` +
      `${String(result.deletedSessions)} expired session(s) deleted`,
  );
  return result;
}
