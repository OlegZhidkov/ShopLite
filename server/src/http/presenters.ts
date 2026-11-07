import type { CustomerRecord, OrderDetail, OrderSummary, Product } from '../domain/types.ts';
import type { CartView } from '../services/cart-service.ts';

/** Response objects (Build Specification §4.2). Internal fields are never returned. */

export interface CustomerResponse {
  readonly id: number;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
}

export function presentCustomer(customer: CustomerRecord): CustomerResponse {
  return { id: customer.id, email: customer.email, firstName: customer.firstName, lastName: customer.lastName };
}

export interface ProductResponse {
  readonly id: number;
  readonly categoryId: number;
  readonly categoryName: string;
  readonly name: string;
  readonly description: string;
  readonly priceCents: number;
  readonly stock: number;
}

/** Only available products are ever presented, so the active flags are omitted. */
export function presentProduct(product: Product): ProductResponse {
  return {
    id: product.id,
    categoryId: product.categoryId,
    categoryName: product.categoryName,
    name: product.name,
    description: product.description,
    priceCents: product.priceCents,
    stock: product.stock,
  };
}

export interface CartItemResponse {
  readonly id: number;
  readonly productId: number;
  readonly productName: string;
  readonly unitPriceCents: number;
  readonly quantity: number;
  readonly lineTotalCents: number;
  readonly available: boolean;
  readonly stock: number;
}

export interface CartResponse {
  readonly id: number;
  readonly items: readonly CartItemResponse[];
  readonly itemCount: number;
  /** All items at current prices, including unavailable ones (§4.2). */
  readonly totalCents: number;
}

export function presentCart(view: CartView): CartResponse {
  const items = view.items.map((item) => ({
    id: item.id,
    productId: item.productId,
    productName: item.productName,
    unitPriceCents: item.unitPriceCents,
    quantity: item.quantity,
    lineTotalCents: item.unitPriceCents * item.quantity,
    available: item.productActive && item.categoryActive,
    stock: item.productStock,
  }));
  return {
    id: view.cart.id,
    items,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    totalCents: items.reduce((sum, item) => sum + item.lineTotalCents, 0),
  };
}

export interface OrderResponse {
  readonly id: number;
  readonly orderNumber: string;
  readonly status: OrderDetail['status'];
  readonly totalCents: number;
  readonly createdAt: string;
  readonly shipping: OrderDetail['shipping'];
  readonly cardLast4: string;
  readonly items: OrderDetail['items'];
}

/** Customer and cart IDs are internal and never returned (§4.2). */
export function presentOrder(order: OrderDetail): OrderResponse {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    totalCents: order.totalCents,
    createdAt: order.createdAt,
    shipping: order.shipping,
    cardLast4: order.cardLast4,
    items: order.items,
  };
}

export function presentOrderSummary(order: OrderSummary): OrderSummary {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    totalCents: order.totalCents,
    itemCount: order.itemCount,
    createdAt: order.createdAt,
  };
}
