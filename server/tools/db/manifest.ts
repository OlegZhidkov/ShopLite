import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { readSchemaVersion } from '../../src/db/connection.ts';
import { fileSha256, listTables, schemaHash, tableDigest } from './canonical.ts';
import { consistencyChecks, integrityChecks, seedInvariants, type CheckResult } from './invariants.ts';

export const MANIFEST_FORMAT_VERSION = 1;

const manifestSchema = z.strictObject({
  formatVersion: z.literal(MANIFEST_FORMAT_VERSION),
  schemaVersion: z.number().int(),
  sqliteVersion: z.string(),
  migrations: z.array(z.strictObject({ id: z.number().int(), name: z.string(), checksum: z.string() })),
  schemaHash: z.string(),
  tables: z.record(z.string(), z.strictObject({ rowCount: z.number().int(), rowsHash: z.string() })),
  seedInvariants: z.array(z.string()),
  fileSha256: z.string(),
});

export type Manifest = z.infer<typeof manifestSchema>;

/** Builds the logical manifest of a database file (opened read-only by the caller). */
export function createManifest(db: DatabaseSync, filePath: string): Manifest {
  const sqliteVersion = String(db.prepare('SELECT sqlite_version() AS v').get()?.v);
  const migrations = db
    .prepare('SELECT id, name, checksum FROM schema_migrations ORDER BY id')
    .all()
    .map((row) => ({ id: Number(row.id), name: String(row.name), checksum: String(row.checksum) }));
  const tables: Record<string, { rowCount: number; rowsHash: string }> = {};
  for (const table of listTables(db)) {
    tables[table] = tableDigest(db, table);
  }
  return {
    formatVersion: MANIFEST_FORMAT_VERSION,
    schemaVersion: readSchemaVersion(db),
    sqliteVersion,
    migrations,
    schemaHash: schemaHash(db),
    tables,
    seedInvariants: seedInvariants(db).map((result) => result.name),
    fileSha256: fileSha256(filePath),
  };
}

/** Stable, byte-identical serialization (fixed key order, trailing newline). */
export function serializeManifest(manifest: Manifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function readManifest(path: string): Manifest {
  return manifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export interface VerificationReport {
  readonly ok: boolean;
  readonly failures: readonly string[];
  /** Informational only: logical checks decide pass/fail. */
  readonly fileChecksumMatches: boolean | null;
}

function failedChecks(results: readonly CheckResult[]): string[] {
  return results
    .filter((result) => !result.passed)
    .map((result) => (result.detail === undefined ? result.name : `${result.name}: ${result.detail}`));
}

/**
 * Logical verification against a manifest: schema, every table's rows,
 * structural integrity and the seed invariants. Never prints row contents.
 */
export function verifyAgainstManifest(db: DatabaseSync, manifest: Manifest, filePath?: string): VerificationReport {
  const failures: string[] = [];

  failures.push(...failedChecks(integrityChecks(db)));

  const version = readSchemaVersion(db);
  if (version !== manifest.schemaVersion) {
    failures.push(`schema_version: manifest ${String(manifest.schemaVersion)}, database ${String(version)}`);
  }
  if (schemaHash(db) !== manifest.schemaHash) {
    failures.push('schema_hash: schema differs from manifest');
  }

  const actualTables = listTables(db);
  const expectedTables = Object.keys(manifest.tables).sort();
  for (const table of expectedTables.filter((t) => !actualTables.includes(t))) {
    failures.push(`table ${table}: missing`);
  }
  for (const table of actualTables.filter((t) => !expectedTables.includes(t))) {
    failures.push(`table ${table}: not in manifest`);
  }
  for (const table of actualTables.filter((t) => expectedTables.includes(t))) {
    const expected = manifest.tables[table];
    const actual = tableDigest(db, table);
    if (expected === undefined) {
      continue;
    }
    if (actual.rowCount !== expected.rowCount) {
      failures.push(`table ${table}: row count ${String(actual.rowCount)}, expected ${String(expected.rowCount)}`);
    } else if (actual.rowsHash !== expected.rowsHash) {
      failures.push(`table ${table}: row contents differ`);
    }
  }

  failures.push(...failedChecks(seedInvariants(db)).map((failure) => `seed invariant ${failure}`));

  return {
    ok: failures.length === 0,
    failures,
    fileChecksumMatches: filePath === undefined ? null : fileSha256(filePath) === manifest.fileSha256,
  };
}

/** Consistency rules that hold in any valid state (used for run evidence). */
export function verifyConsistency(db: DatabaseSync): VerificationReport {
  const failures = failedChecks(consistencyChecks(db));
  return { ok: failures.length === 0, failures, fileChecksumMatches: null };
}
