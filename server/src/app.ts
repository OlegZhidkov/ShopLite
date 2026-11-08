import type { DatabaseSync } from 'node:sqlite';
import express, { type Express } from 'express';
import { authController } from './controllers/auth-controller.ts';
import { cartController } from './controllers/cart-controller.ts';
import { catalogController } from './controllers/catalog-controller.ts';
import { checkoutController } from './controllers/checkout-controller.ts';
import { orderController } from './controllers/order-controller.ts';
import type { Clock } from './lib/clock.ts';
import type { Logger } from './lib/logger.ts';
import { createErrorHandler } from './middleware/error-handler.ts';
import { notFoundHandler } from './middleware/not-found.ts';
import { requireAuth } from './middleware/require-auth.ts';
import { noStore, securityHeaders } from './middleware/security-headers.ts';
import { staticSite } from './http/static-site.ts';
import { CartRepository } from './repositories/cart-repository.ts';
import { CategoryRepository } from './repositories/category-repository.ts';
import { CustomerRepository } from './repositories/customer-repository.ts';
import { OrderRepository } from './repositories/order-repository.ts';
import { ProductRepository } from './repositories/product-repository.ts';
import { SessionRepository } from './repositories/session-repository.ts';
import { authRouter } from './routes/auth.ts';
import { cartRouter } from './routes/cart.ts';
import { catalogRouter } from './routes/catalog.ts';
import { checkoutRouter } from './routes/checkout.ts';
import { ordersRouter } from './routes/orders.ts';
import { healthRouter } from './routes/health.ts';
import { AuthService } from './services/auth-service.ts';
import { CartService } from './services/cart-service.ts';
import { CatalogService } from './services/catalog-service.ts';
import { CheckoutService } from './services/checkout-service.ts';
import { OrderService } from './services/order-service.ts';
import type { PaymentProvider } from './services/payment-provider.ts';
import { SessionService } from './services/session-service.ts';

/** Everything the app needs, injected so tests can control it (Build Specification §7.1). */
export interface AppDeps {
  /** The single open connection used for all requests. */
  readonly db: DatabaseSync;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly cookieSecure: boolean;
  readonly paymentProvider: PaymentProvider;
  /** Production frontend build, already checked at startup; null for API-only mode (§8.4). */
  readonly staticDir: string | null;
}

/**
 * Builds the Express application without binding a port, so tests can use it
 * directly with Supertest. Only explicitly registered routes are reachable.
 * Bodies are parsed per route, after authentication (§4.1).
 *
 * Request handling order (§8.4): security headers, API routes, JSON 404 for
 * unknown `/api` paths, static files, then the HTML-only frontend fallback.
 */
export function createApp(deps: AppDeps): Express {
  const { db, clock, logger, cookieSecure, paymentProvider, staticDir } = deps;

  const customers = new CustomerRepository(db);
  const products = new ProductRepository(db);
  const categories = new CategoryRepository(db);
  const carts = new CartRepository(db);
  const orders = new OrderRepository(db);
  const sessions = new SessionService(new SessionRepository(db), clock);
  const auth = requireAuth(sessions, cookieSecure);

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use('/api', noStore);

  const api = express.Router();
  api.use(healthRouter());
  api.use(
    authRouter(authController({ auth: new AuthService(customers, clock), sessions, customers, cookieSecure }), auth),
  );
  api.use(catalogRouter(catalogController(new CatalogService(products, categories))));
  api.use(cartRouter(cartController(new CartService(db, carts, products, clock)), auth));
  api.use(
    checkoutRouter(
      checkoutController(new CheckoutService({ db, carts, products, orders, payment: paymentProvider, clock, logger })),
      auth,
    ),
  );
  api.use(ordersRouter(orderController(new OrderService(orders)), auth));
  app.use('/api/v1', api);
  app.use('/api', notFoundHandler);

  if (staticDir !== null) {
    app.use(staticSite(staticDir));
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
