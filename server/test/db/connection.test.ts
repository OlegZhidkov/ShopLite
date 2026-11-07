import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureConnection, DatabaseOpenError, openDatabase } from '../../src/db/connection.ts';
import { EXPECTED_SCHEMA_VERSION } from '../../src/db/schema-version.ts';
import { migrate } from '../../tools/db/migrate.ts';
import { createTempDir, scalar, type TempDir } from '../helpers/test-db.ts';

let temp: TempDir;

beforeEach(() => {
  temp = createTempDir();
});

afterEach(() => {
  temp.cleanup();
});

function createMigratedFile(name: string): string {
  const path = temp.path(name);
  const db = new DatabaseSync(path);
  configureConnection(db);
  migrate(db);
  db.close();
  return path;
}

describe('configureConnection', () => {
  it('applies the required pragmas', () => {
    const db = new DatabaseSync(temp.path('pragmas.db'));
    configureConnection(db);

    expect(scalar(db, 'PRAGMA foreign_keys')).toBe(1);
    expect(scalar(db, 'PRAGMA busy_timeout')).toBe(5000);
    expect(scalar(db, 'PRAGMA journal_mode')).toBe('delete');
    expect(scalar(db, 'PRAGMA synchronous')).toBe(2); // FULL
    expect(scalar(db, 'PRAGMA trusted_schema')).toBe(0);
    db.close();
  });
});

describe('openDatabase', () => {
  it('opens a migrated database with the expected schema version', () => {
    const path = createMigratedFile('app.db');
    const db = openDatabase(path);

    expect(scalar(db, 'PRAGMA user_version')).toBe(EXPECTED_SCHEMA_VERSION);
    expect(scalar(db, 'PRAGMA foreign_keys')).toBe(1);
    db.close();
  });

  it('refuses a missing file and does not create one', () => {
    const path = temp.path('missing.db');

    expect(() => openDatabase(path)).toThrow(DatabaseOpenError);
    expect(existsSync(path)).toBe(false);
  });

  it.each([':memory:', '', '   '])('refuses the non-file path %j', (path) => {
    expect(() => openDatabase(path)).toThrow(DatabaseOpenError);
  });

  it('refuses a database with an unexpected schema version', () => {
    const path = temp.path('empty.db');
    new DatabaseSync(path).close();

    expect(() => openDatabase(path)).toThrow(/Unexpected database schema version 0/);
  });

  it('opens read-only connections that reject writes', () => {
    const path = createMigratedFile('ro.db');
    const db = openDatabase(path, { readOnly: true });

    expect(() => { db.exec("INSERT INTO categories (name, active, created_at) VALUES ('X', 1, 'now')"); }).toThrow(
      /readonly/,
    );
    db.close();
  });
});
