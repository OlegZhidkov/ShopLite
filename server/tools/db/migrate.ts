import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { readSchemaVersion } from '../../src/db/connection.ts';
import { runInTransaction } from '../../src/db/transaction.ts';

/** Default location: server/db/migrations/ (outside src/, never packaged). */
export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations/', import.meta.url));

const MIGRATION_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export interface MigrationFile {
  readonly id: number;
  readonly name: string;
  readonly sql: string;
  readonly checksum: string;
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/** Loads migration files in order. Numbering must be contiguous from 0001. */
export function loadMigrations(dir: string = DEFAULT_MIGRATIONS_DIR): MigrationFile[] {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const migrations: MigrationFile[] = [];
  for (const file of files) {
    const match = MIGRATION_FILE.exec(file);
    if (match?.[1] === undefined) {
      throw new MigrationError(`Invalid migration file name: ${file}`);
    }
    const id = Number(match[1]);
    const expectedId = migrations.length + 1;
    if (id !== expectedId) {
      throw new MigrationError(`Migration numbering gap: expected ${String(expectedId).padStart(4, '0')}, found ${file}`);
    }
    const content = readFileSync(join(dir, file));
    migrations.push({ id, name: file, sql: content.toString('utf8'), checksum: sha256Hex(content) });
  }
  return migrations;
}

interface AppliedMigration {
  readonly id: number;
  readonly name: string;
  readonly checksum: string;
}

function readApplied(db: DatabaseSync): AppliedMigration[] {
  const table = db
    .prepare("SELECT 1 AS present FROM sqlite_schema WHERE type = 'table' AND name = 'schema_migrations'")
    .get();
  if (table === undefined) {
    return [];
  }
  return db
    .prepare('SELECT id, name, checksum FROM schema_migrations ORDER BY id')
    .all()
    .map((row) => ({
      id: Number(row.id),
      name: String(row.name),
      checksum: String(row.checksum),
    }));
}

export interface MigrateResult {
  readonly applied: readonly string[];
  readonly schemaVersion: number;
}

/**
 * Applies pending migrations, each in its own transaction, recording its
 * checksum and setting PRAGMA user_version. Stops if an applied migration was
 * changed, is no longer present, or the schema version is inconsistent.
 */
export function migrate(db: DatabaseSync, migrations: readonly MigrationFile[] = loadMigrations()): MigrateResult {
  const applied = readApplied(db);

  for (const record of applied) {
    const file = migrations.find((migration) => migration.id === record.id);
    if (file === undefined) {
      throw new MigrationError(`Applied migration ${record.name} is not present in the migrations directory.`);
    }
    if (file.name !== record.name || file.checksum !== record.checksum) {
      throw new MigrationError(`Applied migration ${record.name} has been modified (checksum mismatch).`);
    }
  }

  const version = readSchemaVersion(db);
  if (version !== applied.length) {
    throw new MigrationError(
      `Schema version ${String(version)} does not match ${String(applied.length)} applied migrations.`,
    );
  }

  const newlyApplied: string[] = [];
  for (const migration of migrations.slice(applied.length)) {
    runInTransaction(db, () => {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (id, name, checksum) VALUES (?, ?, ?)').run(
        migration.id,
        migration.name,
        migration.checksum,
      );
      db.exec(`PRAGMA user_version = ${String(migration.id)}`);
    });
    newlyApplied.push(migration.name);
  }

  return { applied: newlyApplied, schemaVersion: readSchemaVersion(db) };
}
