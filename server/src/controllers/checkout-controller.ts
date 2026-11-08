import type { RequestHandler } from 'express';
import { z } from 'zod';
import { COUNTRY_CODES } from '../domain/countries.ts';
import { presentOrder } from '../http/presenters.ts';
import { parseWith } from '../http/validation.ts';
import { currentCustomerId } from '../middleware/require-auth.ts';
import type { CheckoutService } from '../services/checkout-service.ts';
import { SUPPORTED_CARD_NUMBERS } from '../services/payment-provider.ts';

/*
 * Messages are shown to customers as "field: message" (§4.4). Fields are
 * checked in this order and only the first failure is reported.
 */
function text(label: string, max: number) {
  const required = `${label} is required.`;
  return z
    .string({ error: required })
    .trim()
    .min(1, { error: required })
    .max(max, { error: `${label} must be at most ${String(max)} characters.` });
}

const POSTAL_REQUIRED = 'Postal code is required.';
const POSTAL_LENGTH = 'Postal code must be 2 to 16 characters.';

const checkoutSchema = z.strictObject({
  fullName: text('Full name', 100),
  address: text('Address', 200),
  city: text('City', 100),
  postalCode: z
    .string({ error: POSTAL_REQUIRED })
    .trim()
    .min(1, { error: POSTAL_REQUIRED })
    .min(2, { error: POSTAL_LENGTH })
    .max(16, { error: POSTAL_LENGTH })
    .regex(/^[A-Za-z0-9 -]+$/, { error: 'Postal code may contain only letters, digits, spaces and hyphens.' }),
  country: z.enum(COUNTRY_CODES, { error: 'Select a country from the list.' }),
  // The message never echoes the submitted number.
  cardNumber: z.enum(SUPPORTED_CARD_NUMBERS, { error: 'This card number is not supported.' }),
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
