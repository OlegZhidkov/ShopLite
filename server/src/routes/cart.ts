import { Router, type RequestHandler } from 'express';
import type { CartController } from '../controllers/cart-controller.ts';
import { jsonBody } from '../http/validation.ts';

/** Authentication runs before body parsing (§4.1). */
export function cartRouter(controller: CartController, auth: RequestHandler): Router {
  const router = Router();
  router.get('/cart', auth, controller.getCart);
  router.post('/cart/items', auth, jsonBody, controller.addItem);
  router.patch('/cart/items/:id', auth, jsonBody, controller.setItemQuantity);
  router.delete('/cart/items/:id', auth, controller.removeItem);
  return router;
}
