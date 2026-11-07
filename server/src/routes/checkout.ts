import { Router, type RequestHandler } from 'express';
import type { CheckoutController } from '../controllers/checkout-controller.ts';
import { jsonBody } from '../http/validation.ts';

export function checkoutRouter(controller: CheckoutController, auth: RequestHandler): Router {
  const router = Router();
  router.post('/checkout', auth, jsonBody, controller.checkout);
  return router;
}
