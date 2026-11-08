import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SEED_CUSTOMER_A_ID, SEED_CUSTOMER_B_ID } from '../../db/seed/seed-data.ts';
import { CartRepository } from '../../src/repositories/cart-repository.ts';
import { bodyOf, createTestApp, errorCode, type TestApp } from '../helpers/test-app.ts';
import { scalar, T0 } from '../helpers/test-db.ts';

interface CartItemBody {
  id: number;
  productId: number;
  quantity: number;
  available: boolean;
}
interface CartBody {
  id: number;
  items: CartItemBody[];
  itemCount: number;
  totalCents: number;
}

let t: TestApp;
let alice: string;
let ben: string;

beforeEach(() => {
  t = createTestApp();
  alice = t.cookieFor(SEED_CUSTOMER_A_ID);
  ben = t.cookieFor(SEED_CUSTOMER_B_ID);
});

afterEach(() => {
  t.close();
});

const cartOf = (res: request.Response): CartBody => bodyOf<{ cart: CartBody }>(res).cart;
const getCart = (cookie: string) => request(t.app).get('/api/v1/cart').set('Cookie', cookie);
const addItem = (cookie: string, body: unknown) => request(t.app).post('/api/v1/cart/items').set('Cookie', cookie).send(body as object);
const patchItem = (cookie: string, id: number | string, body: unknown) =>
  request(t.app).patch(`/api/v1/cart/items/${String(id)}`).set('Cookie', cookie).send(body as object);
const deleteItem = (cookie: string, id: number | string) => request(t.app).delete(`/api/v1/cart/items/${String(id)}`).set('Cookie', cookie);

const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Resource not found.' } };

async function itemIdFor(cookie: string, productId: number, quantity = 1): Promise<number> {
  const cart = cartOf(await addItem(cookie, { productId, quantity }));
  const item = cart.items.find((i) => i.productId === productId);
  if (item === undefined) {
    throw new Error('item not added');
  }
  return item.id;
}

function setCartStatus(customerId: number, to: 'CHECKING_OUT' | 'CHECKED_OUT'): void {
  const carts = new CartRepository(t.db);
  const cart = carts.findCurrentForCustomer(customerId);
  if (cart === undefined) {
    throw new Error('no current cart');
  }
  carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', T0);
  if (to === 'CHECKED_OUT') {
    carts.transitionStatus(cart.id, 'CHECKING_OUT', 'CHECKED_OUT', T0);
  }
}

describe('cart authentication and check order', () => {
  it.each([
    ['GET', '/cart'],
    ['POST', '/cart/items'],
    ['PATCH', '/cart/items/1'],
    ['DELETE', '/cart/items/1'],
  ])('%s %s returns 401 without a session', async (method, path) => {
    const res = await request(t.app)[method.toLowerCase() as 'get'](`/api/v1${path}`);

    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('UNAUTHENTICATED');
  });

  it('returns 401 before validating an invalid or malformed body', async () => {
    const invalid = await request(t.app).post('/api/v1/cart/items').send({ productId: 'x' });
    const malformed = await request(t.app).patch('/api/v1/cart/items/abc').set('Content-Type', 'application/json').send('{');

    expect(invalid.status).toBe(401);
    expect(malformed.status).toBe(401);
  });

  it('validates the body (400) before the cart state (409)', async () => {
    await getCart(alice);
    setCartStatus(SEED_CUSTOMER_A_ID, 'CHECKING_OUT');

    expect((await addItem(alice, { productId: 1, quantity: 0 })).status).toBe(400);
    expect((await addItem(alice, { productId: 1, quantity: 1 })).status).toBe(409);
  });
});

describe('GET /api/v1/cart', () => {
  it('creates an empty OPEN cart on first access and returns the same cart afterwards', async () => {
    const first = await getCart(alice);
    const second = await getCart(alice);

    expect(first.status).toBe(200);
    expect(first.body).toEqual({ cart: { id: 2, items: [], itemCount: 0, totalCents: 0 } });
    expect(cartOf(second).id).toBe(2);
    expect(scalar(t.db, 'SELECT count(*) FROM carts WHERE customer_id = ?', SEED_CUSTOMER_A_ID)).toBe(1);
  });

  it('persists across sessions (logout/login)', async () => {
    await addItem(alice, { productId: 1, quantity: 2 });
    const laterSession = t.cookieFor(SEED_CUSTOMER_A_ID);

    expect(cartOf(await getCart(laterSession)).itemCount).toBe(2);
  });

  it('keeps carts separate per customer', async () => {
    await addItem(alice, { productId: 1, quantity: 2 });

    expect(cartOf(await getCart(ben)).items).toEqual([]);
  });

  it('returns 409 CHECKOUT_IN_PROGRESS while CHECKING_OUT and never creates a second cart', async () => {
    await getCart(alice);
    setCartStatus(SEED_CUSTOMER_A_ID, 'CHECKING_OUT');

    const res = await getCart(alice);

    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('CHECKOUT_IN_PROGRESS');
    expect(scalar(t.db, 'SELECT count(*) FROM carts WHERE customer_id = ?', SEED_CUSTOMER_A_ID)).toBe(1);
  });

  it('creates a new OPEN cart after CHECKED_OUT and keeps the old one', async () => {
    const old = cartOf(await getCart(alice)).id;
    setCartStatus(SEED_CUSTOMER_A_ID, 'CHECKED_OUT');

    const next = cartOf(await getCart(alice));

    expect(next.id).not.toBe(old);
    expect(next.items).toEqual([]);
    expect(scalar(t.db, 'SELECT status FROM carts WHERE id = ?', old)).toBe('CHECKED_OUT');
  });

  it("creates a new cart for Customer B next to the seeded CHECKED_OUT cart", async () => {
    expect(cartOf(await getCart(ben)).id).not.toBe(1);
    expect(scalar(t.db, 'SELECT status FROM carts WHERE id = 1')).toBe('CHECKED_OUT');
  });
});

