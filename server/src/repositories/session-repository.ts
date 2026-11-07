import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { num, str, type Row } from '../db/row.ts';
import type { SessionRecord } from '../domain/types.ts';

const SESSION_COLUMNS = `
  token_hash, customer_id, created_at, last_seen_at, idle_expires_at, absolute_expires_at
`;

function toSession(row: Row): SessionRecord {
  return {
    tokenHash: str(row, 'token_hash'),
    customerId: num(row, 'customer_id'),
    createdAt: str(row, 'created_at'),
    lastSeenAt: str(row, 'last_seen_at'),
    idleExpiresAt: str(row, 'idle_expires_at'),
    absoluteExpiresAt: str(row, 'absolute_expires_at'),
  };
}

/** Sessions are stored by the SHA-256 hash of the token; the raw token is never stored. */
export class SessionRepository {
  readonly #insert: StatementSync;
  readonly #find: StatementSync;
  readonly #touch: StatementSync;
  readonly #delete: StatementSync;
  readonly #deleteExpired: StatementSync;

  constructor(db: DatabaseSync) {
    this.#insert = db.prepare(`
      INSERT INTO sessions (${SESSION_COLUMNS})
      VALUES (:tokenHash, :customerId, :createdAt, :lastSeenAt, :idleExpiresAt, :absoluteExpiresAt)
    `);
    this.#find = db.prepare(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE token_hash = :tokenHash`);
    this.#touch = db.prepare(`
      UPDATE sessions SET last_seen_at = :lastSeenAt, idle_expires_at = :idleExpiresAt
      WHERE token_hash = :tokenHash
    `);
    this.#delete = db.prepare('DELETE FROM sessions WHERE token_hash = :tokenHash');
    this.#deleteExpired = db.prepare(
      'DELETE FROM sessions WHERE idle_expires_at <= :now OR absolute_expires_at <= :now',
    );
  }

  insert(session: SessionRecord): void {
    this.#insert.run({ ...session });
  }

  findByTokenHash(tokenHash: string): SessionRecord | undefined {
    const row = this.#find.get({ tokenHash });
    return row === undefined ? undefined : toSession(row);
  }

  touch(tokenHash: string, lastSeenAt: string, idleExpiresAt: string): boolean {
    return this.#touch.run({ tokenHash, lastSeenAt, idleExpiresAt }).changes === 1;
  }

  delete(tokenHash: string): boolean {
    return this.#delete.run({ tokenHash }).changes === 1;
  }

  /** Deletes sessions past their idle or absolute expiry. Returns the number deleted. */
  deleteExpired(now: string): number {
    return Number(this.#deleteExpired.run({ now }).changes);
  }
}
