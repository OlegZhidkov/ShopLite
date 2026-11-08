import type { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import { createApp } from '../../src/app.ts';
import { fixedClock, type ControllableClock } from '../../src/lib/clock.ts';
import type { Logger } from '../../src/lib/logger.ts';
import { SessionRepository } from '../../src/repositories/session-repository.ts';
import { SessionService } from '../../src/services/session-service.ts';
import { SESSION_COOKIE_NAME } from '../../src/http/session-cookie.ts';
import { SimulatedPaymentProvider, type PaymentProvider } from '../../src/services/payment-provider.ts';
import { createSeededDatabase, T0 } from './test-db.ts';

/** Logger that keeps every line in memory so tests can inspect (and assert on) log output. */
export interface MemoryLogger extends Logger {
  readonly lines: string[];
  text(): string;
}

export function memoryLogger(): MemoryLogger {
  const lines: string[] = [];
  const write = (level: string, message: string, err?: unknown): void => {
    const detail =
      err instanceof Error ? ` ${err.name}: ${err.message}\n${err.stack ?? ''}` : err === undefined ? '' : ` ${JSON.stringify(err)}`;
    lines.push(`${level} ${message}${detail}`);
  };
  return {
    lines,
    text: () => lines.join('\n'),
    info: (message) => {
      write('INFO', message);
    },
    warn: (message) => {
      write('WARN', message);
    },
    error: (message, err) => {
      write('ERROR', message, err);
    },
  };
}

export interface TestApp {
  readonly app: Express;
  readonly db: DatabaseSync;
  readonly clock: ControllableClock;
  readonly logger: MemoryLogger;
  /** Creates a session directly (no password involved) and returns a Cookie header value. */
  cookieFor(customerId: number): string;
  close(): void;
}

export interface TestAppOptions {
  readonly cookieSecure?: boolean;
  /** Defaults to the simulated provider with no delay. */
  readonly paymentProvider?: PaymentProvider;
  /** Production frontend directory; omitted means API-only mode (§8.4). */
  readonly staticDir?: string;
}

/** A fresh seeded in-memory database plus the real app built with injected dependencies (§7.1). */
export function createTestApp(options: TestAppOptions = {}): TestApp {
  const db = createSeededDatabase();
  const clock = fixedClock(T0);
  const logger = memoryLogger();
  const app = createApp({
    db,
    clock,
    logger,
    cookieSecure: options.cookieSecure ?? false,
    paymentProvider: options.paymentProvider ?? new SimulatedPaymentProvider(0),
    staticDir: options.staticDir ?? null,
  });
  const sessions = new SessionService(new SessionRepository(db), clock);
  return {
    app,
    db,
    clock,
    logger,
    cookieFor: (customerId) => `${SESSION_COOKIE_NAME}=${sessions.create(customerId)}`,
    close: () => {
      db.close();
    },
  };
}

/** Typed view of a Supertest response body (Supertest types it as `any`). */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- deliberate cast helper for test assertions
export function bodyOf<T = Record<string, unknown>>(res: { body: unknown }): T {
  return res.body as T;
}

/** The `error.code` of a standard error response, or undefined. */
export function errorCode(res: { body: unknown }): string | undefined {
  return bodyOf<{ error?: { code?: string } }>(res).error?.code;
}
