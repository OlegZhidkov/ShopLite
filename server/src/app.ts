import express, { type Express } from 'express';
import { errorHandler } from './middleware/error-handler.ts';
import { notFoundHandler } from './middleware/not-found.ts';
import { healthRouter } from './routes/health.ts';

/**
 * Builds the Express application without binding a port, so tests can use it
 * directly with Supertest. Only explicitly registered routes are reachable.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  const api = express.Router();
  api.use(healthRouter());
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
