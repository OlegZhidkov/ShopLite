import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureConnection } from '../../src/db/connection.ts';
import { EXPECTED_SCHEMA_VERSION } from '../../src/db/schema-version.ts';
import { loadMigrations, migrate, MigrationError, sha256Hex, type MigrationFile } from '../../tools/db/migrate.ts';
import { createTempDir, scalar, type TempDir } from '../helpers/test-db.ts';

let db: DatabaseSync;
let temp: TempDir;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  configureConnection(db);
  temp = createTempDir();
});

afterEach(() => {
  db.close();
  temp.cleanup();
});

function migration(id: number, name: string, sql: string): MigrationFile {
  return { id, name, sql, checksum: sha256Hex(sql) };
}

const BOOTSTRAP = migration(
  1,
  '0001_bootstrap.sql',
  'CREATE TABLE schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, checksum TEXT NOT NULL) STRICT;',
);

describe('loadMigrations', () => {
  it('loads the repository migrations in order with checksums', () => {
    const migrations = loadMigrations();

    expect(migrations.map((m) => m.name)).toEqual(['0001_initial_schema.sql']);
    expect(migrations[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(migrations.length).toBe(EXPECTED_SCHEMA_VERSION);
  });

  it('rejects a numbering gap', () => {
    writeFileSync(temp.path('0001_a.sql'), 'SELECT 1;');
    writeFileSync(temp.path('0003_c.sql'), 'SELECT 1;');

    expect(() => loadMigrations(temp.dir)).toThrow(/numbering gap/);
  });

  it('rejects an invalid file name', () => {
    writeFileSync(temp.path('1_bad name.sql'), 'SELECT 1;');

    expect(() => loadMigrations(temp.dir)).toThrow(/Invalid migration file name/);
  });
});

describe('migrate', () => {
  it('applies the schema to an empty database and sets user_version', () => {
    const result = migrate(db);

    expect(result.applied).toEqual(['0001_initial_schema.sql']);
    expect(result.schemaVersion).toBe(EXPECTED_SCHEMA_VERSION);
    expect(scalar(db, 'PRAGMA user_version')).toBe(EXPECTED_SCHEMA_VERSION);
    expect(scalar(db, 'SELECT count(*) FROM schema_migrations')).toBe(1);
  });

  it('is a no-op when run again', () => {
    migrate(db);
    const again = migrate(db);

    expect(again.applied).toEqual([]);
    expect(scalar(db, 'SELECT count(*) FROM schema_migrations')).toBe(1);
  });

  it('detects a modified applied migration', () => {
    migrate(db, [BOOTSTRAP]);
    const modified = { ...BOOTSTRAP, checksum: sha256Hex(`${BOOTSTRAP.sql} -- edited`) };

    expect(() => migrate(db, [modified])).toThrow(/has been modified/);
  });

  it('detects an applied migration that is no longer present', () => {
    migrate(db, [BOOTSTRAP]);

    expect(() => migrate(db, [])).toThrow(/is not present/);
  });

  it('detects a schema version that does not match the applied migrations', () => {
    migrate(db, [BOOTSTRAP]);
    db.exec('PRAGMA user_version = 5');

    expect(() => migrate(db, [BOOTSTRAP])).toThrow(MigrationError);
  });

  it('rolls back a failing migration completely', () => {
    const failing = migration(2, '0002_broken.sql', 'CREATE TABLE half_done (a INTEGER) STRICT; THIS IS NOT SQL;');

    expect(() => migrate(db, [BOOTSTRAP, failing])).toThrow();
    expect(scalar(db, 'PRAGMA user_version')).toBe(1);
    expect(scalar(db, "SELECT count(*) FROM sqlite_schema WHERE name = 'half_done'")).toBe(0);
    expect(scalar(db, 'SELECT count(*) FROM schema_migrations')).toBe(1);
  });
});
