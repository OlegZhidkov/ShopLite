import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { configureConnection } from '../../src/db/connection.ts';
import { migrate } from '../../tools/db/migrate.ts';
import { seedDatabase } from '../../tools/db/seed.ts';

/** In-memory database with the full schema applied. */
export function createMigratedDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  configureConnection(db);
  migrate(db);
  return db;
}

/** In-memory database with the schema and the deterministic seed. */
export function createSeededDatabase(): DatabaseSync {
  const db = createMigratedDatabase();
  seedDatabase(db);
  return db;
}

export interface TempDir {
  readonly dir: string;
  path(name: string): string;
  cleanup(): void;
}

export function createTempDir(): TempDir {
  const dir = mkdtempSync(join(tmpdir(), 'shoplite-test-'));
  return {
    dir,
    path: (name) => join(dir, name),
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Runs a scalar query (first column of the first row). */
export function scalar(db: DatabaseSync, sql: string, ...params: (string | number | null)[]): unknown {
  const row = db.prepare(sql).get(...params);
  return row === undefined ? undefined : Object.values(row)[0];
}

export const T0 = '2026-03-01T12:00:00.000Z';
