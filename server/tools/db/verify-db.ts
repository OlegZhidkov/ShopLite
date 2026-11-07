import { parseArgs } from 'node:util';
import { EXPECTED_SCHEMA_VERSION } from '../../src/db/schema-version.ts';
import { openDatabase } from '../../src/db/connection.ts';
import { readManifest, verifyAgainstManifest, verifyConsistency, type VerificationReport } from './manifest.ts';

export interface VerifyOptions {
  readonly db: string;
  readonly manifest?: string;
  readonly consistency?: boolean;
}

/** Opens the database read-only and verifies it. Never modifies the file. */
export function verifyDatabaseFile(options: VerifyOptions): VerificationReport {
  if ((options.manifest === undefined) === (options.consistency !== true)) {
    throw new Error('Specify exactly one of --manifest <file> or --consistency.');
  }
  const manifest = options.manifest === undefined ? undefined : readManifest(options.manifest);
  const db = openDatabase(options.db, {
    readOnly: true,
    expectedSchemaVersion: manifest?.schemaVersion ?? EXPECTED_SCHEMA_VERSION,
  });
  try {
    return manifest === undefined ? verifyConsistency(db) : verifyAgainstManifest(db, manifest, options.db);
  } finally {
    db.close();
  }
}

function main(): void {
  const { values } = parseArgs({
    options: { db: { type: 'string' }, manifest: { type: 'string' }, consistency: { type: 'boolean' } },
    strict: true,
  });
  if (values.db === undefined) {
    console.error('Usage: verify-db --db <file> (--manifest <file> | --consistency)');
    process.exitCode = 2;
    return;
  }
  const options: VerifyOptions =
    values.manifest === undefined
      ? { db: values.db, consistency: values.consistency === true }
      : { db: values.db, manifest: values.manifest, consistency: values.consistency === true };
  const report = verifyDatabaseFile(options);
  console.log(`result: ${report.ok ? 'PASS' : 'FAIL'}`);
  for (const failure of report.failures) {
    console.log(`  - ${failure}`);
  }
  if (report.fileChecksumMatches !== null) {
    console.log(`file checksum (secondary): ${report.fileChecksumMatches ? 'matches' : 'differs'}`);
  }
  process.exitCode = report.ok ? 0 : 1;
}

if (import.meta.main) {
  main();
}
