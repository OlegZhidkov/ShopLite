import type { OrderDetail, OrderSummary } from '../domain/types.ts';
import { notFound } from '../http/http-error.ts';
import type { OrderRepository } from '../repositories/order-repository.ts';

/** Owner-scoped order access (Build Specification §3.5). */
export class OrderService {
  readonly #orders: OrderRepository;

  constructor(orders: OrderRepository) {
    this.#orders = orders;
  }

  /** Newest first. */
  list(customerId: number): OrderSummary[] {
    return this.#orders.listForCustomer(customerId);
  }

  /** Another customer's order is 404, identical to a non-existent order. */
  get(customerId: number, orderId: number): OrderDetail {
    const order = this.#orders.findByIdForCustomer(orderId, customerId);
    if (order === undefined) {
      throw notFound();
    }
    return order;
  }
}
