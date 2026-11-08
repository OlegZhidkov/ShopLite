import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEED_CUSTOMER_A_ID, SEED_CUSTOMER_B_ID } from '../../db/seed/seed-data.ts';
import { CartRepository } from '../../src/repositories/cart-repository.ts';
import { OrderRepository } from '../../src/repositories/order-repository.ts';
import { runStartupRecovery } from '../../src/startup.ts';
import { ControllablePaymentProvider } from '../helpers/controllable-payment.ts';
import { bodyOf, createTestApp, errorCode, type TestApp } from '../helpers/test-app.ts';
import { scalar } from '../helpers/test-db.ts';

const SUCCESS_CARD = '4111111111111111';
const DECLINED_CARD = '4000000000000002';
const CHECKOUT = {
  fullName: 'Alice Anders',
  address: '1 Test Road',
  city: 'Testville',
  postalCode: 'TE5 7ST',
  country: 'GB',
  cardNumber: SUCCESS_CARD,
};

let t: TestApp;
let payment: ControllablePaymentProvider;
let alice: string;
let ben: string;

beforeEach(() => {
  payment = new ControllablePaymentProvider();
  t = createTestApp({ paymentProvider: payment });
  alice = t.cookieFor(SEED_CUSTOMER_A_ID);
  ben = t.cookieFor(SEED_CUSTOMER_B_ID);
});

afterEach(() => {
  vi.restoreAllMocks();
  t.close();
});

/** Starts a request immediately and returns its eventual response. */
const start = (test: request.Test): Promise<request.Response> => test.then((res) => res);
const checkout = (cookie: string, body: object = CHECKOUT) =>
  start(request(t.app).post('/api/v1/checkout').set('Cookie', cookie).send(body));
const addItem = (cookie: string, productId: number, quantity: number) =>
  request(t.app).post('/api/v1/cart/items').set('Cookie', cookie).send({ productId, quantity });
const getCart = (cookie: string) => request(t.app).get('/api/v1/cart').set('Cookie', cookie);

/** Runs a checkout to completion with the given payment outcome. */
async function checkoutWith(cookie: string, outcome: 'approve' | 'decline', body: object = CHECKOUT): Promise<request.Response> {
  const pending = checkout(cookie, body);
  await payment.waitForPending(1);
  if (outcome === 'approve') {
    payment.approveAll();
  } else {
    payment.declineAll();
  }
  return pending;
}

const stock = (productId: number) => scalar(t.db, 'SELECT stock FROM products WHERE id = ?', productId);
const orderCount = () => scalar(t.db, 'SELECT count(*) FROM orders');
const cartStatus = (cartId: number) => scalar(t.db, 'SELECT status FROM carts WHERE id = ?', cartId);
const currentCartId = (customerId: number) => new CartRepository(t.db).findCurrentForCustomer(customerId)?.id ?? -1;

interface OrderBody {
  orderNumber: string;
  totalCents: number;
}

