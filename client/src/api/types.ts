/**
 * API response objects, copied from Build Specification §4.2.
 *
 * These are compile-time types only. Responses are NOT validated at runtime:
 * the server's API tests are what hold the contract in place. Keep these in
 * step with §4.2 whenever the contract changes.
 */

export interface Customer {
  readonly id: number;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
}

export interface Category {
  readonly id: number;
  readonly name: string;
}

export interface Product {
  readonly id: number;
  readonly categoryId: number;
  readonly categoryName: string;
  readonly name: string;
  readonly description: string;
  readonly priceCents: number;
  readonly stock: number;
}

export interface CartItem {
  readonly id: number;
  readonly productId: number;
  readonly productName: string;
  readonly unitPriceCents: number;
  readonly quantity: number;
  readonly lineTotalCents: number;
  readonly available: boolean;
  readonly stock: number;
}

export interface Cart {
  readonly id: number;
  readonly items: readonly CartItem[];
  /** Sum of item quantities, computed by the API. The header shows this value. */
  readonly itemCount: number;
  readonly totalCents: number;
}

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED';

export interface OrderSummary {
  readonly id: number;
  readonly orderNumber: string;
  readonly status: OrderStatus;
  readonly totalCents: number;
  readonly itemCount: number;
  readonly createdAt: string;
}

export interface ShippingAddress {
  readonly fullName: string;
  readonly address: string;
  readonly city: string;
  readonly postalCode: string;
  readonly country: string;
}

export interface OrderItem {
  readonly id: number;
  readonly productId: number;
  readonly productName: string;
  readonly unitPriceCents: number;
  readonly quantity: number;
  readonly lineTotalCents: number;
}

export interface Order {
  readonly id: number;
  readonly orderNumber: string;
  readonly status: OrderStatus;
  readonly totalCents: number;
  readonly createdAt: string;
  readonly shipping: ShippingAddress;
  readonly cardLast4: string;
  readonly items: readonly OrderItem[];
}

/** POST /checkout body (§3.4). Every value is sent as typed; the server validates it. */
export interface CheckoutInput {
  readonly fullName: string;
  readonly address: string;
  readonly city: string;
  readonly postalCode: string;
  /** An approved country code (§3.4), or '' when none was chosen. */
  readonly country: string;
  readonly cardNumber: string;
}

/** The standard error structure (§4). */
export interface ApiErrorBody {
  readonly error: { readonly code: string; readonly message: string };
}

export interface LoginInput {
  readonly email: string;
  readonly password: string;
}

export interface RegisterInput {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  readonly password: string;
}
