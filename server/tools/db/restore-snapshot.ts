import { randomBytes } from 'node:crypto';
import { chmodSync, constants, copyFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from '../../src/db/connection.ts';
import { readManifest, verifyAgainstManifest, type Manifest } from './manifest.ts';

export class RestoreError extends Error {
  override name = 'RestoreError';
}

const SIDECAR_SUFFIXES = ['-journal', '-wal', '-shm'];

function verifyFile(path: string, manifest: Manifest, label: string): void {
  const db = openDatabase(path, { readOnly: true, expectedSchemaVersion: manifest.schemaVersion });
  try {
    const report = verifyAgainstManifest(db, manifest);
    if (!report.ok) {
      throw new RestoreError(`${label} failed verification: ${report.failures.join('; ')}`);
    }
  } finally {
    db.close();
  }
}

export interface RestoreOptions {
  readonly snapshot: string;
  readonly manifest: string;
  readonly target: string;
}

/**
 * Restores a snapshot to a run database:
 * 1. Verifies the snapshot (opened read-only; it is never written).
 * 2. Refuses if the target has SQLite sidecar files (a server may still be using it).
 * 3. Copies to a temporary file next to the target and verifies the copy.
 * 4. Atomically renames the copy over the target.
 *
 * The server must be stopped before restoring (evaluator tooling, Phase 5).
 */
export function restoreSnapshot(options: RestoreOptions): void {
  const snapshot = resolve(options.snapshot);
  const target = resolve(options.target);
  if (snapshot === target) {
    throw new RestoreError('Target must not be the snapshot itself.');
  }
  const manifest = readManifest(options.manifest);

  verifyFile(snapshot, manifest, 'Snapshot');

  for (const suffix of SIDECAR_SUFFIXES) {
    if (existsSync(`${target}${suffix}`)) {
      throw new RestoreError(`Refusing to restore: ${basename(target)}${suffix} exists (is a server still running?).`);
    }
  }

  const temp = join(dirname(target), `.${basename(target)}.restore-${randomBytes(6).toString('hex')}.tmp`);
  try {
    copyFileSync(snapshot, temp, constants.COPYFILE_EXCL);
    chmodSync(temp, 0o644);
    verifyFile(temp, manifest, 'Restored copy');
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
}

function main(): void {
  const { values } = parseArgs({
    options: { snapshot: { type: 'string' }, manifest: { type: 'string' }, target: { type: 'string' } },
    strict: true,
  });
  if (values.snapshot === undefined || values.manifest === undefined || values.target === undefined) {
    console.error('Usage: restore-snapshot --snapshot <file> --manifest <file> --target <file>');
    process.exitCode = 2;
    return;
  }
  restoreSnapshot({ snapshot: values.snapshot, manifest: values.manifest, target: values.target });
  console.log(`restored: ${resolve(values.target)} (verified against manifest)`);
}

if (import.meta.main) {
  main();
}
