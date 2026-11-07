import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureConnection } from '../../src/db/connection.ts';
import { buildSnapshot, manifestPathFor, type BuildSnapshotResult } from '../../tools/db/build-snapshot.ts';
import { fileSha256 } from '../../tools/db/canonical.ts';
import { restoreSnapshot, RestoreError } from '../../tools/db/restore-snapshot.ts';
import { verifyDatabaseFile } from '../../tools/db/verify-db.ts';
import { createTempDir, type TempDir } from '../helpers/test-db.ts';

let temp: TempDir;
let built: BuildSnapshotResult;

beforeEach(() => {
  temp = createTempDir();
  built = buildSnapshot({ out: temp.path('golden.db') });
});

afterEach(() => {
  temp.cleanup();
});

/** Restores the golden snapshot to a writable run database. */
function restoreTo(name: string): string {
  const target = temp.path(name);
  restoreSnapshot({ snapshot: built.snapshotPath, manifest: built.manifestPath, target });
  return target;
}

/** Applies a direct modification to a run database. */
function tamper(path: string, sql: string): void {
  const db = new DatabaseSync(path);
  configureConnection(db);
  db.exec(sql);
  db.close();
}

function verify(path: string): ReturnType<typeof verifyDatabaseFile> {
  return verifyDatabaseFile({ db: path, manifest: built.manifestPath });
}

describe('buildSnapshot', () => {
  it('writes a read-only snapshot and manifest that verify', () => {
    expect(statSync(built.snapshotPath).mode & 0o222).toBe(0);
    expect(statSync(built.manifestPath).mode & 0o222).toBe(0);
    expect(built.manifestPath).toBe(manifestPathFor(built.snapshotPath));

    const report = verify(built.snapshotPath);
    expect(report).toEqual({ ok: true, failures: [], fileChecksumMatches: true });
  });

  it('records the schema, every table and the seed invariants', () => {
    const { manifest } = built;

    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.migrations.map((m) => m.name)).toEqual(['0001_initial_schema.sql']);
    expect(Object.keys(manifest.tables)).toEqual([
      'cart_items',
      'carts',
      'categories',
      'customers',
      'order_items',
      'orders',
      'products',
      'schema_migrations',
      'sessions',
    ]);
    expect(manifest.tables.products?.rowCount).toBe(12);
    expect(manifest.seedInvariants).toContain('seeded_stock_is_post_order');
  });

  it('never writes passwords into the manifest', () => {
    const text = readFileSync(built.manifestPath, 'utf8');

    expect(/password|scrypt\$/i.test(text)).toBe(false);
  });

  it('refuses to overwrite an existing snapshot', () => {
    expect(() => buildSnapshot({ out: built.snapshotPath })).toThrow(/Refusing to overwrite/);
  });

  it('is reproducible: two builds produce byte-identical manifests and files', () => {
    const second = buildSnapshot({ out: temp.path('second.db') });

    expect(readFileSync(second.manifestPath, 'utf8')).toBe(readFileSync(built.manifestPath, 'utf8'));
    expect(fileSha256(second.snapshotPath)).toBe(fileSha256(built.snapshotPath));
  });
});

describe('logical verification detects changes', () => {
  it('a changed stock value', () => {
    const run = restoreTo('run.db');
    tamper(run, 'UPDATE products SET stock = stock - 1 WHERE id = 1');

    const report = verify(run);
    expect(report.ok).toBe(false);
    expect(report.failures).toContain('table products: row contents differ');
    expect(report.failures.some((f) => f.startsWith('seed invariant seeded_stock_is_post_order'))).toBe(true);
  });

  it('an added index (schema change)', () => {
    const run = restoreTo('run.db');
    tamper(run, 'CREATE INDEX ix_extra ON products (price_cents)');

    expect(verify(run).failures).toContain('schema_hash: schema differs from manifest');
  });

  it('an added session row', () => {
    const run = restoreTo('run.db');
    tamper(run, `INSERT INTO sessions VALUES ('${'b'.repeat(64)}', 1, 'x', 'x', 'x', 'x')`);

    const failures = verify(run).failures;
    expect(failures).toContain('table sessions: row count 1, expected 0');
    expect(failures.some((f) => f.startsWith('seed invariant no_sessions'))).toBe(true);
  });

  it('a tampered order total', () => {
    const run = restoreTo('run.db');
    tamper(run, 'UPDATE orders SET total_cents = 1 WHERE id = 1');

    expect(verify(run).failures).toContain('table orders: row contents differ');
    const consistency = verifyDatabaseFile({ db: run, consistency: true });
    expect(consistency.ok).toBe(false);
    expect(consistency.failures.some((f) => f.startsWith('order_totals_match_items'))).toBe(true);
  });

  it('a file-level change that keeps the data identical is still a logical pass', () => {
    const run = restoreTo('run.db');
    tamper(run, 'VACUUM');

    expect(verify(run).ok).toBe(true);
  });
});

describe('consistency mode', () => {
  it('passes on the seed state', () => {
    expect(verifyDatabaseFile({ db: built.snapshotPath, consistency: true })).toEqual({
      ok: true,
      failures: [],
      fileChecksumMatches: null,
    });
  });

  it('requires exactly one verification mode', () => {
    expect(() => verifyDatabaseFile({ db: built.snapshotPath })).toThrow(/exactly one/);
    expect(() => verifyDatabaseFile({ db: built.snapshotPath, manifest: built.manifestPath, consistency: true })).toThrow(
      /exactly one/,
    );
  });
});

describe('restoreSnapshot', () => {
  it('restores a run database that verifies and is writable', () => {
    const run = restoreTo('run.db');

    expect(verify(run).ok).toBe(true);
    expect(statSync(run).mode & 0o200).not.toBe(0);
  });

  it('replaces a modified run database with the snapshot state', () => {
    const run = restoreTo('run.db');
    tamper(run, 'DELETE FROM order_items; DELETE FROM orders;');
    expect(verify(run).ok).toBe(false);

    restoreSnapshot({ snapshot: built.snapshotPath, manifest: built.manifestPath, target: run });
    expect(verify(run).ok).toBe(true);
  });

  it('never modifies the snapshot', () => {
    const before = fileSha256(built.snapshotPath);
    restoreTo('run.db');

    expect(fileSha256(built.snapshotPath)).toBe(before);
  });

  it('leaves no temporary files behind', () => {
    restoreTo('run.db');

    expect(readdirSync(temp.dir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it.each(['-journal', '-wal', '-shm'])('refuses when the target has a %s sidecar file', (suffix) => {
    const run = restoreTo('run.db');
    writeFileSync(`${run}${suffix}`, '');

    expect(() => {
      restoreSnapshot({ snapshot: built.snapshotPath, manifest: built.manifestPath, target: run });
    }).toThrow(RestoreError);
  });

  it('refuses a snapshot that does not match its manifest, leaving the target untouched', () => {
    const fake = restoreTo('fake-snapshot.db');
    tamper(fake, 'UPDATE products SET price_cents = 1 WHERE id = 1');
    const target = temp.path('target.db');

    expect(() => {
      restoreSnapshot({ snapshot: fake, manifest: built.manifestPath, target });
    }).toThrow(/Snapshot failed verification/);
    expect(existsSync(target)).toBe(false);
  });

  it('refuses to restore a snapshot onto itself', () => {
    expect(() => {
      restoreSnapshot({ snapshot: built.snapshotPath, manifest: built.manifestPath, target: built.snapshotPath });
    }).toThrow(/must not be the snapshot/);
  });
});
