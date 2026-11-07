import type { DatabaseSync } from 'node:sqlite';
import { runInTransaction } from '../db/transaction.ts';
import type { OrderDetail, ShippingDetails } from '../domain/types.ts';
import { conflict, HttpError } from '../http/http-error.ts';
import { toIsoTimestamp, type Clock } from '../lib/clock.ts';
import type { Logger } from '../lib/logger.ts';
import type { CartRepository } from '../repositories/cart-repository.ts';
import type { NewOrderItem, OrderRepository } from '../repositories/order-repository.ts';
import type { ProductRepository } from '../repositories/product-repository.ts';
import { checkoutInProgress } from './cart-service.ts';
import type { PaymentProvider, PaymentResult } from './payment-provider.ts';

export interface CheckoutRequest {
  readonly shipping: ShippingDetails;
  /** A supported test card; validated before the service is called. */
  readonly cardNumber: string;
}

interface Reservation {
  readonly cartId: number;
  /** Name and price snapshot taken at reservation; this is what is charged and ordered. */
  readonly items: readonly NewOrderItem[];
  readonly totalCents: number;
}

const cartEmpty = () => conflict('CART_EMPTY', 'Your cart is empty.');
const productUnavailable = () =>
  conflict('PRODUCT_UNAVAILABLE', 'One or more products in your cart are no longer available.');
const insufficientStock = () => conflict('INSUFFICIENT_STOCK', 'Requested quantity is not available.');
const paymentDeclined = () => new HttpError(402, 'PAYMENT_DECLINED', 'The payment was declined.');

/**
 * Checkout (Build Specification §3.4.1 and §3.4.3):
 *   reserve (short transaction) → payment (await, no transaction open)
 *   → finalize (short transaction) or release (short transaction).
 * A reserved cart is always released unless the finalize transaction committed.
 */
export class CheckoutService {
  readonly #db: DatabaseSync;
  readonly #carts: CartRepository;
  readonly #products: ProductRepository;
  readonly #orders: OrderRepository;
  readonly #payment: PaymentProvider;
  readonly #clock: Clock;
  readonly #logger: Logger;

  constructor(deps: {
    db: DatabaseSync;
    carts: CartRepository;
    products: ProductRepository;
    orders: OrderRepository;
    payment: PaymentProvider;
    clock: Clock;
    logger: Logger;
  }) {
    this.#db = deps.db;
    this.#carts = deps.carts;
    this.#products = deps.products;
    this.#orders = deps.orders;
    this.#payment = deps.payment;
    this.#clock = deps.clock;
    this.#logger = deps.logger;
  }

  async checkout(customerId: number, request: CheckoutRequest): Promise<OrderDetail> {
    const reservedAt = this.#now();
    const reservation = runInTransaction(this.#db, () => this.#reserve(customerId, reservedAt));

    let result: PaymentResult;
    try {
      result = await this.#payment.charge({ cardNumber: request.cardNumber, amountCents: reservation.totalCents });
    } catch (err) {
      this.#releaseOrFail(reservation.cartId);
      throw err;
    }

    if (result === 'DECLINED') {
      this.#releaseOrFail(reservation.cartId);
      this.#logger.info(`[checkout] Payment declined for cart ${String(reservation.cartId)}`);
      throw paymentDeclined();
    }

    let orderId: number;
    try {
      const finalizedAt = this.#now();
      orderId = runInTransaction(this.#db, () => this.#finalize(customerId, reservation, request, finalizedAt));
    } catch (err) {
      this.#releaseOrFail(reservation.cartId);
      throw err;
    }

    // The order is committed. Nothing below may release the cart.
    this.#logger.info(`[checkout] Order ${String(orderId)} created for cart ${String(reservation.cartId)}`);
    const order = this.#orders.findByIdForCustomer(orderId, customerId);
    if (order === undefined) {
      throw new Error(`Order ${String(orderId)} not found after commit.`);
    }
    return order;
  }

  /** OPEN → CHECKING_OUT plus all reserve-time checks. Any failure rolls back, leaving the cart OPEN. */
  #reserve(customerId: number, now: string): Reservation {
    const cart = this.#carts.findCurrentForCustomer(customerId);
    if (cart === undefined) {
      throw cartEmpty();
    }
    if (cart.status !== 'OPEN' || !this.#carts.transitionStatus(cart.id, 'OPEN', 'CHECKING_OUT', now)) {
      throw checkoutInProgress();
    }
    const items = this.#carts.listItems(cart.id);
    if (items.length === 0) {
      throw cartEmpty();
    }
    if (items.some((item) => !item.productActive || !item.categoryActive)) {
      throw productUnavailable();
    }
    if (items.some((item) => item.quantity > item.productStock)) {
      throw insufficientStock();
    }
    const orderItems = items.map((item) => ({
      productId: item.productId,
      productName: item.productName,
      unitPriceCents: item.unitPriceCents,
      quantity: item.quantity,
    }));
    return {
      cartId: cart.id,
      items: orderItems,
      totalCents: orderItems.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0),
    };
  }

  /**
   * Re-checks availability and stock, decrements stock, closes the cart and
   * creates the order: all or nothing.
   */
  #finalize(customerId: number, reservation: Reservation, request: CheckoutRequest, now: string): number {
    const products = reservation.items.map((item) => this.#products.findById(item.productId));
    if (products.some((product) => product === undefined || !product.active || !product.categoryActive)) {
      throw productUnavailable();
    }
    if (reservation.items.some((item, i) => (products[i]?.stock ?? 0) < item.quantity)) {
      throw insufficientStock();
    }
    for (const item of reservation.items) {
      if (!this.#products.decrementStock(item.productId, item.quantity, now)) {
        throw new Error(`Stock decrement failed for product ${String(item.productId)} after re-check.`);
      }
    }
    if (!this.#carts.transitionStatus(reservation.cartId, 'CHECKING_OUT', 'CHECKED_OUT', now)) {
      throw new Error(`Cart ${String(reservation.cartId)} is no longer CHECKING_OUT at finalize.`);
    }
    return this.#orders.insertWithItems({
      orderNumber: this.#orders.nextOrderNumber(),
      customerId,
      cartId: reservation.cartId,
      status: 'CONFIRMED',
      shipping: request.shipping,
      cardLast4: request.cardNumber.slice(-4),
      createdAt: now,
      items: reservation.items,
    });
  }

  /**
   * CHECKING_OUT → OPEN in its own short transaction (conditional, so it can
   * never reopen a CHECKED_OUT cart). If the release itself fails, the cart
   * stays CHECKING_OUT until startup recovery and the request fails with 500.
   */
  #releaseOrFail(cartId: number): void {
    try {
      const now = this.#now();
      runInTransaction(this.#db, () => this.#carts.transitionStatus(cartId, 'CHECKING_OUT', 'OPEN', now));
    } catch (err) {
      this.#logger.error(
        `[checkout] Failed to release cart ${String(cartId)}; it stays CHECKING_OUT until startup recovery`,
        err,
      );
      throw new Error(`Cart ${String(cartId)} could not be released.`, { cause: err });
    }
  }

  #now(): string {
    return toIsoTimestamp(this.#clock.now());
  }
}
