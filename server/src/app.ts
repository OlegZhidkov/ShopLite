import type { DatabaseSync } from 'node:sqlite';
import express, { type Express } from 'express';
import { authController } from './controllers/auth-controller.ts';
import { cartController } from './controllers/cart-controller.ts';
import { catalogController } from './controllers/catalog-controller.ts';
import type { Clock } from './lib/clock.ts';
import type { Logger } from './lib/logger.ts';
import { createErrorHandler } from './middleware/error-handler.ts';
import { notFoundHandler } from './middleware/not-found.ts';
import { requireAuth } from './middleware/require-auth.ts';
import { CartRepository } from './repositories/cart-repository.ts';
import { CategoryRepository } from './repositories/category-repository.ts';
import { CustomerRepository } from './repositories/customer-repository.ts';
import { ProductRepository } from './repositories/product-repository.ts';
import { SessionRepository } from './repositories/session-repository.ts';
import { authRouter } from './routes/auth.ts';
import { cartRouter } from './routes/cart.ts';
import { catalogRouter } from './routes/catalog.ts';
import { healthRouter } from './routes/health.ts';
import { AuthService } from './services/auth-service.ts';
import { CartService } from './services/cart-service.ts';
import { CatalogService } from './services/catalog-service.ts';
import { SessionService } from './services/session-service.ts';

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
 * Bodies are parsed per route, after authentication (§4.1).
 */
export function createApp(deps: AppDeps): Express {
  const { db, clock, logger, cookieSecure } = deps;

  const customers = new CustomerRepository(db);
  const products = new ProductRepository(db);
  const categories = new CategoryRepository(db);
  const carts = new CartRepository(db);
  const sessions = new SessionService(new SessionRepository(db), clock);
  const auth = requireAuth(sessions, cookieSecure);

  const app = express();
  app.disable('x-powered-by');

  const api = express.Router();
  api.use(healthRouter());
  api.use(
    authRouter(authController({ auth: new AuthService(customers, clock), sessions, customers, cookieSecure }), auth),
  );
  api.use(catalogRouter(catalogController(new CatalogService(products, categories))));
  api.use(cartRouter(cartController(new CartService(db, carts, products, clock)), auth));
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
