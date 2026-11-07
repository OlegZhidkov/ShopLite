/**
 * Deterministic seed data (Build Specification v1.1, section 6).
 *
 * - Fixed IDs and timestamps; the seeded database is reproducible.
 * - Product stock values are POST-ORDER quantities: they are the stock remaining
 *   after Customer B's seeded order SL-000001. Seeding the order never adjusts stock.
 * - Passwords live in seed-passwords.ts (never displayed).
 * - Excluded from the candidate release (server/db/ is never packaged).
 */
import { SEED_CUSTOMER_A_SECRET, SEED_CUSTOMER_B_SECRET, type SeedCustomerSecret } from './seed-passwords.ts';

export const SEED_TIMESTAMP = '2026-01-01T00:00:00.000Z';

export interface SeedCategory {
  readonly id: number;
  readonly name: string;
  readonly active: boolean;
}

export interface SeedProduct {
  readonly id: number;
  readonly categoryId: number;
  readonly name: string;
  readonly description: string;
  readonly priceCents: number;
  /** Post-order stock (after SL-000001). */
  readonly stock: number;
  readonly active: boolean;
}

export interface SeedCustomer {
  readonly id: number;
  readonly label: 'Customer A' | 'Customer B';
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly secret: SeedCustomerSecret;
}

export interface SeedCart {
  readonly id: number;
  readonly customerId: number;
  readonly status: 'CHECKED_OUT';
  readonly createdAt: string;
  readonly checkedOutAt: string;
}

export interface SeedOrderItem {
  readonly id: number;
  readonly productId: number;
  readonly quantity: number;
}

export interface SeedOrder {
  readonly id: number;
  readonly orderNumber: string;
  readonly customerId: number;
  readonly cartId: number;
  readonly status: 'CONFIRMED';
  readonly shipping: {
    readonly fullName: string;
    readonly address: string;
    readonly city: string;
    readonly postalCode: string;
    readonly country: string;
  };
  readonly cardLast4: string;
  readonly createdAt: string;
  readonly items: readonly SeedOrderItem[];
}

export const SEED_CATEGORIES: readonly SeedCategory[] = [
  { id: 1, name: 'Electronics', active: true },
  { id: 2, name: 'Home & Kitchen', active: true },
  { id: 3, name: 'Books', active: true },
];

export const SEED_PRODUCTS: readonly SeedProduct[] = [
  { id: 1, categoryId: 1, name: 'Wireless Mouse', description: 'Compact wireless mouse with a USB receiver and silent buttons.', priceCents: 2499, stock: 50, active: true },
  { id: 2, categoryId: 1, name: 'Mechanical Keyboard', description: 'Full-size mechanical keyboard with tactile switches.', priceCents: 8999, stock: 20, active: true },
  { id: 3, categoryId: 1, name: 'USB-C Charger 65W', description: 'Fast 65W USB-C wall charger for laptops and phones.', priceCents: 3450, stock: 3, active: true },
  { id: 4, categoryId: 1, name: 'Noise-Cancelling Headphones', description: 'Over-ear wireless headphones with active noise cancelling.', priceCents: 19900, stock: 10, active: true },
  { id: 5, categoryId: 2, name: 'Ceramic Coffee Mug', description: 'Dishwasher-safe 350 ml ceramic mug.', priceCents: 1250, stock: 100, active: true },
  { id: 6, categoryId: 2, name: 'French Press', description: 'Borosilicate glass French press, 1 litre.', priceCents: 3200, stock: 15, active: true },
  { id: 7, categoryId: 2, name: "Chef's Knife", description: '20 cm stainless steel chef\'s knife.', priceCents: 5999, stock: 8, active: true },
  { id: 8, categoryId: 2, name: 'Bamboo Cutting Board', description: 'Large bamboo cutting board with a juice groove.', priceCents: 2275, stock: 0, active: true },
  { id: 9, categoryId: 3, name: 'Testing in Practice', description: 'A practical guide to everyday software testing.', priceCents: 3999, stock: 25, active: true },
  { id: 10, categoryId: 3, name: 'Exploratory Testing Field Guide', description: 'Charters, heuristics and note-taking for exploratory testers.', priceCents: 2700, stock: 12, active: true },
  { id: 11, categoryId: 3, name: 'SQL for Testers', description: 'Querying databases to verify application behaviour.', priceCents: 3149, stock: 30, active: true },
  { id: 12, categoryId: 3, name: 'Legacy Systems Handbook', description: 'Working safely with old codebases. No longer sold.', priceCents: 4400, stock: 5, active: false },
];

export const SEED_CUSTOMERS: readonly SeedCustomer[] = [
  { id: 1, label: 'Customer A', email: 'alice@shoplite.test', firstName: 'Alice', lastName: 'Anders', secret: SEED_CUSTOMER_A_SECRET },
  { id: 2, label: 'Customer B', email: 'ben@shoplite.test', firstName: 'Ben', lastName: 'Brooks', secret: SEED_CUSTOMER_B_SECRET },
];

/** Customer B's checked-out cart, linked to the seeded order. */
export const SEED_CARTS: readonly SeedCart[] = [
  { id: 1, customerId: 2, status: 'CHECKED_OUT', createdAt: '2026-01-02T09:30:00.000Z', checkedOutAt: '2026-01-02T10:00:00.000Z' },
];

/** Customer B's order. Total: 2 x 12.50 + 1 x 31.49 = 56.49. */
export const SEED_ORDERS: readonly SeedOrder[] = [
  {
    id: 1,
    orderNumber: 'SL-000001',
    customerId: 2,
    cartId: 1,
    status: 'CONFIRMED',
    shipping: { fullName: 'Ben Brooks', address: '42 Example Street', city: 'Testville', postalCode: '12345', country: 'US' },
    cardLast4: '1111',
    createdAt: '2026-01-02T10:00:00.000Z',
    items: [
      { id: 1, productId: 5, quantity: 2 },
      { id: 2, productId: 11, quantity: 1 },
    ],
  },
];

export const SEED_CUSTOMER_A_ID = 1;
export const SEED_CUSTOMER_B_ID = 2;
export const SEED_ORDER_TOTAL_CENTS = 5649;
export const LOW_STOCK_THRESHOLD = 5;
