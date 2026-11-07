import type { RequestHandler } from 'express';
import { z } from 'zod';
import { presentCart } from '../http/presenters.ts';
import { parsePathId, parseWith } from '../http/validation.ts';
import { currentCustomerId } from '../middleware/require-auth.ts';
import { MAX_CART_QUANTITY, type CartService } from '../services/cart-service.ts';

const quantity = z.number().int().min(1).max(MAX_CART_QUANTITY);

const addItemSchema = z.strictObject({
  productId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  quantity,
});

const setQuantitySchema = z.strictObject({ quantity });

export interface CartController {
  getCart: RequestHandler;
  addItem: RequestHandler;
  setItemQuantity: RequestHandler;
  removeItem: RequestHandler;
}

/** All handlers run behind requireAuth. Validation (400, malformed ID 404) precedes cart state. */
export function cartController(carts: CartService): CartController {
  return {
    getCart: (_req, res) => {
      res.status(200).json({ cart: presentCart(carts.getCart(currentCustomerId(res))) });
    },

    addItem: (req, res) => {
      const input = parseWith(addItemSchema, req.body);
      const view = carts.addItem(currentCustomerId(res), input.productId, input.quantity);
      res.status(200).json({ cart: presentCart(view) });
    },

    setItemQuantity: (req, res) => {
      const input = parseWith(setQuantitySchema, req.body);
      const itemId = parsePathId(req.params.id);
      const view = carts.setItemQuantity(currentCustomerId(res), itemId, input.quantity);
      res.status(200).json({ cart: presentCart(view) });
    },

    removeItem: (req, res) => {
      const view = carts.removeItem(currentCustomerId(res), parsePathId(req.params.id));
      res.status(200).json({ cart: presentCart(view) });
    },
  };
}
