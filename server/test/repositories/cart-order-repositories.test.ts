import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runInTransaction, TransactionMisuseError } from '../../src/db/transaction.ts';
import { CartRepository } from '../../src/repositories/cart-repository.ts';
import { formatOrderNumber, OrderRepository, type NewOrder } from '../../src/repositories/order-repository.ts';
import { SEED_CUSTOMER_A_ID, SEED_CUSTOMER_B_ID } from '../../db/seed/seed-data.ts';
import { createSeededDatabase, scalar, T0 } from '../helpers/test-db.ts';

let db: DatabaseSync;
let carts: CartRepository;
let orders: OrderRepository;

beforeEach(() => {
  db = createSeededDatabase();
  carts = new CartRepository(db);
  orders = new OrderRepository(db);
});

afterEach(() => {
  db.close();
});

describe('CartRepository: current cart lifecycle', () => {
  it('has no current cart for seeded customers until one is created', () => {
    expect(carts.findCurrentForCustomer(SEED_CUSTOMER_A_ID)).toBeUndefined();
    // Customer B's seeded cart is CHECKED_OUT, so it is not current.
    expect(carts.findCurrentForCustomer(SEED_CUSTOMER_B_ID)).toBeUndefined();
  });

  it('creates an OPEN cart and refuses a second current cart', () => {
    const cart = carts.createOpen(SEED_CUSTOMER_A_ID, T0);

    expect(cart).toMatchObject({ customerId: SEED_CUSTOMER_A_ID, status: 'OPEN', checkedOutAt: null });
    expect(carts.findCurrentForCustomer(SEED_CUSTOMER_A_ID)?.id).toBe(cart.id);
    expect(() => carts.createOpen(SEED_CUSTOMER_A_ID, T0)).toThrow(/UNIQUE constraint failed/);
  });

  it('creates a new OPEN cart for Customer B alongside the retained CHECKED_OUT cart', () => {
    const cart = carts.createOpen(SEED_CUSTOMER_B_ID, T0);

    expect(cart.id).not.toBe(1);
    expect(carts.findById(1)?.status).toBe('CHECKED_OUT');
  });

  it('transitionStatus succeeds once and returns false on the second attempt', () => {
    const cart = carts.createOpen(SEED_CUSTOMER_A_ID, T0);

    expect(carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', T0)).toBe(true);
    expect(carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', T0)).toBe(false);
    expect(carts.findById(cart.id)?.status).toBe('CHECKING_OUT');
  });

  it('a CHECKING_OUT cart is still the current cart and blocks a new one', () => {
    const cart = carts.createOpen(SEED_CUSTOMER_A_ID, T0);
    carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', T0);

    expect(carts.findCurrentForCustomer(SEED_CUSTOMER_A_ID)?.status).toBe('CHECKING_OUT');
    expect(() => carts.createOpen(SEED_CUSTOMER_A_ID, T0)).toThrow(/UNIQUE constraint failed/);
  });

  it('sets checked_out_at only when CHECKED_OUT, and clears it on release', () => {
    const cart = carts.createOpen(SEED_CUSTOMER_A_ID, T0);
    carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', T0);

    expect(carts.findById(cart.id)?.checkedOutAt).toBeNull();
    expect(carts.transitionStatus(cart.id, 'CHECKING_OUT', 'CHECKED_OUT', '2026-03-01T12:05:00.000Z')).toBe(true);
    expect(carts.findById(cart.id)?.checkedOutAt).toBe('2026-03-01T12:05:00.000Z');
    expect(carts.findCurrentForCustomer(SEED_CUSTOMER_A_ID)).toBeUndefined();
  });

  it('releaseCheckingOutCarts returns stuck carts to OPEN', () => {
    const cart = carts.createOpen(SEED_CUSTOMER_A_ID, T0);
    carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', T0);

    expect(carts.releaseCheckingOutCarts(T0)).toBe(1);
    expect(carts.findById(cart.id)?.status).toBe('OPEN');
    expect(carts.releaseCheckingOutCarts(T0)).toBe(0);
  });
});

describe('CartRepository: items', () => {
  let cartId: number;

  beforeEach(() => {
    cartId = carts.createOpen(SEED_CUSTOMER_A_ID, T0).id;
  });

  it('adds a product, then increments the quantity of an existing line', () => {
    const first = carts.addOrIncrementItem(cartId, 1, 2, T0);
    const second = carts.addOrIncrementItem(cartId, 1, 3, T0);

    expect(second.id).toBe(first.id);
    expect(second.quantity).toBe(5);
  });

  it('refuses to increment past 99', () => {
    carts.addOrIncrementItem(cartId, 1, 98, T0);

    expect(carts.addOrIncrementItem(cartId, 1, 1, T0).quantity).toBe(99);
    expect(() => carts.addOrIncrementItem(cartId, 1, 1, T0)).toThrow(/CHECK constraint failed/);
  });

  it('allows quantities above current stock (stock is checked at checkout)', () => {
    expect(carts.addOrIncrementItem(cartId, 3, 50, T0).quantity).toBe(50);
  });

  it('lists items with current product data', () => {
    carts.addOrIncrementItem(cartId, 5, 2, T0);
    carts.addOrIncrementItem(cartId, 8, 1, T0);

    expect(carts.listItems(cartId)).toMatchObject([
      { productId: 5, productName: 'Ceramic Coffee Mug', unitPriceCents: 1250, quantity: 2, productStock: 100, productActive: true, categoryActive: true },
      { productId: 8, productName: 'Bamboo Cutting Board', unitPriceCents: 2275, quantity: 1, productStock: 0, productActive: true, categoryActive: true },
    ]);
  });

  it('reports product and category active status separately', () => {
    carts.addOrIncrementItem(cartId, 5, 1, T0);
    carts.addOrIncrementItem(cartId, 12, 1, T0);
    db.exec('UPDATE categories SET active = 0 WHERE id = 2');

    expect(carts.listItems(cartId)).toMatchObject([
      { productId: 5, productActive: true, categoryActive: false },
      { productId: 12, productActive: false, categoryActive: true },
    ]);
  });

  it('scopes item lookups, updates and deletes to the given cart', () => {
    const item = carts.addOrIncrementItem(cartId, 1, 1, T0);
    const otherCart = carts.createOpen(SEED_CUSTOMER_B_ID, T0).id;

    expect(carts.findItemInCart(otherCart, item.id)).toBeUndefined();
    expect(carts.setItemQuantity(otherCart, item.id, 5, T0)).toBe(false);
    expect(carts.deleteItem(otherCart, item.id)).toBe(false);
    expect(carts.findItemInCart(cartId, item.id)?.quantity).toBe(1);
  });

  it('replaces the quantity and deletes items', () => {
    const item = carts.addOrIncrementItem(cartId, 1, 1, T0);

    expect(carts.setItemQuantity(cartId, item.id, 7, T0)).toBe(true);
    expect(carts.findItemInCart(cartId, item.id)?.quantity).toBe(7);
    expect(carts.deleteItem(cartId, item.id)).toBe(true);
    expect(carts.listItems(cartId)).toEqual([]);
  });
});

describe('OrderRepository', () => {
  function newOrder(cartId: number, orderNumber: string): NewOrder {
    return {
      orderNumber,
      customerId: SEED_CUSTOMER_A_ID,
      cartId,
      status: 'CONFIRMED',
      shipping: { fullName: 'Alice Anders', address: '1 Test Road', city: 'Testville', postalCode: 'TE5 7ST', country: 'GB' },
      cardLast4: '1111',
      createdAt: T0,
      items: [
        { productId: 1, productName: 'Wireless Mouse', unitPriceCents: 2499, quantity: 2 },
        { productId: 9, productName: 'Testing in Practice', unitPriceCents: 3999, quantity: 1 },
      ],
    };
  }

  function checkedOutCartForA(): number {
    const cart = carts.createOpen(SEED_CUSTOMER_A_ID, T0);
    carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', T0);
    carts.transitionStatus(cart.id, 'CHECKING_OUT', 'CHECKED_OUT', T0);
    return cart.id;
  }

  it('formats order numbers as SL- plus six digits', () => {
    expect(formatOrderNumber(1)).toBe('SL-000001');
    expect(formatOrderNumber(999_999)).toBe('SL-999999');
    expect(() => formatOrderNumber(1_000_000)).toThrow(RangeError);
    expect(() => formatOrderNumber(0)).toThrow(RangeError);
  });

  it('assigns the next order number after the seeded SL-000001', () => {
    const next = runInTransaction(db, () => orders.nextOrderNumber());

    expect(next).toBe('SL-000002');
  });

  it('requires a transaction for order writes', () => {
    expect(() => orders.nextOrderNumber()).toThrow(TransactionMisuseError);
    expect(() => orders.insertWithItems(newOrder(1, 'SL-000002'))).toThrow(TransactionMisuseError);
  });

  it('inserts an order with item snapshots and a total computed from the items', () => {
    const cartId = checkedOutCartForA();
    const orderId = runInTransaction(db, () => orders.insertWithItems(newOrder(cartId, orders.nextOrderNumber())));

    const detail = orders.findByIdForCustomer(orderId, SEED_CUSTOMER_A_ID);
    expect(detail).toMatchObject({ orderNumber: 'SL-000002', cartId, status: 'CONFIRMED', totalCents: 8997, cardLast4: '1111' });
    expect(detail?.items.map((item) => item.lineTotalCents)).toEqual([4998, 3999]);
  });

  it('rolls back the whole order if an item insert fails', () => {
    const cartId = checkedOutCartForA();
    const broken = { ...newOrder(cartId, 'SL-000002'), items: [{ productId: 999, productName: 'Ghost', unitPriceCents: 100, quantity: 1 }] };

    expect(() => runInTransaction(db, () => orders.insertWithItems(broken))).toThrow(/FOREIGN KEY/);
    expect(scalar(db, 'SELECT count(*) FROM orders')).toBe(1);
  });

  it('allows only one order per cart', () => {
    const cartId = checkedOutCartForA();
    runInTransaction(db, () => orders.insertWithItems(newOrder(cartId, 'SL-000002')));

    expect(() => runInTransaction(db, () => orders.insertWithItems(newOrder(cartId, 'SL-000003')))).toThrow(
      /UNIQUE constraint failed: orders.cart_id/,
    );
  });

  describe('ownership (seeded order SL-000001 belongs to Customer B)', () => {
    it('Customer B can access the seeded order', () => {
      const order = orders.findByIdForCustomer(1, SEED_CUSTOMER_B_ID);

      expect(order).toMatchObject({ orderNumber: 'SL-000001', customerId: SEED_CUSTOMER_B_ID, totalCents: 5649 });
      expect(order?.items).toHaveLength(2);
    });

    it('the seeded order stays readable after its products and categories become unavailable', () => {
      db.exec('UPDATE products SET active = 0 WHERE id IN (5, 11)');
      db.exec('UPDATE categories SET active = 0 WHERE id IN (2, 3)');

      const order = orders.findByIdForCustomer(1, SEED_CUSTOMER_B_ID);
      expect(order).toMatchObject({ orderNumber: 'SL-000001', totalCents: 5649 });
      expect(order?.items.map((item) => item.productName)).toEqual(['Ceramic Coffee Mug', 'SQL for Testers']);
      expect(orders.listForCustomer(SEED_CUSTOMER_B_ID)).toHaveLength(1);
    });

    it('Customer A cannot access the seeded order', () => {
      expect(orders.findByIdForCustomer(1, SEED_CUSTOMER_A_ID)).toBeUndefined();
    });

    it('order history is scoped to the owner', () => {
      expect(orders.listForCustomer(SEED_CUSTOMER_B_ID)).toEqual([
        { id: 1, orderNumber: 'SL-000001', status: 'CONFIRMED', totalCents: 5649, itemCount: 3, createdAt: '2026-01-02T10:00:00.000Z' },
      ]);
      expect(orders.listForCustomer(SEED_CUSTOMER_A_ID)).toEqual([]);
    });
  });
});