describe('POST /api/v1/checkout: success', () => {
  beforeEach(async () => {
    await addItem(alice, 1, 2);
    await addItem(alice, 9, 1);
  });

  it('creates a CONFIRMED order, decrements stock and closes the cart', async () => {
    const cartId = currentCartId(SEED_CUSTOMER_A_ID);

    const res = await checkoutWith(alice, 'approve', { ...CHECKOUT, fullName: '  Alice Anders  ' });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      order: {
        id: 2,
        orderNumber: 'SL-000002',
        status: 'CONFIRMED',
        totalCents: 2 * 2499 + 3999,
        createdAt: '2026-03-01T12:00:00.000Z',
        shipping: { fullName: 'Alice Anders', address: '1 Test Road', city: 'Testville', postalCode: 'TE5 7ST', country: 'GB' },
        cardLast4: '1111',
        items: [
          { id: 3, productId: 1, productName: 'Wireless Mouse', unitPriceCents: 2499, quantity: 2, lineTotalCents: 4998 },
          { id: 4, productId: 9, productName: 'Testing in Practice', unitPriceCents: 3999, quantity: 1, lineTotalCents: 3999 },
        ],
      },
    });
    expect(stock(1)).toBe(48);
    expect(stock(9)).toBe(24);
    expect(cartStatus(cartId)).toBe('CHECKED_OUT');
    expect(payment.requests).toEqual([{ cardNumber: SUCCESS_CARD, amountCents: 8997 }]);
  });

  it('stores only the last four card digits', async () => {
    await checkoutWith(alice, 'approve');

    expect(scalar(t.db, 'SELECT card_last4 FROM orders WHERE id = 2')).toBe('1111');
    const row = JSON.stringify(t.db.prepare('SELECT * FROM orders WHERE id = 2').get());
    expect(row).not.toContain(SUCCESS_CARD);
  });

  it('gives the customer a new empty cart afterwards and retains the CHECKED_OUT cart', async () => {
    const oldCart = currentCartId(SEED_CUSTOMER_A_ID);
    await checkoutWith(alice, 'approve');

    const cart = bodyOf<{ cart: { id: number; items: unknown[] } }>(await getCart(alice)).cart;
    expect(cart.id).not.toBe(oldCart);
    expect(cart.items).toEqual([]);
    expect(cartStatus(oldCart)).toBe('CHECKED_OUT');
  });

  it('snapshots the product name and price at purchase time', async () => {
    await checkoutWith(alice, 'approve');
    t.db.exec("UPDATE products SET name = 'Renamed Mouse', price_cents = 1 WHERE id = 1");

    const order = new OrderRepository(t.db).findByIdForCustomer(2, SEED_CUSTOMER_A_ID);
    expect(order?.items[0]).toMatchObject({ productName: 'Wireless Mouse', unitPriceCents: 2499 });
  });

  it('charges and orders the reservation snapshot even if names and prices change before finalize', async () => {
    const pending = checkout(alice);
    await payment.waitForPending(1);
    t.db.exec("UPDATE products SET name = 'Renamed Mouse', price_cents = 9999 WHERE id = 1");
    t.db.exec('UPDATE products SET price_cents = 1 WHERE id = 9');
    payment.approveAll();

    const res = await pending;

    expect(res.status).toBe(201);
    const snapshotTotal = 2 * 2499 + 3999;
    expect(payment.requests).toEqual([{ cardNumber: SUCCESS_CARD, amountCents: snapshotTotal }]);
    const order = bodyOf<{ order: { totalCents: number; items: unknown[] } }>(res).order;
    expect(order.totalCents).toBe(snapshotTotal);
    expect(order.items).toMatchObject([
      { productId: 1, productName: 'Wireless Mouse', unitPriceCents: 2499, quantity: 2, lineTotalCents: 4998 },
      { productId: 9, productName: 'Testing in Practice', unitPriceCents: 3999, quantity: 1, lineTotalCents: 3999 },
    ]);
    expect(scalar(t.db, 'SELECT total_cents FROM orders WHERE id = 2')).toBe(snapshotTotal);
    expect(scalar(t.db, 'SELECT sum(line_total_cents) FROM order_items WHERE order_id = 2')).toBe(snapshotTotal);
  });

  it('a repeated submission after success cannot create a second order (CART_EMPTY)', async () => {
    await checkoutWith(alice, 'approve');

    const again = await checkout(alice);

    expect(again.status).toBe(409);
    expect(errorCode(again)).toBe('CART_EMPTY');
    expect(orderCount()).toBe(2);
    expect(payment.requests).toHaveLength(1);
  });

  it('works with the real simulated provider', async () => {
    t.close();
    t = createTestApp();
    alice = t.cookieFor(SEED_CUSTOMER_A_ID);
    await addItem(alice, 1, 1);

    const approved = await request(t.app).post('/api/v1/checkout').set('Cookie', alice).send(CHECKOUT);
    expect(approved.status).toBe(201);

    await addItem(alice, 1, 1);
    const declined = await request(t.app).post('/api/v1/checkout').set('Cookie', alice).send({ ...CHECKOUT, cardNumber: DECLINED_CARD });
    expect(declined.status).toBe(402);
  });
});

