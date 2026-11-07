import type { DatabaseSync } from 'node:sqlite';
import express, { type Express } from 'express';
import type { Clock } from './lib/clock.ts';
import type { Logger } from './lib/logger.ts';
import { createErrorHandler } from './middleware/error-handler.ts';
import { notFoundHandler } from './middleware/not-found.ts';
import { healthRouter } from './routes/health.ts';

/** Everything the app needs, injected so tests can control it (Build Specification §7.1). */
export interface AppDeps {
  /** The single open connection used for all requests. */
  readonly db: DatabaseSync;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly cookieSecure: boolean;
}

/**
 * Builds the Express application without binding a port, so tests can use it
 * directly with Supertest. Only explicitly registered routes are reachable.
 */
export function createApp(deps: AppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  const api = express.Router();
  api.use(healthRouter());
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(createErrorHandler(deps.logger));

  return app;
}
