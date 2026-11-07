import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { bool, nullableStr, num, oneOf, str, type Row } from '../db/row.ts';
import {
  CART_STATUSES,
  type Cart,
  type CartItem,
  type CartItemWithProduct,
  type CartStatus,
} from '../domain/types.ts';

const CART_COLUMNS = 'id, customer_id, status, created_at, updated_at, checked_out_at';
const ITEM_COLUMNS = 'id, cart_id, product_id, quantity, created_at, updated_at';

function toCart(row: Row): Cart {
  return {
    id: num(row, 'id'),
    customerId: num(row, 'customer_id'),
    status: oneOf(row, 'status', CART_STATUSES),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    checkedOutAt: nullableStr(row, 'checked_out_at'),
  };
}

function toItem(row: Row): CartItem {
  return {
    id: num(row, 'id'),
    cartId: num(row, 'cart_id'),
    productId: num(row, 'product_id'),
    quantity: num(row, 'quantity'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}

export class CartRepository {
  readonly #findCurrent: StatementSync;
  readonly #findById: StatementSync;
  readonly #createOpen: StatementSync;
  readonly #transition: StatementSync;
  readonly #listItems: StatementSync;
  readonly #findItem: StatementSync;
  readonly #addOrIncrement: StatementSync;
  readonly #setQuantity: StatementSync;
  readonly #deleteItem: StatementSync;
  readonly #releaseCheckingOut: StatementSync;

  constructor(db: DatabaseSync) {
    this.#findCurrent = db.prepare(`
      SELECT ${CART_COLUMNS} FROM carts
      WHERE customer_id = :customerId AND status IN ('OPEN', 'CHECKING_OUT')
    `);
    this.#findById = db.prepare(`SELECT ${CART_COLUMNS} FROM carts WHERE id = :id`);
    this.#createOpen = db.prepare(`
      INSERT INTO carts (customer_id, status, created_at, updated_at, checked_out_at)
      VALUES (:customerId, 'OPEN', :now, :now, NULL)
      RETURNING ${CART_COLUMNS}
    `);
    this.#transition = db.prepare(`
      UPDATE carts
      SET status = :to,
          updated_at = :now,
          checked_out_at = CASE WHEN :to = 'CHECKED_OUT' THEN :now ELSE NULL END
      WHERE id = :id AND status = :from
    `);
    this.#listItems = db.prepare(`
      SELECT ci.id, ci.cart_id, ci.product_id, ci.quantity, ci.created_at, ci.updated_at,
             p.name AS product_name, p.price_cents AS unit_price_cents,
             p.stock AS product_stock, p.active AS product_active,
             c.active AS category_active
      FROM cart_items ci
        JOIN products p ON p.id = ci.product_id
        JOIN categories c ON c.id = p.category_id
      WHERE ci.cart_id = :cartId
      ORDER BY ci.id
    `);
    this.#findItem = db.prepare(
      `SELECT ${ITEM_COLUMNS} FROM cart_items WHERE id = :itemId AND cart_id = :cartId`,
    );
    this.#addOrIncrement = db.prepare(`
      INSERT INTO cart_items (cart_id, product_id, quantity, created_at, updated_at)
      VALUES (:cartId, :productId, :quantity, :now, :now)
      ON CONFLICT (cart_id, product_id)
      DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at
      RETURNING ${ITEM_COLUMNS}
    `);
    this.#setQuantity = db.prepare(`
      UPDATE cart_items SET quantity = :quantity, updated_at = :now
      WHERE id = :itemId AND cart_id = :cartId
    `);
    this.#deleteItem = db.prepare('DELETE FROM cart_items WHERE id = :itemId AND cart_id = :cartId');
    this.#releaseCheckingOut = db.prepare(`
      UPDATE carts SET status = 'OPEN', updated_at = :now, checked_out_at = NULL
      WHERE status = 'CHECKING_OUT'
    `);
  }

  /** The customer's current cart (OPEN or CHECKING_OUT), if any. */
  findCurrentForCustomer(customerId: number): Cart | undefined {
    const row = this.#findCurrent.get({ customerId });
    return row === undefined ? undefined : toCart(row);
  }

  findById(id: number): Cart | undefined {
    const row = this.#findById.get({ id });
    return row === undefined ? undefined : toCart(row);
  }

  /** Creates a new OPEN cart. Throws a UNIQUE constraint error if a current cart exists. */
  createOpen(customerId: number, now: string): Cart {
    const row = this.#createOpen.get({ customerId, now });
    if (row === undefined) {
      throw new Error('Cart insert returned no row.');
    }
    return toCart(row);
  }

  /**
   * Conditional status change: succeeds only if the cart is currently in `from`.
   * Returns false (and changes nothing) otherwise.
   */
  transitionStatus(id: number, from: CartStatus, to: CartStatus, now: string): boolean {
    return this.#transition.run({ id, from, to, now }).changes === 1;
  }

  listItems(cartId: number): CartItemWithProduct[] {
    return this.#listItems.all({ cartId }).map((row) => ({
      ...toItem(row),
      productName: str(row, 'product_name'),
      unitPriceCents: num(row, 'unit_price_cents'),
      productStock: num(row, 'product_stock'),
      productActive: bool(row, 'product_active'),
      categoryActive: bool(row, 'category_active'),
    }));
  }

  /** A cart item only if it belongs to the given cart. */
  findItemInCart(cartId: number, itemId: number): CartItem | undefined {
    const row = this.#findItem.get({ cartId, itemId });
    return row === undefined ? undefined : toItem(row);
  }

  /**
   * Adds a product, or increases the existing quantity. Throws a CHECK
   * constraint error if the resulting quantity would exceed 99.
   */
  addOrIncrementItem(cartId: number, productId: number, quantity: number, now: string): CartItem {
    const row = this.#addOrIncrement.get({ cartId, productId, quantity, now });
    if (row === undefined) {
      throw new Error('Cart item upsert returned no row.');
    }
    return toItem(row);
  }

  /** Replaces the quantity of an item in the given cart. Returns false if not found. */
  setItemQuantity(cartId: number, itemId: number, quantity: number, now: string): boolean {
    return this.#setQuantity.run({ cartId, itemId, quantity, now }).changes === 1;
  }

  deleteItem(cartId: number, itemId: number): boolean {
    return this.#deleteItem.run({ cartId, itemId }).changes === 1;
  }

  /** Startup recovery: returns every CHECKING_OUT cart to OPEN. Returns the count. */
  releaseCheckingOutCarts(now: string): number {
    return Number(this.#releaseCheckingOut.run({ now }).changes);
  }
}