describe('POST /api/v1/checkout: authentication and validation', () => {
  it('returns 401 without a session, before validation', async () => {
    expect((await request(t.app).post('/api/v1/checkout').send(CHECKOUT)).status).toBe(401);
    expect((await request(t.app).post('/api/v1/checkout').send({ cardNumber: 'x' })).status).toBe(401);
  });

  it('accepts boundary values', async () => {
    await addItem(alice, 1, 1);
    const res = await checkoutWith(alice, 'approve', {
      fullName: 'F'.repeat(100),
      address: 'A'.repeat(200),
      city: 'C'.repeat(100),
      postalCode: 'AB',
      country: 'US',
      cardNumber: SUCCESS_CARD,
    });

    expect(res.status).toBe(201);
  });

  it.each([
    ['empty fullName', { fullName: '   ' }],
    ['fullName over 100', { fullName: 'F'.repeat(101) }],
    ['address over 200', { address: 'A'.repeat(201) }],
    ['empty city', { city: '' }],
    ['city over 100', { city: 'C'.repeat(101) }],
    ['postalCode of 1 character', { postalCode: 'A' }],
    ['postalCode over 16', { postalCode: '1'.repeat(17) }],
    ['postalCode with invalid characters', { postalCode: 'TE5_7ST' }],
    ['lowercase country', { country: 'gb' }],
    ['unlisted country', { country: 'XX' }],
    ['unsupported card', { cardNumber: '4242424242424242' }],
    ['card with spaces', { cardNumber: '4111 1111 1111 1111' }],
    ['numeric card', { cardNumber: 4111111111111111 }],
    ['unknown field', { amountCents: 1 }],
    ['missing field', { address: undefined }],
  ])('rejects %s with 400 before any payment or state change', async (_label, override) => {
    await addItem(alice, 1, 1);
    const cartId = currentCartId(SEED_CUSTOMER_A_ID);

    const res = await request(t.app).post('/api/v1/checkout').set('Cookie', alice).send({ ...CHECKOUT, ...override });

    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
    expect(payment.requests).toHaveLength(0);
    expect(cartStatus(cartId)).toBe('OPEN');
    expect(res.text).not.toContain('4242424242424242');
  });

  it.each(['AU', 'CA', 'DE', 'ES', 'FR', 'GB', 'IE', 'IT', 'NL', 'US'])('accepts the approved country %s', async (country) => {
    await addItem(alice, 1, 1);

    expect((await checkoutWith(alice, 'approve', { ...CHECKOUT, country })).status).toBe(201);
  });

  it('accepts postal codes with spaces and hyphens', async () => {
    await addItem(alice, 1, 1);

    expect((await checkoutWith(alice, 'approve', { ...CHECKOUT, postalCode: '12345-6789 AB' })).status).toBe(201);
  });
});

