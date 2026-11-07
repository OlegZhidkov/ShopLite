import type { DatabaseSync } from 'node:sqlite';
import { EXPECTED_SCHEMA_VERSION } from '../../src/db/schema-version.ts';
import {
  LOW_STOCK_THRESHOLD,
  SEED_CATEGORIES,
  SEED_CUSTOMER_B_ID,
  SEED_CUSTOMERS,
  SEED_ORDER_TOTAL_CENTS,
  SEED_PRODUCTS,
} from '../../db/seed/seed-data.ts';

export interface CheckResult {
  readonly name: string;
  readonly passed: boolean;
  readonly detail?: string;
}

function scalar(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get();
  const value = row === undefined ? undefined : Object.values(row)[0];
  return Number(value);
}

function check(name: string, passed: boolean, detail?: string): CheckResult {
  return detail === undefined ? { name, passed } : { name, passed, detail };
}

function countIs(db: DatabaseSync, name: string, sql: string, expected: number): CheckResult {
  const actual = scalar(db, sql);
  return check(name, actual === expected, `expected ${String(expected)}, found ${String(actual)}`);
}

/** SQLite structural checks that apply to every database. */
export function integrityChecks(db: DatabaseSync): CheckResult[] {
  const integrity = db.prepare('PRAGMA integrity_check').all().map((row) => String(Object.values(row)[0]));
  const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().length;
  const version = scalar(db, 'PRAGMA user_version');
  return [
    check('integrity_check', integrity.length === 1 && integrity[0] === 'ok', integrity.slice(0, 3).join('; ')),
    check('foreign_key_check', foreignKeyViolations === 0, `${String(foreignKeyViolations)} violation(s)`),
    check('schema_version', version === EXPECTED_SCHEMA_VERSION, `expected ${String(EXPECTED_SCHEMA_VERSION)}, found ${String(version)}`),
  ];
}

/** Rules every valid ShopLite database must satisfy, in any state. */
export function consistencyChecks(db: DatabaseSync): CheckResult[] {
  return [
    ...integrityChecks(db),
    countIs(db, 'no_negative_stock', 'SELECT count(*) FROM products WHERE stock < 0', 0),
    countIs(
      db,
      'order_totals_match_items',
      `SELECT count(*) FROM orders o
       WHERE o.total_cents <> (SELECT coalesce(sum(line_total_cents), 0) FROM order_items oi WHERE oi.order_id = o.id)`,
      0,
    ),
    countIs(
      db,
      'order_line_totals_match',
      'SELECT count(*) FROM order_items WHERE line_total_cents <> unit_price_cents * quantity',
      0,
    ),
    countIs(
      db,
      'orders_have_items',
      'SELECT count(*) FROM orders o WHERE NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id)',
      0,
    ),
    countIs(
      db,
      'checked_out_carts_have_one_order',
      `SELECT count(*) FROM carts c WHERE c.status = 'CHECKED_OUT'
       AND (SELECT count(*) FROM orders o WHERE o.cart_id = c.id) <> 1`,
      0,
    ),
    countIs(
      db,
      'orders_link_to_own_checked_out_cart',
      `SELECT count(*) FROM orders o JOIN carts c ON c.id = o.cart_id
       WHERE c.status <> 'CHECKED_OUT' OR c.customer_id <> o.customer_id`,
      0,
    ),
    countIs(
      db,
      'one_current_cart_per_customer',
      `SELECT count(*) FROM (SELECT customer_id FROM carts WHERE status IN ('OPEN', 'CHECKING_OUT')
       GROUP BY customer_id HAVING count(*) > 1)`,
      0,
    ),
    countIs(db, 'no_checking_out_carts_at_rest', "SELECT count(*) FROM carts WHERE status = 'CHECKING_OUT'", 0),
    countIs(
      db,
      'order_numbers_well_formed',
      "SELECT count(*) FROM orders WHERE length(order_number) <> 9 OR order_number NOT GLOB 'SL-[0-9][0-9][0-9][0-9][0-9][0-9]'",
      0,
    ),
  ];
}

/** The deterministic initial (seed) state. */
export function seedInvariants(db: DatabaseSync): CheckResult[] {
  const expectedEmails = SEED_CUSTOMERS.map((customer) => customer.email.toLowerCase()).sort().join(',');
  const actualEmails = db
    .prepare('SELECT email_normalized FROM customers ORDER BY email_normalized')
    .all()
    .map((row) => String(row.email_normalized))
    .join(',');
  const seededOrderOwner = scalar(db, "SELECT coalesce(max(customer_id), 0) FROM orders WHERE order_number = 'SL-000001'");
  const seededOrderTotal = scalar(db, "SELECT coalesce(max(total_cents), 0) FROM orders WHERE order_number = 'SL-000001'");
  const seededOrderStatus = db.prepare("SELECT status FROM orders WHERE order_number = 'SL-000001'").get();

  const stockMismatches = SEED_PRODUCTS.filter((product) => {
    const row = db.prepare('SELECT stock FROM products WHERE id = ?').get(product.id);
    return row === undefined || Number(row.stock) !== product.stock;
  }).map((product) => product.id);

  return [
    countIs(db, 'category_count', 'SELECT count(*) FROM categories', SEED_CATEGORIES.length),
    countIs(db, 'product_count', 'SELECT count(*) FROM products', SEED_PRODUCTS.length),
    countIs(db, 'customer_count', 'SELECT count(*) FROM customers', SEED_CUSTOMERS.length),
    check('customer_emails', actualEmails === expectedEmails),
    check('has_inactive_product', scalar(db, 'SELECT count(*) FROM products WHERE active = 0') >= 1),
    check(
      'has_low_stock_product',
      scalar(db, `SELECT count(*) FROM products WHERE active = 1 AND stock BETWEEN 1 AND ${String(LOW_STOCK_THRESHOLD)}`) >= 1,
    ),
    check(
      'seeded_stock_is_post_order',
      stockMismatches.length === 0,
      stockMismatches.length === 0 ? undefined : `stock differs for product id(s) ${stockMismatches.join(', ')}`,
    ),
    countIs(db, 'no_sessions', 'SELECT count(*) FROM sessions', 0),
    countIs(db, 'order_count', 'SELECT count(*) FROM orders', 1),
    check('seeded_order_owned_by_customer_b', seededOrderOwner === SEED_CUSTOMER_B_ID),
    check('seeded_order_confirmed', seededOrderStatus?.status === 'CONFIRMED'),
    check('seeded_order_total', seededOrderTotal === SEED_ORDER_TOTAL_CENTS),
    countIs(db, 'no_current_carts', "SELECT count(*) FROM carts WHERE status IN ('OPEN', 'CHECKING_OUT')", 0),
    countIs(db, 'no_cart_items', 'SELECT count(*) FROM cart_items', 0),
  ];
}
