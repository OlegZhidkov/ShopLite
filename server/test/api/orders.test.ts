import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SEED_CUSTOMER_A_ID, SEED_CUSTOMER_B_ID } from '../../db/seed/seed-data.ts';
import { bodyOf, createTestApp, errorCode, type TestApp } from '../helpers/test-app.ts';

const CHECKOUT = {
  fullName: 'Alice Anders',
  address: '1 Test Road',
  city: 'Testville',
  postalCode: 'TE5 7ST',
  country: 'GB',
  cardNumber: '4111111111111111',
};
const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Resource not found.' } };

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

const get = (cookie: string, path: string) => request(t.app).get(`/api/v1${path}`).set('Cookie', cookie);

async function placeOrder(cookie: string, productId: number, quantity: number): Promise<void> {
  await request(t.app).post('/api/v1/cart/items').set('Cookie', cookie).send({ productId, quantity });
  const res = await request(t.app).post('/api/v1/checkout').set('Cookie', cookie).send(CHECKOUT);
  expect(res.status).toBe(201);
}

describe('order authentication', () => {
  it.each(['/orders', '/orders/1'])('GET %s returns 401 without a session', async (path) => {
    const res = await request(t.app).get(`/api/v1${path}`);

    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('UNAUTHENTICATED');
  });
});

describe('GET /api/v1/orders', () => {
  it("returns Customer B's seeded order summary", async () => {
    const res = await get(ben, '/orders');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      orders: [{ id: 1, orderNumber: 'SL-000001', status: 'CONFIRMED', totalCents: 5649, itemCount: 3, createdAt: '2026-01-02T10:00:00.000Z' }],
    });
  });

  it('returns only the customer’s own orders, newest first', async () => {
    expect(bodyOf<{ orders: unknown[] }>(await get(alice, '/orders')).orders).toEqual([]);

    await placeOrder(alice, 1, 1);
    await placeOrder(alice, 9, 2);

    const orders = bodyOf<{ orders: { orderNumber: string }[] }>(await get(alice, '/orders')).orders;
    expect(orders.map((o) => o.orderNumber)).toEqual(['SL-000003', 'SL-000002']);
    expect(bodyOf<{ orders: unknown[] }>(await get(ben, '/orders')).orders).toHaveLength(1);
  });
});

describe('GET /api/v1/orders/:id', () => {
  it('Customer B can access the seeded order', async () => {
    const res = await get(ben, '/orders/1');

    expect(res.status).toBe(200);
    const order = bodyOf<{ order: Record<string, unknown> }>(res).order;
    expect(Object.keys(order).sort()).toEqual(['cardLast4', 'createdAt', 'id', 'items', 'orderNumber', 'shipping', 'status', 'totalCents']);
    expect(order).toMatchObject({
      id: 1,
      orderNumber: 'SL-000001',
      status: 'CONFIRMED',
      totalCents: 5649,
      items: [
        { productId: 5, productName: 'Ceramic Coffee Mug', unitPriceCents: 1250, quantity: 2, lineTotalCents: 2500 },
        { productId: 11, productName: 'SQL for Testers', unitPriceCents: 3149, quantity: 1, lineTotalCents: 3149 },
      ],
    });
  });

  it('Customer A receives 404, identical to a non-existent or malformed order ID', async () => {
    for (const id of ['1', '999', 'abc', '0']) {
      const res = await get(alice, `/orders/${id}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
  });

  it('remains readable after its products and categories become unavailable', async () => {
    t.db.exec('UPDATE products SET active = 0 WHERE id IN (5, 11)');
    t.db.exec('UPDATE categories SET active = 0');

    const res = await get(ben, '/orders/1');

    expect(res.status).toBe(200);
    expect(bodyOf<{ order: { items: unknown[] } }>(res).order.items).toHaveLength(2);
  });

  it('returns an order the customer just placed', async () => {
    await placeOrder(alice, 1, 2);

    expect(bodyOf<{ order: { orderNumber: string; totalCents: number } }>(await get(alice, '/orders/2')).order).toMatchObject({
      orderNumber: 'SL-000002',
      totalCents: 4998,
    });
    expect((await get(ben, '/orders/2')).status).toBe(404);
  });
});