describe('checkout validation messages (§4.4)', () => {
  const validationError = (message: string) => ({ error: { code: 'VALIDATION_ERROR', message } });
  const FULL_NAME = 'fullName: Full name is required.';
  const ADDRESS = 'address: Address is required.';
  const CITY = 'city: City is required.';
  const POSTAL_REQUIRED = 'postalCode: Postal code is required.';
  const POSTAL_LENGTH = 'postalCode: Postal code must be 2 to 16 characters.';
  const POSTAL_CHARS = 'postalCode: Postal code may contain only letters, digits, spaces and hyphens.';
  const COUNTRY = 'country: Select a country from the list.';
  const CARD = 'cardNumber: This card number is not supported.';

  it.each([
    ['missing fullName', { fullName: undefined }, FULL_NAME],
    ['non-string fullName', { fullName: 7 }, FULL_NAME],
    ['blank fullName', { fullName: '   ' }, FULL_NAME],
    ['fullName over 100', { fullName: 'F'.repeat(101) }, 'fullName: Full name must be at most 100 characters.'],
    ['missing address', { address: undefined }, ADDRESS],
    ['null address', { address: null }, ADDRESS],
    ['blank address', { address: ' ' }, ADDRESS],
    ['address over 200', { address: 'A'.repeat(201) }, 'address: Address must be at most 200 characters.'],
    ['missing city', { city: undefined }, CITY],
    ['empty city', { city: '' }, CITY],
    ['city over 100', { city: 'C'.repeat(101) }, 'city: City must be at most 100 characters.'],
    ['missing postalCode', { postalCode: undefined }, POSTAL_REQUIRED],
    ['numeric postalCode', { postalCode: 12345 }, POSTAL_REQUIRED],
    ['blank postalCode', { postalCode: '  ' }, POSTAL_REQUIRED],
    ['postalCode of 1 character', { postalCode: 'A' }, POSTAL_LENGTH],
    ['postalCode over 16', { postalCode: '1'.repeat(17) }, POSTAL_LENGTH],
    ['postalCode with invalid characters', { postalCode: 'TE5_7ST' }, POSTAL_CHARS],
    ['missing country', { country: undefined }, COUNTRY],
    ['empty country', { country: '' }, COUNTRY],
    ['lowercase country', { country: 'gb' }, COUNTRY],
    ['unlisted country', { country: 'XX' }, COUNTRY],
    ['missing card', { cardNumber: undefined }, CARD],
    ['empty card', { cardNumber: '' }, CARD],
    ['unsupported card', { cardNumber: '4242424242424242' }, CARD],
    ['card with spaces', { cardNumber: '4111 1111 1111 1111' }, CARD],
    ['numeric card', { cardNumber: 4111111111111111 }, CARD],
    ['every field invalid (fullName first)', { fullName: '', address: '', city: '', postalCode: '', country: '', cardNumber: '' }, FULL_NAME],
    ['address, city and card invalid (address first)', { address: '', city: '', cardNumber: 'x' }, ADDRESS],
    ['postalCode and country invalid (postalCode first)', { postalCode: '_', country: 'XX' }, POSTAL_LENGTH],
    ['country and card invalid (country first)', { country: 'XX', cardNumber: 'x' }, COUNTRY],
  ])('%s', async (_label, override, message) => {
    await addItem(alice, 1, 1);

    const res = await request(t.app).post('/api/v1/checkout').set('Cookie', alice).send({ ...CHECKOUT, ...override });

    expect(res.status).toBe(400);
    expect(bodyOf(res)).toEqual(validationError(message));
    expect(payment.requests).toHaveLength(0);
  });

  it('the card message never repeats the submitted number', async () => {
    await addItem(alice, 1, 1);

    const res = await request(t.app).post('/api/v1/checkout').set('Cookie', alice).send({ ...CHECKOUT, cardNumber: '5500005555555559' });

    expect(res.text).not.toContain('5500005555555559');
    expect(res.text).not.toMatch(/\d{4}/);
  });
});

describe('POST /api/v1/checkout: reserve-time checks (no payment attempted)', () => {
  it('returns 409 CART_EMPTY when the customer has no cart, without creating one', async () => {
    const res = await checkout(alice);

    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('CART_EMPTY');
    expect(scalar(t.db, 'SELECT count(*) FROM carts WHERE customer_id = ?', SEED_CUSTOMER_A_ID)).toBe(0);
  });

  it('returns 409 CART_EMPTY for an empty cart and leaves it OPEN', async () => {
    await getCart(alice);

    const res = await checkout(alice);

    expect(errorCode(res)).toBe('CART_EMPTY');
    expect(cartStatus(currentCartId(SEED_CUSTOMER_A_ID))).toBe('OPEN');
  });

  it.each([
    ['inactive product', 'UPDATE products SET active = 0 WHERE id = 5'],
    ['inactive category', 'UPDATE categories SET active = 0 WHERE id = 2'],
  ])('returns 409 PRODUCT_UNAVAILABLE for an item whose %s, until it is removed', async (_label, sql) => {
    await addItem(alice, 1, 1);
    const mug = bodyOf<{ cart: { items: { id: number }[] } }>(await addItem(alice, 5, 1)).cart.items[1]?.id;
    t.db.exec(sql);

    const res = await checkout(alice);
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('PRODUCT_UNAVAILABLE');
    expect(cartStatus(currentCartId(SEED_CUSTOMER_A_ID))).toBe('OPEN');
    expect(payment.requests).toHaveLength(0);

    await request(t.app).delete(`/api/v1/cart/items/${String(mug)}`).set('Cookie', alice);
    expect((await checkoutWith(alice, 'approve')).status).toBe(201);
  });

  it('returns 409 INSUFFICIENT_STOCK when a quantity exceeds stock', async () => {
    await addItem(alice, 3, 4);

    const res = await checkout(alice);

    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('INSUFFICIENT_STOCK');
    expect(stock(3)).toBe(3);
    expect(payment.requests).toHaveLength(0);
  });

  it('returns 409 INSUFFICIENT_STOCK for an out-of-stock product', async () => {
    await addItem(alice, 8, 1);

    expect(errorCode(await checkout(alice))).toBe('INSUFFICIENT_STOCK');
  });
});

