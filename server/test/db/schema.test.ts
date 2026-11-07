import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMigratedDatabase, scalar, T0 } from '../helpers/test-db.ts';

let db: DatabaseSync;

const HASH = 'scrypt$16384$8$1$c2FsdA==$aGFzaA==';
const TOKEN_HASH = 'a'.repeat(64);

beforeEach(() => {
  db = createMigratedDatabase();
  db.exec(`
    INSERT INTO categories (id, name, active, created_at) VALUES (1, 'Cat', 1, '${T0}');
    INSERT INTO products (id, category_id, name, description, price_cents, stock, active, created_at, updated_at)
      VALUES (1, 1, 'Widget', 'A widget.', 1000, 5, 1, '${T0}', '${T0}');
    INSERT INTO products (id, category_id, name, description, price_cents, stock, active, created_at, updated_at)
      VALUES (2, 1, 'Gadget', 'A gadget.', 250, 5, 1, '${T0}', '${T0}');
    INSERT INTO customers (id, email, email_normalized, first_name, last_name, password_hash, created_at, updated_at)
      VALUES (1, 'a@x.test', 'a@x.test', 'A', 'A', '${HASH}', '${T0}', '${T0}');
  `);
});

afterEach(() => {
  db.close();
});

function insertCart(id: number, status: string, checkedOutAt: string | null = status === 'CHECKED_OUT' ? T0 : null): void {
  db.prepare('INSERT INTO carts (id, customer_id, status, created_at, updated_at, checked_out_at) VALUES (?, 1, ?, ?, ?, ?)').run(
    id,
    status,
    T0,
    T0,
    checkedOutAt,
  );
}

function insertOrder(overrides: Record<string, string | number> = {}): void {
  const values = {
    id: 1,
    order_number: 'SL-000001',
    cart_id: 1,
    status: 'CONFIRMED',
    total_cents: 1000,
    shipping_postal_code: 'AB1 2CD',
    shipping_country: 'GB',
    card_last4: '1111',
    ...overrides,
  };
  db.prepare(`
    INSERT INTO orders (id, order_number, customer_id, cart_id, status, total_cents, shipping_full_name,
      shipping_address, shipping_city, shipping_postal_code, shipping_country, card_last4, created_at)
    VALUES (:id, :order_number, 1, :cart_id, :status, :total_cents, 'Name', 'Address', 'City',
      :shipping_postal_code, :shipping_country, :card_last4, '${T0}')
  `).run(values);
}

describe('schema structure', () => {
  it('uses STRICT tables throughout', () => {
    const rows = db.prepare("SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%'").all();

    expect(rows.length).toBe(9);
    expect(rows.every((row) => row.strict === 1)).toBe(true);
  });

  it('defines the one-current-cart index over OPEN and CHECKING_OUT', () => {
    const sql = scalar(db, "SELECT sql FROM sqlite_schema WHERE name = 'ux_carts_one_current_per_customer'");

    expect(sql).toMatch(/UNIQUE INDEX ux_carts_one_current_per_customer/);
    expect(sql).toMatch(/WHERE status IN \('OPEN', 'CHECKING_OUT'\)/);
  });

  it('gives cart_items exactly one primary-key column, id', () => {
    const pk = db.prepare('SELECT name FROM pragma_table_info(?) WHERE pk > 0').all('cart_items').map((row) => row.name);

    expect(pk).toEqual(['id']);
  });

  it('enforces STRICT column types', () => {
    expect(() => { db.exec(`UPDATE products SET stock = 'many' WHERE id = 1`); }).toThrow(
      /cannot store TEXT value in INTEGER column products.stock/,
    );
  });

  it('enforces foreign keys', () => {
    expect(() => { db.exec(`INSERT INTO products (category_id, name, description, price_cents, stock, active, created_at, updated_at)
               VALUES (99, 'Orphan', 'x', 100, 1, 1, '${T0}', '${T0}')`); },
    ).toThrow(/FOREIGN KEY constraint failed/);
  });
});

describe('products', () => {
  it('generates name_normalized from name', () => {
    db.exec(`UPDATE products SET name = 'Chef''s KNIFE' WHERE id = 1`);

    expect(scalar(db, 'SELECT name_normalized FROM products WHERE id = 1')).toBe("chef's knife");
  });

  it('rejects non-ASCII product names', () => {
    expect(() => { db.exec(`UPDATE products SET name = 'Café' WHERE id = 1`); }).toThrow(/CHECK constraint failed/);
  });

  it('rejects names that differ only by case', () => {
    expect(() => { db.exec(`UPDATE products SET name = 'GADGET' WHERE id = 1`); }).toThrow(/UNIQUE constraint failed/);
  });

  it.each([
    ['price_cents = 0', /CHECK/],
    ['price_cents = -1', /CHECK/],
    ['stock = -1', /CHECK/],
    ['active = 2', /CHECK/],
  ])('rejects %s', (assignment, error) => {
    expect(() => { db.exec(`UPDATE products SET ${assignment} WHERE id = 1`); }).toThrow(error);
  });

  it('allows stock of zero', () => {
    db.exec('UPDATE products SET stock = 0 WHERE id = 1');

    expect(scalar(db, 'SELECT stock FROM products WHERE id = 1')).toBe(0);
  });
});

