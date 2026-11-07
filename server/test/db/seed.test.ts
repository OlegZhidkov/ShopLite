import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { verifyPassword } from '../../src/security/password.ts';
import {
  SEED_CATEGORIES,
  SEED_CUSTOMER_A_ID,
  SEED_CUSTOMER_B_ID,
  SEED_CUSTOMERS,
  SEED_PRODUCTS,
} from '../../db/seed/seed-data.ts';
import { SEED_PASSWORD_PLACEHOLDER } from '../../db/seed/seed-passwords.ts';
import { consistencyChecks, seedInvariants } from '../../tools/db/invariants.ts';
import { seedDatabase, SeedError } from '../../tools/db/seed.ts';
import { createMigratedDatabase, createSeededDatabase, scalar } from '../helpers/test-db.ts';

let db: DatabaseSync;

beforeEach(() => {
  db = createSeededDatabase();
});

afterEach(() => {
  db.close();
});

function passwordHashOf(customerId: number): string {
  return String(scalar(db, 'SELECT password_hash FROM customers WHERE id = ?', customerId));
}

describe('seed state', () => {
  it('passes every seed invariant', () => {
    const failed = seedInvariants(db).filter((result) => !result.passed);

    expect(failed).toEqual([]);
  });

  it('passes every consistency check', () => {
    const failed = consistencyChecks(db).filter((result) => !result.passed);

    expect(failed).toEqual([]);
  });

  it('contains the approved categories and catalogue', () => {
    const categories = db.prepare('SELECT id, name, active FROM categories ORDER BY id').all();
    const products = db
      .prepare('SELECT id, category_id, name, price_cents, stock, active FROM products ORDER BY id')
      .all();

    expect(categories).toEqual(SEED_CATEGORIES.map((c) => ({ id: c.id, name: c.name, active: c.active ? 1 : 0 })));
    expect(products).toEqual(
      SEED_PRODUCTS.map((p) => ({
        id: p.id,
        category_id: p.categoryId,
        name: p.name,
        price_cents: p.priceCents,
        stock: p.stock,
        active: p.active ? 1 : 0,
      })),
    );
  });

  it('stores post-order stock: seeding the order does not deduct stock', () => {
    expect(scalar(db, "SELECT stock FROM products WHERE name = 'Ceramic Coffee Mug'")).toBe(100);
    expect(scalar(db, "SELECT stock FROM products WHERE name = 'SQL for Testers'")).toBe(30);
  });

  it('includes low-stock, out-of-stock and inactive products', () => {
    expect(scalar(db, "SELECT stock FROM products WHERE name = 'USB-C Charger 65W'")).toBe(3);
    expect(scalar(db, "SELECT stock || ':' || active FROM products WHERE name = 'Bamboo Cutting Board'")).toBe('0:1');
    expect(scalar(db, "SELECT active FROM products WHERE name = 'Legacy Systems Handbook'")).toBe(0);
  });

  it("gives Customer B the seeded order SL-000001 and Customer A no orders", () => {
    const order = db.prepare("SELECT customer_id, cart_id, status, total_cents FROM orders WHERE order_number = 'SL-000001'").get();
    const items = db.prepare('SELECT product_name, unit_price_cents, quantity, line_total_cents FROM order_items ORDER BY id').all();

    expect(order).toEqual({ customer_id: SEED_CUSTOMER_B_ID, cart_id: 1, status: 'CONFIRMED', total_cents: 5649 });
    expect(items).toEqual([
      { product_name: 'Ceramic Coffee Mug', unit_price_cents: 1250, quantity: 2, line_total_cents: 2500 },
      { product_name: 'SQL for Testers', unit_price_cents: 3149, quantity: 1, line_total_cents: 3149 },
    ]);
    expect(scalar(db, 'SELECT count(*) FROM orders WHERE customer_id = ?', SEED_CUSTOMER_A_ID)).toBe(0);
    expect(scalar(db, "SELECT customer_id || ':' || status FROM carts WHERE id = 1")).toBe(`${String(SEED_CUSTOMER_B_ID)}:CHECKED_OUT`);
  });

  it('starts with no sessions, no current carts and no cart items', () => {
    expect(scalar(db, 'SELECT count(*) FROM sessions')).toBe(0);
    expect(scalar(db, "SELECT count(*) FROM carts WHERE status IN ('OPEN', 'CHECKING_OUT')")).toBe(0);
    expect(scalar(db, 'SELECT count(*) FROM cart_items')).toBe(0);
  });
});

// Passwords are never printed: assertions compare booleans only, and test names contain no secrets.
describe('seed passwords', () => {
  it('have been generated (no placeholders remain)', () => {
    const generated = SEED_CUSTOMERS.every(
      (c) => c.secret.password !== SEED_PASSWORD_PLACEHOLDER && c.secret.saltBase64 !== SEED_PASSWORD_PLACEHOLDER,
    );

    expect(generated).toBe(true);
  });

  it('use distinct salts and produce distinct hashes', () => {
    const [a, b] = SEED_CUSTOMERS;

    expect(a?.secret.saltBase64 === b?.secret.saltBase64).toBe(false);
    expect(passwordHashOf(SEED_CUSTOMER_A_ID) === passwordHashOf(SEED_CUSTOMER_B_ID)).toBe(false);
  });

  it('verify against the stored hashes, and wrong passwords do not', async () => {
    for (const customer of SEED_CUSTOMERS) {
      const hash = passwordHashOf(customer.id);
      expect(await verifyPassword(customer.secret.password, hash)).toBe(true);
      expect(await verifyPassword(`${customer.secret.password}x`, hash)).toBe(false);
    }
  });

  it('are strong (at least 16 characters with upper, lower and digits)', () => {
    const strong = SEED_CUSTOMERS.every((c) => {
      const p = c.secret.password;
      return p.length >= 16 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p);
    });

    expect(strong).toBe(true);
  });

  it('produce identical hashes on every seed run (fixed salts, never regenerated)', () => {
    const second = createSeededDatabase();
    try {
      const same = SEED_CUSTOMERS.every(
        (c) => passwordHashOf(c.id) === String(scalar(second, 'SELECT password_hash FROM customers WHERE id = ?', c.id)),
      );
      expect(same).toBe(true);
    } finally {
      second.close();
    }
  });
});

describe('seedDatabase guards', () => {
  it('refuses to seed a database that already has data', () => {
    expect(() => {
      seedDatabase(db);
    }).toThrow(/is not empty/);
  });

  it('refuses a database with the wrong schema version', () => {
    const other = createMigratedDatabase();
    try {
      other.exec('PRAGMA user_version = 9');
      expect(() => {
        seedDatabase(other);
      }).toThrow(SeedError);
    } finally {
      other.close();
    }
  });
});