describe('POST /api/v1/cart/items', () => {
  it('adds a product and returns the full cart with current prices', async () => {
    const res = await addItem(alice, { productId: 1, quantity: 3 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      cart: {
        id: 2,
        items: [
          {
            id: 1,
            productId: 1,
            productName: 'Wireless Mouse',
            unitPriceCents: 2499,
            quantity: 3,
            lineTotalCents: 7497,
            available: true,
            stock: 50,
          },
        ],
        itemCount: 3,
        totalCents: 7497,
      },
    });
  });

  it('increments an existing line instead of adding a second one', async () => {
    await addItem(alice, { productId: 1, quantity: 2 });
    const cart = cartOf(await addItem(alice, { productId: 1, quantity: 5 }));

    expect(cart.items).toHaveLength(1);
    expect(cart.items[0]?.quantity).toBe(7);
  });

  it('allows exactly 99 and rejects a resulting quantity above 99 without changing the line', async () => {
    await addItem(alice, { productId: 1, quantity: 98 });
    expect(cartOf(await addItem(alice, { productId: 1, quantity: 1 })).items[0]?.quantity).toBe(99);

    const res = await addItem(alice, { productId: 1, quantity: 1 });
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
    expect(cartOf(await getCart(alice)).items[0]?.quantity).toBe(99);
  });

  it('allows quantities above current stock (checked at checkout)', async () => {
    expect(cartOf(await addItem(alice, { productId: 3, quantity: 50 })).items[0]).toMatchObject({ quantity: 50, stock: 3 });
  });

  it('adds an out-of-stock but available product', async () => {
    expect((await addItem(alice, { productId: 8, quantity: 1 })).status).toBe(200);
  });

  it('returns the same 404 NOT_FOUND for missing, inactive and inactive-category products', async () => {
    t.db.exec('UPDATE categories SET active = 0 WHERE id = 2');

    for (const productId of [999, 12, 5]) {
      const res = await addItem(alice, { productId, quantity: 1 });
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
    expect(cartOf(await getCart(alice)).items).toEqual([]);
  });

  it.each([
    ['quantity 0', { productId: 1, quantity: 0 }],
    ['quantity 100', { productId: 1, quantity: 100 }],
    ['fractional quantity', { productId: 1, quantity: 1.5 }],
    ['string quantity', { productId: 1, quantity: '2' }],
    ['missing quantity', { productId: 1 }],
    ['productId 0', { productId: 0, quantity: 1 }],
    ['negative productId', { productId: -1, quantity: 1 }],
    ['string productId', { productId: '1', quantity: 1 }],
    ['missing productId', { quantity: 1 }],
    ['unknown field', { productId: 1, quantity: 1, priceCents: 1 }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await addItem(alice, body);

    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
  });
});

describe('PATCH /api/v1/cart/items/:id', () => {
  it('replaces the quantity', async () => {
    const itemId = await itemIdFor(alice, 1, 5);

    const cart = cartOf(await patchItem(alice, itemId, { quantity: 2 }));

    expect(cart.items[0]?.quantity).toBe(2);
    expect(cart.totalCents).toBe(4998);
  });

  it.each([0, 100, 1.5, '3'])('rejects quantity %j with 400', async (quantity) => {
    const itemId = await itemIdFor(alice, 1);

    expect((await patchItem(alice, itemId, { quantity })).status).toBe(400);
  });

  it("returns 404 for another customer's item, a missing item and a malformed ID", async () => {
    const bensItem = await itemIdFor(ben, 1);
    await getCart(alice);

    for (const id of [bensItem, 999, 'abc', '0']) {
      const res = await patchItem(alice, id, { quantity: 2 });
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
    expect(cartOf(await getCart(ben)).items[0]?.quantity).toBe(1);
  });

  it('returns 409 CHECKOUT_IN_PROGRESS while CHECKING_OUT', async () => {
    const itemId = await itemIdFor(alice, 1);
    setCartStatus(SEED_CUSTOMER_A_ID, 'CHECKING_OUT');

    const res = await patchItem(alice, itemId, { quantity: 2 });

    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('CHECKOUT_IN_PROGRESS');
  });
});

describe('DELETE /api/v1/cart/items/:id', () => {
  it('removes the item and returns the updated cart', async () => {
    const mouse = await itemIdFor(alice, 1);
    await itemIdFor(alice, 5, 2);

    const res = await deleteItem(alice, mouse);

    expect(res.status).toBe(200);
    expect(cartOf(res)).toMatchObject({ itemCount: 2, totalCents: 2500 });
    expect(cartOf(res).items.map((i) => i.productId)).toEqual([5]);
  });

  it("returns 404 for another customer's item and leaves it in place", async () => {
    const bensItem = await itemIdFor(ben, 1);

    expect((await deleteItem(alice, bensItem)).status).toBe(404);
    expect(cartOf(await getCart(ben)).items).toHaveLength(1);
  });

  it('returns 409 CHECKOUT_IN_PROGRESS while CHECKING_OUT', async () => {
    const itemId = await itemIdFor(alice, 1);
    setCartStatus(SEED_CUSTOMER_A_ID, 'CHECKING_OUT');

    expect(errorCode(await deleteItem(alice, itemId))).toBe('CHECKOUT_IN_PROGRESS');
  });
});

describe('cart totals and availability', () => {
  it('uses current product prices', async () => {
    await addItem(alice, { productId: 1, quantity: 2 });
    t.db.exec('UPDATE products SET price_cents = 3000 WHERE id = 1');

    expect(cartOf(await getCart(alice))).toMatchObject({ itemCount: 2, totalCents: 6000 });
  });

  it('keeps unavailable items in the cart, flagged, and counts them in the total', async () => {
    await addItem(alice, { productId: 1, quantity: 1 });
    await addItem(alice, { productId: 5, quantity: 2 });
    t.db.exec('UPDATE categories SET active = 0 WHERE id = 2');

    const cart = cartOf(await getCart(alice));

    expect(cart.items.map((i) => [i.productId, i.available])).toEqual([
      [1, true],
      [5, false],
    ]);
    expect(cart.totalCents).toBe(2499 + 2500);
  });

  it('lets the customer remove an unavailable item', async () => {
    const mug = await itemIdFor(alice, 5);
    t.db.exec('UPDATE products SET active = 0 WHERE id = 5');

    expect(cartOf(await deleteItem(alice, mug)).items).toEqual([]);
  });
});

describe('cart validation messages (§4.4)', () => {
  const PRODUCT_ID = 'productId: Product ID must be a positive whole number.';
  const QUANTITY = 'quantity: Quantity must be a whole number from 1 to 99.';
  const validationError = (message: string) => ({ error: { code: 'VALIDATION_ERROR', message } });

  it.each([
    ['missing productId', { quantity: 1 }, PRODUCT_ID],
    ['string productId', { productId: '1', quantity: 1 }, PRODUCT_ID],
    ['null productId', { productId: null, quantity: 1 }, PRODUCT_ID],
    ['productId 0', { productId: 0, quantity: 1 }, PRODUCT_ID],
    ['negative productId', { productId: -1, quantity: 1 }, PRODUCT_ID],
    ['fractional productId', { productId: 1.5, quantity: 1 }, PRODUCT_ID],
    ['productId above the safe-integer range', { productId: 2 ** 53, quantity: 1 }, PRODUCT_ID],
    ['both invalid (productId is reported first)', { productId: 'x', quantity: 'y' }, PRODUCT_ID],
    ['missing quantity', { productId: 1 }, QUANTITY],
    ['quantity 0', { productId: 1, quantity: 0 }, QUANTITY],
    ['quantity 100', { productId: 1, quantity: 100 }, QUANTITY],
    ['fractional quantity', { productId: 1, quantity: 1.5 }, QUANTITY],
    ['string quantity', { productId: 1, quantity: '2' }, QUANTITY],
    ['null quantity', { productId: 1, quantity: null }, QUANTITY],
  ])('POST /cart/items with %s', async (_label, body, message) => {
    const res = await addItem(alice, body);

    expect(res.status).toBe(400);
    expect(bodyOf(res)).toEqual(validationError(message));
  });

  it('keeps the message for a combined quantity over 99', async () => {
    await addItem(alice, { productId: 1, quantity: 98 });

    const res = await addItem(alice, { productId: 1, quantity: 2 });

    expect(bodyOf(res)).toEqual(validationError('quantity: The resulting quantity would exceed 99.'));
  });

  it.each([
    ['quantity 0', { quantity: 0 }],
    ['quantity 100', { quantity: 100 }],
    ['fractional quantity', { quantity: 2.5 }],
    ['string quantity', { quantity: 'x' }],
    ['null quantity', { quantity: null }],
    ['missing quantity', {}],
  ])('PATCH /cart/items/:id with %s', async (_label, body) => {
    const item = cartOf(await addItem(alice, { productId: 1, quantity: 1 })).items[0];

    const res = await patchItem(alice, item?.id ?? 0, body);

    expect(res.status).toBe(400);
    expect(bodyOf(res)).toEqual(validationError(QUANTITY));
  });
});
