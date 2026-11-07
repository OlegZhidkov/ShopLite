import { toIsoTimestamp, type Clock } from '../lib/clock.ts';
import type { SessionRepository } from '../repositories/session-repository.ts';
import { generateSessionToken, hashSessionToken } from '../security/tokens.ts';

export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const SESSION_ABSOLUTE_TIMEOUT_MS = 8 * 60 * 60 * 1000;

/**
 * Server-side sessions (Build Specification §3.1). Only the SHA-256 hash of
 * the token is stored; the raw token exists only in the cookie.
 */
export class SessionService {
  readonly #sessions: SessionRepository;
  readonly #clock: Clock;

  constructor(sessions: SessionRepository, clock: Clock) {
    this.#sessions = sessions;
    this.#clock = clock;
  }

  /** Creates a session and returns the raw token for the cookie. */
  create(customerId: number): string {
    const token = generateSessionToken();
    const now = this.#clock.now().getTime();
    this.#sessions.insert({
      tokenHash: hashSessionToken(token),
      customerId,
      createdAt: toIsoTimestamp(new Date(now)),
      lastSeenAt: toIsoTimestamp(new Date(now)),
      idleExpiresAt: toIsoTimestamp(new Date(now + SESSION_IDLE_TIMEOUT_MS)),
      absoluteExpiresAt: toIsoTimestamp(new Date(now + SESSION_ABSOLUTE_TIMEOUT_MS)),
    });
    return token;
  }

  /**
   * Returns the customer ID for a valid session and refreshes its idle expiry
   * (capped at the absolute expiry). An expired session is deleted.
   */
  authenticate(token: string): number | undefined {
    if (token === '') {
      return undefined;
    }
    const tokenHash = hashSessionToken(token);
    const session = this.#sessions.findByTokenHash(tokenHash);
    if (session === undefined) {
      return undefined;
    }
    const now = this.#clock.now().getTime();
    const idleExpiresAt = Date.parse(session.idleExpiresAt);
    const absoluteExpiresAt = Date.parse(session.absoluteExpiresAt);
    if (now >= idleExpiresAt || now >= absoluteExpiresAt) {
      this.#sessions.delete(tokenHash);
      return undefined;
    }
    const nextIdle = Math.min(now + SESSION_IDLE_TIMEOUT_MS, absoluteExpiresAt);
    this.#sessions.touch(tokenHash, toIsoTimestamp(new Date(now)), toIsoTimestamp(new Date(nextIdle)));
    return session.customerId;
  }

  destroy(token: string): void {
    if (token !== '') {
      this.#sessions.delete(hashSessionToken(token));
    }
  }
}
