import { Router, type RequestHandler } from 'express';
import type { OrderController } from '../controllers/order-controller.ts';

export function ordersRouter(controller: OrderController, auth: RequestHandler): Router {
  const router = Router();
  router.get('/orders', auth, controller.list);
  router.get('/orders/:id', auth, controller.get);
  return router;
}
