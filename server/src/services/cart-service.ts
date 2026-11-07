import type { DatabaseSync } from 'node:sqlite';
import { runInTransaction } from '../db/transaction.ts';
import type { Cart, CartItemWithProduct } from '../domain/types.ts';
import { conflict, notFound, validationError } from '../http/http-error.ts';
import { toIsoTimestamp, type Clock } from '../lib/clock.ts';
import type { CartRepository } from '../repositories/cart-repository.ts';
import type { ProductRepository } from '../repositories/product-repository.ts';

export const MAX_CART_QUANTITY = 99;

export interface CartView {
  readonly cart: Cart;
  readonly items: readonly CartItemWithProduct[];
}

export const checkoutInProgress = () =>
  conflict('CHECKOUT_IN_PROGRESS', 'This cart is being checked out and cannot be changed right now.');

/**
 * The customer's current cart (Build Specification §3.3). Each operation runs
 * in one short synchronous transaction. Check order inside an operation:
 * cart state (409) first, then item or product existence (404), then limits.
 */
export class CartService {
  readonly #db: DatabaseSync;
  readonly #carts: CartRepository;
  readonly #products: ProductRepository;
  readonly #clock: Clock;

  constructor(db: DatabaseSync, carts: CartRepository, products: ProductRepository, clock: Clock) {
    this.#db = db;
    this.#carts = carts;
    this.#products = products;
    this.#clock = clock;
  }

  getCart(customerId: number): CartView {
    const now = this.#now();
    return runInTransaction(this.#db, () => this.#view(this.#openCart(customerId, now)));
  }

  addItem(customerId: number, productId: number, quantity: number): CartView {
    const now = this.#now();
    return runInTransaction(this.#db, () => {
      const cart = this.#openCart(customerId, now);
      if (this.#products.findActiveById(productId) === undefined) {
        throw notFound();
      }
      const existing = this.#carts.listItems(cart.id).find((item) => item.productId === productId);
      if ((existing?.quantity ?? 0) + quantity > MAX_CART_QUANTITY) {
        throw validationError(`quantity: The resulting quantity would exceed ${String(MAX_CART_QUANTITY)}.`);
      }
      this.#carts.addOrIncrementItem(cart.id, productId, quantity, now);
      return this.#view(cart);
    });
  }

  setItemQuantity(customerId: number, itemId: number, quantity: number): CartView {
    const now = this.#now();
    return runInTransaction(this.#db, () => {
      const cart = this.#openCart(customerId, now);
      if (!this.#carts.setItemQuantity(cart.id, itemId, quantity, now)) {
        throw notFound();
      }
      return this.#view(cart);
    });
  }

  removeItem(customerId: number, itemId: number): CartView {
    const now = this.#now();
    return runInTransaction(this.#db, () => {
      const cart = this.#openCart(customerId, now);
      if (!this.#carts.deleteItem(cart.id, itemId)) {
        throw notFound();
      }
      return this.#view(cart);
    });
  }

  /** The current OPEN cart, created if the customer has none. 409 while CHECKING_OUT. */
  #openCart(customerId: number, now: string): Cart {
    const current = this.#carts.findCurrentForCustomer(customerId);
    if (current?.status === 'CHECKING_OUT') {
      throw checkoutInProgress();
    }
    return current ?? this.#carts.createOpen(customerId, now);
  }

  #view(cart: Cart): CartView {
    return { cart, items: this.#carts.listItems(cart.id) };
  }

  #now(): string {
    return toIsoTimestamp(this.#clock.now());
  }
}
