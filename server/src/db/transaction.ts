import type { DatabaseSync } from 'node:sqlite';

/**
 * Resolves to `never` for Promise-like results, so a callback that returns a
 * Promise (including any `async` function) does not type-check.
 */
export type SyncResult<T> = T extends PromiseLike<unknown> ? never : T;

export class TransactionMisuseError extends Error {
  override name = 'TransactionMisuseError';
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

function rollbackIfOpen(db: DatabaseSync): void {
  if (db.isTransaction) {
    db.exec('ROLLBACK');
  }
}

/**
 * Runs `fn` inside a short, synchronous `BEGIN IMMEDIATE` transaction.
 *
 * Transaction callbacks must be synchronous (Build Specification §7):
 * 1. The signature rejects Promise-returning callbacks at compile time (primary safeguard).
 * 2. The `shoplite/sync-transaction-callback` lint rule rejects async work inside the callback.
 * 3. Repositories are synchronous.
 * 4. At runtime, a Promise-like result rolls the transaction back and throws
 *    TransactionMisuseError. This is a defensive last resort: it cannot cancel
 *    asynchronous work that has already started.
 *
 * Nested transactions are refused.
 */
export function runInTransaction<T>(db: DatabaseSync, fn: () => SyncResult<T>): SyncResult<T> {
  if (db.isTransaction) {
    throw new TransactionMisuseError('Nested transactions are not supported.');
  }

  db.exec('BEGIN IMMEDIATE');

  let result: SyncResult<T>;
  try {
    result = fn();
  } catch (err) {
    rollbackIfOpen(db);
    throw err;
  }

  if (isPromiseLike(result)) {
    rollbackIfOpen(db);
    // Prevent the abandoned promise from surfacing as an unhandled rejection.
    result.then(undefined, () => undefined);
    throw new TransactionMisuseError(
      'Transaction callback returned a Promise. Transaction callbacks must be synchronous. ' +
        'The transaction was rolled back, but asynchronous work that already started was not cancelled.',
    );
  }

  try {
    db.exec('COMMIT');
  } catch (err) {
    rollbackIfOpen(db);
    throw err;
  }
  return result;
}

/** Throws unless a transaction is open. Used by multi-statement repository writes. */
export function assertInTransaction(db: DatabaseSync, operation: string): void {
  if (!db.isTransaction) {
    throw new TransactionMisuseError(`${operation} must be called inside runInTransaction.`);
  }
}
