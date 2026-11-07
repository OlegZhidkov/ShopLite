/** Domain types returned by repositories (camelCase, money in integer cents). */

export const CART_STATUSES = ['OPEN', 'CHECKING_OUT', 'CHECKED_OUT'] as const;
export type CartStatus = (typeof CART_STATUSES)[number];

export const ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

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
  /** The product's own active flag. */
  readonly active: boolean;
  /** The product's category's active flag. Available = active && categoryActive. */
  readonly categoryActive: boolean;
}

export interface CustomerRecord {
  readonly id: number;
  readonly email: string;
  readonly emailNormalized: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly passwordHash: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SessionRecord {
  readonly tokenHash: string;
  readonly customerId: number;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly idleExpiresAt: string;
  readonly absoluteExpiresAt: string;
}

export interface Cart {
  readonly id: number;
  readonly customerId: number;
  readonly status: CartStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly checkedOutAt: string | null;
}

export interface CartItem {
  readonly id: number;
  readonly cartId: number;
  readonly productId: number;
  readonly quantity: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Cart item joined with the product's current data. */
export interface CartItemWithProduct extends CartItem {
  readonly productName: string;
  readonly unitPriceCents: number;
  readonly productStock: number;
  readonly productActive: boolean;
  /** Active flag of the product's category. Available = productActive && categoryActive. */
  readonly categoryActive: boolean;
}

export interface ShippingDetails {
  readonly fullName: string;
  readonly address: string;
  readonly city: string;
  readonly postalCode: string;
  /** ISO 3166-1 alpha-2 country code. */
  readonly country: string;
}

export interface OrderSummary {
  readonly id: number;
  readonly orderNumber: string;
  readonly status: OrderStatus;
  readonly totalCents: number;
  readonly itemCount: number;
  readonly createdAt: string;
}

export interface OrderItem {
  readonly id: number;
  readonly productId: number;
  readonly productName: string;
  readonly unitPriceCents: number;
  readonly quantity: number;
  readonly lineTotalCents: number;
}

export interface OrderDetail {
  readonly id: number;
  readonly orderNumber: string;
  readonly customerId: number;
  readonly cartId: number;
  readonly status: OrderStatus;
  readonly totalCents: number;
  readonly shipping: ShippingDetails;
  readonly cardLast4: string;
  readonly createdAt: string;
  readonly items: readonly OrderItem[];
}

/** Email normalization used for uniqueness and login lookup. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