describe('POST /api/v1/checkout: while CHECKING_OUT', () => {
  it('rejects a second checkout and cart changes with 409 CHECKOUT_IN_PROGRESS', async () => {
    await addItem(alice, 1, 1);
    const first = checkout(alice);
    await payment.waitForPending(1);

    const second = await checkout(alice);
    const cartRead = await getCart(alice);
    const cartWrite = await addItem(alice, 2, 1);

    expect([second, cartRead, cartWrite].map(errorCode)).toEqual(['CHECKOUT_IN_PROGRESS', 'CHECKOUT_IN_PROGRESS', 'CHECKOUT_IN_PROGRESS']);
    expect(scalar(t.db, 'SELECT count(*) FROM carts WHERE customer_id = ?', SEED_CUSTOMER_A_ID)).toBe(1);

    payment.approveAll();
    expect((await first).status).toBe(201);
  });
});

describe('POST /api/v1/checkout: failure handling (§3.4.3)', () => {
  let cartId: number;

  beforeEach(async () => {
    await addItem(alice, 1, 2);
    cartId = currentCartId(SEED_CUSTOMER_A_ID);
  });

  function expectUnchanged(): void {
    expect(cartStatus(cartId)).toBe('OPEN');
    expect(stock(1)).toBe(50);
    expect(orderCount()).toBe(1);
    expect(scalar(t.db, 'SELECT count(*) FROM order_items')).toBe(2);
    expect(scalar(t.db, 'SELECT quantity FROM cart_items WHERE cart_id = ?', cartId)).toBe(2);
  }

  it('declined payment: 402, cart OPEN, nothing changed, and a later checkout succeeds', async () => {
    const res = await checkoutWith(alice, 'decline', { ...CHECKOUT, cardNumber: DECLINED_CARD });

    expect(res.status).toBe(402);
    expect(res.body).toEqual({ error: { code: 'PAYMENT_DECLINED', message: 'The payment was declined.' } });
    expectUnchanged();

    expect((await checkoutWith(alice, 'approve')).status).toBe(201);
  });

  it('finalize re-check finds an unavailable product: 409 PRODUCT_UNAVAILABLE, nothing changed', async () => {
    const pending = checkout(alice);
    await payment.waitForPending(1);
    t.db.exec('UPDATE categories SET active = 0 WHERE id = 1');
    payment.approveAll();

    const res = await pending;
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('PRODUCT_UNAVAILABLE');
    expectUnchanged();
  });

  it('finalize re-check finds insufficient stock: 409 INSUFFICIENT_STOCK, nothing changed', async () => {
    const pending = checkout(alice);
    await payment.waitForPending(1);
    t.db.exec('UPDATE products SET stock = 1 WHERE id = 1');
    payment.approveAll();

    const res = await pending;
    expect(errorCode(res)).toBe('INSUFFICIENT_STOCK');
    expect(cartStatus(cartId)).toBe('OPEN');
    expect(stock(1)).toBe(1);
    expect(orderCount()).toBe(1);
  });

  it('payment provider throws: 500 INTERNAL_ERROR, cart OPEN, nothing changed', async () => {
    const pending = checkout(alice);
    await payment.waitForPending(1);
    payment.failAll();

    const res = await pending;
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } });
    expectUnchanged();
  });

  it('finalize transaction fails after decrementing stock: rolled back, no order, cart OPEN', async () => {
    vi.spyOn(OrderRepository.prototype, 'insertWithItems').mockImplementation(() => {
      throw new Error('simulated disk failure');
    });

    const res = await checkoutWith(alice, 'approve');

    expect(res.status).toBe(500);
    expectUnchanged();
  });

  it('release fails: 500, cart stays CHECKING_OUT until startup recovery returns it to OPEN', async () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- re-bound with .call(this) below
    const original = CartRepository.prototype.transitionStatus;
    vi.spyOn(CartRepository.prototype, 'transitionStatus').mockImplementation(function (this: CartRepository, id, from, to, now) {
      if (to === 'OPEN') {
        throw new Error('simulated release failure');
      }
      return original.call(this, id, from, to, now);
    });

    const res = await checkoutWith(alice, 'decline', { ...CHECKOUT, cardNumber: DECLINED_CARD });

    expect(res.status).toBe(500);
    expect(cartStatus(cartId)).toBe('CHECKING_OUT');
    expect(errorCode(await getCart(alice))).toBe('CHECKOUT_IN_PROGRESS');
    expect(t.logger.text()).toContain('startup recovery');

    vi.restoreAllMocks();
    expect(runStartupRecovery(t.db, t.clock, t.logger).releasedCarts).toBe(1);
    expectUnchanged();
  });

  it('process stops between reserve and finalize: recovery reopens the cart, and the stale checkout cannot complete', async () => {
    const stale = checkout(alice);
    await payment.waitForPending(1);

    // Simulates a restart: the in-flight request is considered lost.
    expect(runStartupRecovery(t.db, t.clock, t.logger).releasedCarts).toBe(1);
    expectUnchanged();

    payment.approveAll();
    expect((await stale).status).toBe(500);
    expectUnchanged();
  });

  it('a successful checkout is never reopened by a later error', async () => {
    vi.spyOn(OrderRepository.prototype, 'findByIdForCustomer').mockImplementation(() => {
      throw new Error('simulated read failure after commit');
    });

    const res = await checkoutWith(alice, 'approve');

    expect(res.status).toBe(500);
    expect(cartStatus(cartId)).toBe('CHECKED_OUT');
    expect(orderCount()).toBe(2);
    expect(stock(1)).toBe(48);
  });

  it('never logs card numbers', async () => {
    await checkoutWith(alice, 'decline', { ...CHECKOUT, cardNumber: DECLINED_CARD });
    const failing = checkout(alice);
    await payment.waitForPending(1);
    payment.failAll();
    await failing;
    vi.spyOn(OrderRepository.prototype, 'insertWithItems').mockImplementation(() => {
      throw new Error('simulated disk failure');
    });
    await checkoutWith(alice, 'approve');

    expect(t.logger.lines.length).toBeGreaterThan(0);
    expect(t.logger.text()).not.toContain(SUCCESS_CARD);
    expect(t.logger.text()).not.toContain(DECLINED_CARD);
  });
});

