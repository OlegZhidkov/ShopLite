import type { RequestHandler } from 'express';
import { z } from 'zod';
import { COUNTRY_CODES } from '../domain/countries.ts';
import { presentOrder } from '../http/presenters.ts';
import { parseWith } from '../http/validation.ts';
import { currentCustomerId } from '../middleware/require-auth.ts';
import type { CheckoutService } from '../services/checkout-service.ts';
import { SUPPORTED_CARD_NUMBERS } from '../services/payment-provider.ts';

const checkoutSchema = z.strictObject({
  fullName: z.string().trim().min(1).max(100),
  address: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(100),
  postalCode: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .regex(/^[A-Za-z0-9 -]+$/, { error: 'Only letters, digits, spaces and hyphens are allowed' }),
  country: z.enum(COUNTRY_CODES, { error: 'Unsupported country' }),
  // The message never echoes the submitted number.
  cardNumber: z.enum(SUPPORTED_CARD_NUMBERS, { error: 'Unsupported card number' }),
});

export interface CheckoutController {
  checkout: RequestHandler;
}

export function checkoutController(checkout: CheckoutService): CheckoutController {
  return {
    checkout: async (req, res) => {
      const { cardNumber, ...shipping } = parseWith(checkoutSchema, req.body);
      const order = await checkout.checkout(currentCustomerId(res), { shipping, cardNumber });
      res.status(201).json({ order: presentOrder(order) });
    },
  };
}
