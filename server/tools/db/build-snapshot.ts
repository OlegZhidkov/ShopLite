import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { BUSY_TIMEOUT_MS, configureConnection, openDatabase } from '../../src/db/connection.ts';
import { integrityChecks } from './invariants.ts';
import { createManifest, serializeManifest, type Manifest } from './manifest.ts';
import { loadMigrations, migrate, type MigrationFile } from './migrate.ts';
import { seedDatabase } from './seed.ts';

export function manifestPathFor(snapshotPath: string): string {
  return `${snapshotPath}.manifest.json`;
}

export interface BuildSnapshotOptions {
  readonly out: string;
  readonly migrations?: readonly MigrationFile[];
}

export interface BuildSnapshotResult {
  readonly snapshotPath: string;
  readonly manifestPath: string;
  readonly manifest: Manifest;
}

/**
 * Builds a golden snapshot: migrations + seed in a temporary database, then
 * VACUUM INTO the target. The snapshot and its manifest are made read-only.
 * Refuses to overwrite existing files.
 */
export function buildSnapshot(options: BuildSnapshotOptions): BuildSnapshotResult {
  const snapshotPath = resolve(options.out);
  const manifestPath = manifestPathFor(snapshotPath);
  if (existsSync(snapshotPath) || existsSync(manifestPath)) {
    throw new Error(`Refusing to overwrite existing snapshot or manifest: ${snapshotPath}`);
  }

  const workDir = mkdtempSync(join(tmpdir(), 'shoplite-snapshot-'));
  try {
    const workDb = new DatabaseSync(join(workDir, 'build.db'), { timeout: BUSY_TIMEOUT_MS });
    try {
      configureConnection(workDb);
      migrate(workDb, options.migrations ?? loadMigrations());
      seedDatabase(workDb);
      const failures = integrityChecks(workDb).filter((result) => !result.passed);
      if (failures.length > 0) {
        throw new Error(`Snapshot build failed integrity checks: ${failures.map((f) => f.name).join(', ')}`);
      }
      workDb.prepare('VACUUM INTO ?').run(snapshotPath);
    } finally {
      workDb.close();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  const snapshotDb = openDatabase(snapshotPath, { readOnly: true });
  let manifest: Manifest;
  try {
    manifest = createManifest(snapshotDb, snapshotPath);
  } finally {
    snapshotDb.close();
  }

  writeFileSync(manifestPath, serializeManifest(manifest), { flag: 'wx' });
  chmodSync(snapshotPath, 0o444);
  chmodSync(manifestPath, 0o444);
  return { snapshotPath, manifestPath, manifest };
}

function main(): void {
  const { values } = parseArgs({ options: { out: { type: 'string' } }, strict: true });
  if (values.out === undefined) {
    console.error('Usage: build-snapshot --out <snapshot.db>');
    process.exitCode = 2;
    return;
  }
  const result = buildSnapshot({ out: values.out });
  console.log(`snapshot: ${result.snapshotPath}`);
  console.log(`manifest: ${result.manifestPath}`);
  console.log(`schema version: ${String(result.manifest.schemaVersion)}`);
  for (const [table, digest] of Object.entries(result.manifest.tables)) {
    console.log(`  ${table.padEnd(18)} ${String(digest.rowCount).padStart(3)} rows  ${digest.rowsHash.slice(0, 16)}`);
  }
}

if (import.meta.main) {
  main();
}
