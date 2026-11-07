import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureConnection } from '../../src/db/connection.ts';
import { assertInTransaction, runInTransaction, TransactionMisuseError } from '../../src/db/transaction.ts';
import { createTempDir, scalar, type TempDir } from '../helpers/test-db.ts';

let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  configureConnection(db);
  db.exec('CREATE TABLE t (v INTEGER NOT NULL) STRICT');
});

afterEach(() => {
  db.close();
});

const count = (): unknown => scalar(db, 'SELECT count(*) FROM t');

describe('runInTransaction', () => {
  it('commits and returns the callback result', () => {
    const result = runInTransaction(db, () => {
      db.exec('INSERT INTO t VALUES (1)');
      return 'done';
    });

    expect(result).toBe('done');
    expect(count()).toBe(1);
    expect(db.isTransaction).toBe(false);
  });

  it('rolls back and rethrows when the callback throws', () => {
    const failure = new Error('boom');

    expect(() =>
      runInTransaction(db, () => {
        db.exec('INSERT INTO t VALUES (1)');
        throw failure;
      }),
    ).toThrow(failure);
    expect(count()).toBe(0);
    expect(db.isTransaction).toBe(false);
  });

  it('can be used again after a rollback', () => {
    expect(() =>
      runInTransaction(db, () => {
        throw new Error('first');
      }),
    ).toThrow('first');

    runInTransaction(db, () => {
      db.exec('INSERT INTO t VALUES (2)');
    });
    expect(count()).toBe(1);
  });

  it('refuses nested transactions and rolls back the outer one', () => {
    expect(() => { runInTransaction(db, () => {
        db.exec('INSERT INTO t VALUES (1)');
        // eslint-disable-next-line shoplite/sync-transaction-callback -- verifies the runtime nesting guard
        runInTransaction(db, () => undefined);
      }); },
    ).toThrow(TransactionMisuseError);
    expect(count()).toBe(0);
  });

  it('uses BEGIN IMMEDIATE so uncommitted writes are invisible to other connections', () => {
    const temp: TempDir = createTempDir();
    try {
      const path = temp.path('isolation.db');
      const writer = new DatabaseSync(path);
      configureConnection(writer);
      writer.exec('CREATE TABLE t (v INTEGER NOT NULL) STRICT');
      const reader = new DatabaseSync(path);

      runInTransaction(writer, () => {
        writer.exec('INSERT INTO t VALUES (1)');
        expect(scalar(reader, 'SELECT count(*) FROM t')).toBe(0);
      });
      expect(scalar(reader, 'SELECT count(*) FROM t')).toBe(1);

      reader.close();
      writer.close();
    } finally {
      temp.cleanup();
    }
  });
});

/* eslint-disable shoplite/sync-transaction-callback -- these tests deliberately misuse the helper */
describe('runInTransaction misuse', () => {
  it('rejects async callbacks at compile time and at runtime', () => {
    // @ts-expect-error An async callback is not assignable: its Promise result maps to `never`.
    expect(() => runInTransaction(db, async () => 1)).toThrow(TransactionMisuseError); // eslint-disable-line @typescript-eslint/require-await -- deliberately async
    expect(db.isTransaction).toBe(false);
  });

  it('rejects a Promise-returning callback at compile time', () => {
    // @ts-expect-error A callback returning a Promise is not assignable.
    expect(() => runInTransaction(db, () => Promise.resolve('x'))).toThrow(TransactionMisuseError);
  });

  it('rolls back on a Promise-like result and does not leak an unhandled rejection', () => {
    const smuggled = (): unknown => {
      db.exec('INSERT INTO t VALUES (1)');
      return Promise.reject(new Error('abandoned async work'));
    };

    // The cast simulates an escape hatch around the type check; the runtime guard is the last line of defense.
    expect(() => runInTransaction(db, smuggled as () => number)).toThrow(
      /rolled back, but asynchronous work that already started was not cancelled/,
    );
    expect(count()).toBe(0);
    expect(db.isTransaction).toBe(false);
  });
});
/* eslint-enable shoplite/sync-transaction-callback */

describe('assertInTransaction', () => {
  it('throws outside a transaction and passes inside one', () => {
    expect(() => {
      assertInTransaction(db, 'operation');
    }).toThrow(TransactionMisuseError);
    runInTransaction(db, () => {
      assertInTransaction(db, 'operation');
    });
  });
});