describe('customers and sessions', () => {
  it('rejects a duplicate normalized email', () => {
    expect(() => { db.exec(`INSERT INTO customers (email, email_normalized, first_name, last_name, password_hash, created_at, updated_at)
               VALUES ('A@X.test', 'a@x.test', 'B', 'B', '${HASH}', '${T0}', '${T0}')`); },
    ).toThrow(/UNIQUE constraint failed: customers.email_normalized/);
  });

  it('requires an scrypt password hash', () => {
    expect(() => { db.exec(`UPDATE customers SET password_hash = 'plaintext' WHERE id = 1`); }).toThrow(/CHECK/);
  });

  it('requires a 64-character session token hash', () => {
    const insert = db.prepare(`INSERT INTO sessions VALUES (?, 1, '${T0}', '${T0}', '${T0}', '${T0}')`);

    expect(() => insert.run('short')).toThrow(/CHECK/);
    insert.run(TOKEN_HASH);
    expect(scalar(db, 'SELECT count(*) FROM sessions')).toBe(1);
  });
});

describe('carts: ux_carts_one_current_per_customer', () => {
  it('rejects a second OPEN cart', () => {
    insertCart(1, 'OPEN');

    expect(() => {
      insertCart(2, 'OPEN');
    }).toThrow(/UNIQUE constraint failed: carts.customer_id/);
  });

  it('rejects OPEN plus CHECKING_OUT for the same customer', () => {
    insertCart(1, 'CHECKING_OUT');

    expect(() => {
      insertCart(2, 'OPEN');
    }).toThrow(/UNIQUE constraint failed/);
  });

  it('rejects two CHECKING_OUT carts', () => {
    insertCart(1, 'CHECKING_OUT');

    expect(() => {
      insertCart(2, 'CHECKING_OUT');
    }).toThrow(/UNIQUE constraint failed/);
  });

  it('allows a CHECKED_OUT cart alongside an OPEN cart', () => {
    insertCart(1, 'CHECKED_OUT');
    insertCart(2, 'OPEN');

    expect(scalar(db, 'SELECT count(*) FROM carts')).toBe(2);
  });

  it('allows a CHECKED_OUT cart alongside a CHECKING_OUT cart', () => {
    insertCart(1, 'CHECKED_OUT');
    insertCart(2, 'CHECKING_OUT');

    expect(scalar(db, 'SELECT count(*) FROM carts')).toBe(2);
  });

  it('rejects an unknown status', () => {
    expect(() => {
      insertCart(1, 'PENDING');
    }).toThrow(/CHECK/);
  });

  it('requires checked_out_at exactly when CHECKED_OUT', () => {
    expect(() => {
      insertCart(1, 'CHECKED_OUT', null);
    }).toThrow(/CHECK/);
    expect(() => {
      insertCart(2, 'OPEN', T0);
    }).toThrow(/CHECK/);
  });
});

describe('cart_items', () => {
  beforeEach(() => {
    insertCart(1, 'OPEN');
  });

  const insertItem = (productId: number, quantity: number): void => {
    db.prepare(`INSERT INTO cart_items (cart_id, product_id, quantity, created_at, updated_at) VALUES (1, ?, ?, '${T0}', '${T0}')`).run(
      productId,
      quantity,
    );
  };

  it.each([0, 100, -1])('rejects quantity %i', (quantity) => {
    expect(() => {
      insertItem(1, quantity);
    }).toThrow(/CHECK/);
  });

  it.each([1, 99])('accepts quantity %i', (quantity) => {
    insertItem(1, quantity);

    expect(scalar(db, 'SELECT quantity FROM cart_items')).toBe(quantity);
  });

  it('rejects the same product twice in one cart', () => {
    insertItem(1, 1);

    expect(() => {
      insertItem(1, 2);
    }).toThrow(/UNIQUE constraint failed/);
  });
});

describe('orders', () => {
  beforeEach(() => {
    insertCart(1, 'CHECKED_OUT');
  });

  it('accepts a valid order number', () => {
    insertOrder();

    expect(scalar(db, 'SELECT order_number FROM orders')).toBe('SL-000001');
  });

  it.each(['SL-0000012', 'SL-00001', 'SL-00001x', 'sl-000001', 'SL-000001 ', 'XSL-00001', 'SL000001'])(
    'rejects the order number %j',
    (orderNumber) => {
      expect(() => {
        insertOrder({ order_number: orderNumber });
      }).toThrow(/CHECK/);
    },
  );

  it('rejects a second order for the same cart', () => {
    insertOrder();

    expect(() => {
      insertOrder({ id: 2, order_number: 'SL-000002' });
    }).toThrow(/UNIQUE constraint failed: orders.cart_id/);
  });

  it('rejects a duplicate order number', () => {
    insertOrder();
    insertCart(2, 'CHECKED_OUT');

    expect(() => {
      insertOrder({ id: 2, cart_id: 2 });
    }).toThrow(/UNIQUE constraint failed: orders.order_number/);
  });

  it.each([
    { status: 'SHIPPED' },
    { total_cents: 0 },
    { card_last4: '11a1' },
    { card_last4: '11111' },
    { shipping_country: 'GBR' },
    { shipping_postal_code: 'A' },
    { shipping_postal_code: 'AB1_2CD' },
  ])('rejects %o', (override) => {
    expect(() => {
      insertOrder(override);
    }).toThrow(/CHECK/);
  });

  it('requires line_total_cents to equal unit price times quantity', () => {
    insertOrder();
    const insertItem = db.prepare(
      "INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity, line_total_cents) VALUES (1, ?, 'X', 250, 2, ?)",
    );

    expect(() => insertItem.run(2, 400)).toThrow(/CHECK/);
    insertItem.run(2, 500);
    expect(scalar(db, 'SELECT line_total_cents FROM order_items')).toBe(500);
  });
});
