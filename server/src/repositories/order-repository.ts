import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { nullableStr, num, oneOf, str, type Row } from '../db/row.ts';
import { assertInTransaction } from '../db/transaction.ts';
import {
  ORDER_STATUSES,
  type OrderDetail,
  type OrderItem,
  type OrderStatus,
  type OrderSummary,
  type ShippingDetails,
} from '../domain/types.ts';

const ORDER_NUMBER_PATTERN = /^SL-(\d{6})$/;
const MAX_ORDER_SEQUENCE = 999_999;

export function formatOrderNumber(sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > MAX_ORDER_SEQUENCE) {
    throw new RangeError('Order number sequence out of range.');
  }
  return `SL-${String(sequence).padStart(6, '0')}`;
}

export interface NewOrderItem {
  readonly productId: number;
  readonly productName: string;
  readonly unitPriceCents: number;
  readonly quantity: number;
}

export interface NewOrder {
  readonly orderNumber: string;
  readonly customerId: number;
  readonly cartId: number;
  readonly status: OrderStatus;
  readonly shipping: ShippingDetails;
  readonly cardLast4: string;
  readonly createdAt: string;
  readonly items: readonly NewOrderItem[];
}

function toItem(row: Row): OrderItem {
  return {
    id: num(row, 'id'),
    productId: num(row, 'product_id'),
    productName: str(row, 'product_name'),
    unitPriceCents: num(row, 'unit_price_cents'),
    quantity: num(row, 'quantity'),
    lineTotalCents: num(row, 'line_total_cents'),
  };
}

export class OrderRepository {
  readonly #db: DatabaseSync;
  readonly #maxOrderNumber: StatementSync;
  readonly #insertOrder: StatementSync;
  readonly #insertItem: StatementSync;
  readonly #listForCustomer: StatementSync;
  readonly #findForCustomer: StatementSync;
  readonly #listItems: StatementSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#maxOrderNumber = db.prepare('SELECT max(order_number) AS max_number FROM orders');
    this.#insertOrder = db.prepare(`
      INSERT INTO orders (
        order_number, customer_id, cart_id, status, total_cents,
        shipping_full_name, shipping_address, shipping_city, shipping_postal_code, shipping_country,
        card_last4, created_at
      ) VALUES (
        :orderNumber, :customerId, :cartId, :status, :totalCents,
        :fullName, :address, :city, :postalCode, :country,
        :cardLast4, :createdAt
      )
      RETURNING id
    `);
    this.#insertItem = db.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity, line_total_cents)
      VALUES (:orderId, :productId, :productName, :unitPriceCents, :quantity, :lineTotalCents)
    `);
    this.#listForCustomer = db.prepare(`
      SELECT o.id, o.order_number, o.status, o.total_cents, o.created_at,
             (SELECT coalesce(sum(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id) AS item_count
      FROM orders o
      WHERE o.customer_id = :customerId
      ORDER BY o.id DESC
    `);
    // Ownership is enforced in SQL: an order belonging to another customer is not found.
    this.#findForCustomer = db.prepare(`
      SELECT id, order_number, customer_id, cart_id, status, total_cents,
             shipping_full_name, shipping_address, shipping_city, shipping_postal_code, shipping_country,
             card_last4, created_at
      FROM orders
      WHERE id = :orderId AND customer_id = :customerId
    `);
    this.#listItems = db.prepare(`
      SELECT id, product_id, product_name, unit_price_cents, quantity, line_total_cents
      FROM order_items WHERE order_id = :orderId ORDER BY id
    `);
  }

  /** Next customer-facing order number. Must be called inside the finalize transaction. */
  nextOrderNumber(): string {
    assertInTransaction(this.#db, 'nextOrderNumber');
    const max = nullableStr(this.#maxOrderNumber.get() ?? {}, 'max_number');
    if (max === null) {
      return formatOrderNumber(1);
    }
    const match = ORDER_NUMBER_PATTERN.exec(max);
    if (match?.[1] === undefined) {
      throw new Error('Existing order number has an unexpected format.');
    }
    return formatOrderNumber(Number(match[1]) + 1);
  }

  /**
   * Inserts an order and its items; the total is computed from the items.
   * Must be called inside a transaction so the order and items are atomic.
   */
  insertWithItems(order: NewOrder): number {
    assertInTransaction(this.#db, 'insertWithItems');
    if (order.items.length === 0) {
      throw new Error('An order must contain at least one item.');
    }
    const totalCents = order.items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
    const row = this.#insertOrder.get({
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      cartId: order.cartId,
      status: order.status,
      totalCents,
      fullName: order.shipping.fullName,
      address: order.shipping.address,
      city: order.shipping.city,
      postalCode: order.shipping.postalCode,
      country: order.shipping.country,
      cardLast4: order.cardLast4,
      createdAt: order.createdAt,
    });
    if (row === undefined) {
      throw new Error('Order insert returned no row.');
    }
    const orderId = num(row, 'id');
    for (const item of order.items) {
      this.#insertItem.run({
        orderId,
        productId: item.productId,
        productName: item.productName,
        unitPriceCents: item.unitPriceCents,
        quantity: item.quantity,
        lineTotalCents: item.unitPriceCents * item.quantity,
      });
    }
    return orderId;
  }

  listForCustomer(customerId: number): OrderSummary[] {
    return this.#listForCustomer.all({ customerId }).map((row) => ({
      id: num(row, 'id'),
      orderNumber: str(row, 'order_number'),
      status: oneOf(row, 'status', ORDER_STATUSES),
      totalCents: num(row, 'total_cents'),
      itemCount: num(row, 'item_count'),
      createdAt: str(row, 'created_at'),
    }));
  }

  /** Returns the order only if it belongs to `customerId`; otherwise undefined. */
  findByIdForCustomer(orderId: number, customerId: number): OrderDetail | undefined {
    const row = this.#findForCustomer.get({ orderId, customerId });
    if (row === undefined) {
      return undefined;
    }
    return {
      id: num(row, 'id'),
      orderNumber: str(row, 'order_number'),
      customerId: num(row, 'customer_id'),
      cartId: num(row, 'cart_id'),
      status: oneOf(row, 'status', ORDER_STATUSES),
      totalCents: num(row, 'total_cents'),
      shipping: {
        fullName: str(row, 'shipping_full_name'),
        address: str(row, 'shipping_address'),
        city: str(row, 'shipping_city'),
        postalCode: str(row, 'shipping_postal_code'),
        country: str(row, 'shipping_country'),
      },
      cardLast4: str(row, 'card_last4'),
      createdAt: str(row, 'created_at'),
      items: this.#listItems.all({ orderId }).map(toItem),
    };
  }
}
