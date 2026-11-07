import { Router } from 'express';
import type { CatalogController } from '../controllers/catalog-controller.ts';

/** Public endpoints: no authentication, no request body. */
export function catalogRouter(controller: CatalogController): Router {
  const router = Router();
  router.get('/products', controller.listProducts);
  router.get('/products/:id', controller.getProduct);
  router.get('/categories', controller.listCategories);
  return router;
}
