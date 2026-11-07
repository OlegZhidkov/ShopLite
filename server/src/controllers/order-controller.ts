import type { RequestHandler } from 'express';
import { presentOrder, presentOrderSummary } from '../http/presenters.ts';
import { parsePathId } from '../http/validation.ts';
import { currentCustomerId } from '../middleware/require-auth.ts';
import type { OrderService } from '../services/order-service.ts';

export interface OrderController {
  list: RequestHandler;
  get: RequestHandler;
}

export function orderController(orders: OrderService): OrderController {
  return {
    list: (_req, res) => {
      res.status(200).json({ orders: orders.list(currentCustomerId(res)).map(presentOrderSummary) });
    },

    get: (req, res) => {
      const order = orders.get(currentCustomerId(res), parsePathId(req.params.id));
      res.status(200).json({ order: presentOrder(order) });
    },
  };
}