describe('POST /api/v1/checkout: concurrency', () => {
  it('concurrent submissions for the same cart create exactly one order (20 runs)', async () => {
    for (let run = 0; run < 20; run++) {
      t.close();
      payment = new ControllablePaymentProvider();
      t = createTestApp({ paymentProvider: payment });
      alice = t.cookieFor(SEED_CUSTOMER_A_ID);
      await addItem(alice, 1, 2);

      const requests = Array.from({ length: 5 }, () => checkout(alice));
      await payment.waitForPending(1);
      // Give the other requests time to reach the reservation step.
      await new Promise((resolve) => setTimeout(resolve, 20));
      payment.approveAll();
      const responses = await Promise.all(requests);

      expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(responses.filter((r) => r.status === 409).map(errorCode)).toEqual(Array(4).fill('CHECKOUT_IN_PROGRESS'));
      expect(payment.requests).toHaveLength(1);
      expect(orderCount()).toBe(2);
      expect(stock(1)).toBe(48);
    }
  });

  it('concurrent checkouts by two customers cannot oversell: one succeeds, the other fails the finalize re-check', async () => {
    await addItem(alice, 3, 2);
    await addItem(ben, 3, 2);

    const both = [checkout(alice), checkout(ben)];
    await payment.waitForPending(2);
    payment.approveAll();
    const responses = await Promise.all(both);

    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(responses.map(errorCode).filter((c) => c !== undefined)).toEqual(['INSUFFICIENT_STOCK']);
    expect(stock(3)).toBe(1);
    expect(orderCount()).toBe(2);
  });

  it('the order total matches what was charged', async () => {
    await addItem(alice, 1, 3);

    const res = await checkoutWith(alice, 'approve');

    expect(bodyOf<{ order: OrderBody }>(res).order.totalCents).toBe(payment.requests[0]?.amountCents);
  });
});
