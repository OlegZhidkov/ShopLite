import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';

/**
 * Canonical, content-based digests of a database. These drive logical
 * verification; the file checksum is recorded only as a secondary signal.
 */

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function assertIdentifier(name: string): string {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`Unexpected identifier: ${name}`);
  }
  return name;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function fileSha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Hash of all schema objects (tables, indexes, triggers, views), whitespace-normalized. */
export function schemaHash(db: DatabaseSync): string {
  const rows = db
    .prepare(`
      SELECT type, name, tbl_name, sql FROM sqlite_schema
      WHERE name NOT LIKE 'sqlite_%'
      ORDER BY type, name
    `)
    .all()
    .map((row) => [
      String(row.type),
      String(row.name),
      String(row.tbl_name),
      row.sql === null ? null : String(row.sql).replace(/\s+/g, ' ').trim(),
    ]);
  return sha256(JSON.stringify(rows));
}

export function listTables(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => assertIdentifier(String(row.name)));
}

function canonicalValue(value: unknown): unknown {
  if (value === null || typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'bigint') {
    return { bigint: value.toString() };
  }
  if (value instanceof Uint8Array) {
    return { blob: Buffer.from(value).toString('hex') };
  }
  throw new Error(`Unsupported SQLite value type: ${typeof value}`);
}

export interface TableDigest {
  readonly rowCount: number;
  readonly rowsHash: string;
}

/**
 * Row count plus SHA-256 of every row as canonical JSON: columns in definition
 * order (including generated columns), rows ordered by primary key.
 */
export function tableDigest(db: DatabaseSync, table: string): TableDigest {
  const name = assertIdentifier(table);
  const columns = db.prepare(`PRAGMA table_xinfo(${name})`).all();
  const columnNames = columns.map((column) => assertIdentifier(String(column.name)));
  const primaryKey = columns
    .filter((column) => Number(column.pk) > 0)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((column) => assertIdentifier(String(column.name)));
  const orderBy = (primaryKey.length > 0 ? primaryKey : columnNames).join(', ');

  const lines = db
    .prepare(`SELECT ${columnNames.join(', ')} FROM ${name} ORDER BY ${orderBy}`)
    .all()
    .map((row) => JSON.stringify(columnNames.map((column) => canonicalValue(row[column]))));

  return { rowCount: lines.length, rowsHash: sha256(lines.join('\n')) };
}
