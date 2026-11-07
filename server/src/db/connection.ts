import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { EXPECTED_SCHEMA_VERSION } from './schema-version.ts';

export const BUSY_TIMEOUT_MS = 5000;

export class DatabaseOpenError extends Error {
  override name = 'DatabaseOpenError';
}

/**
 * Applies the required connection settings (Build Specification §5.1).
 * Read-only connections keep the file's journal mode and do not change it.
 */
export function configureConnection(db: DatabaseSync, options: { readOnly?: boolean } = {}): void {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)}`);
  db.exec('PRAGMA trusted_schema = OFF');
  if (options.readOnly !== true) {
    db.exec('PRAGMA journal_mode = DELETE');
    db.exec('PRAGMA synchronous = FULL');
  }
}

export function readSchemaVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get();
  const version = row?.user_version;
  if (typeof version !== 'number') {
    throw new DatabaseOpenError('Unable to read PRAGMA user_version.');
  }
  return version;
}

export interface OpenDatabaseOptions {
  readonly readOnly?: boolean;
  /** Schema version the database must have. Defaults to EXPECTED_SCHEMA_VERSION. */
  readonly expectedSchemaVersion?: number;
}

/**
 * Opens an existing ShopLite database for the application.
 *
 * - Refuses to open a file that does not exist (SQLite would otherwise create an empty one).
 * - Refuses a database whose schema version is not the expected one.
 * - Never runs migrations or seeding.
 */
export function openDatabase(path: string, options: OpenDatabaseOptions = {}): DatabaseSync {
  if (path === ':memory:' || path.trim() === '') {
    throw new DatabaseOpenError('A database file path is required.');
  }
  if (!existsSync(path)) {
    throw new DatabaseOpenError(`Database file does not exist: ${path}`);
  }

  const readOnly = options.readOnly === true;
  const db = new DatabaseSync(path, { readOnly, timeout: BUSY_TIMEOUT_MS });
  try {
    configureConnection(db, { readOnly });
    const expected = options.expectedSchemaVersion ?? EXPECTED_SCHEMA_VERSION;
    const actual = readSchemaVersion(db);
    if (actual !== expected) {
      throw new DatabaseOpenError(
        `Unexpected database schema version ${String(actual)} (expected ${String(expected)}).`,
      );
    }
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}
