import type { RequestHandler } from 'express';
import { z } from 'zod';
import { presentCart } from '../http/presenters.ts';
import { parsePathId, parseWith } from '../http/validation.ts';
import { currentCustomerId } from '../middleware/require-auth.ts';
import { MAX_CART_QUANTITY, type CartService } from '../services/cart-service.ts';

/* Customer-facing messages, fixed by Build Specification §4.4. The rules are unchanged. */
const INVALID_QUANTITY = `Quantity must be a whole number from 1 to ${String(MAX_CART_QUANTITY)}.`;
const INVALID_PRODUCT_ID = 'Product ID must be a positive whole number.';

const quantity = z
  .number({ error: INVALID_QUANTITY })
  .int({ error: INVALID_QUANTITY })
  .min(1, { error: INVALID_QUANTITY })
  .max(MAX_CART_QUANTITY, { error: INVALID_QUANTITY });

const addItemSchema = z.strictObject({
  productId: z
    .number({ error: INVALID_PRODUCT_ID })
    .int({ error: INVALID_PRODUCT_ID })
    .positive({ error: INVALID_PRODUCT_ID })
    .max(Number.MAX_SAFE_INTEGER, { error: INVALID_PRODUCT_ID }),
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
