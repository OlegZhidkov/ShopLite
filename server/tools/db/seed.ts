import type { DatabaseSync } from 'node:sqlite';
import { readSchemaVersion } from '../../src/db/connection.ts';
import { EXPECTED_SCHEMA_VERSION } from '../../src/db/schema-version.ts';
import { runInTransaction } from '../../src/db/transaction.ts';
import { normalizeEmail } from '../../src/domain/types.ts';
import { hashPasswordWithSalt, SCRYPT_PARAMS } from '../../src/security/password.ts';
import {
  SEED_CARTS,
  SEED_CATEGORIES,
  SEED_CUSTOMERS,
  SEED_ORDERS,
  SEED_PRODUCTS,
  SEED_TIMESTAMP,
} from '../../db/seed/seed-data.ts';
import { SEED_PASSWORD_PLACEHOLDER, type SeedCustomerSecret } from '../../db/seed/seed-passwords.ts';

export class SeedError extends Error {
  override name = 'SeedError';
}

const SEEDED_TABLES = ['categories', 'products', 'customers', 'sessions', 'carts', 'cart_items', 'orders', 'order_items'];

/** Validates a seed secret without ever including its value in an error message. */
export function seedSalt(secret: SeedCustomerSecret, label: string): Buffer {
  if (secret.password === SEED_PASSWORD_PLACEHOLDER || secret.saltBase64 === SEED_PASSWORD_PLACEHOLDER) {
    throw new SeedError(`Seed password for ${label} has not been generated (placeholder present).`);
  }
  const salt = Buffer.from(secret.saltBase64, 'base64');
  if (salt.length !== SCRYPT_PARAMS.saltLength) {
    throw new SeedError(`Seed salt for ${label} must be ${String(SCRYPT_PARAMS.saltLength)} bytes.`);
  }
  return salt;
}

/**
 * Loads the deterministic seed into a freshly migrated, empty database.
 * Never generates passwords; uses the fixed values in seed-passwords.ts.
 */
export function seedDatabase(db: DatabaseSync): void {
  const version = readSchemaVersion(db);
  if (version !== EXPECTED_SCHEMA_VERSION) {
    throw new SeedError(`Database schema version ${String(version)} is not ${String(EXPECTED_SCHEMA_VERSION)}.`);
  }
  for (const table of SEEDED_TABLES) {
    const row = db.prepare(`SELECT count(*) AS n FROM ${table}`).get();
    if (Number(row?.n) !== 0) {
      throw new SeedError(`Refusing to seed: table ${table} is not empty.`);
    }
  }

  const salts = SEED_CUSTOMERS.map((customer) => seedSalt(customer.secret, customer.label));
  const distinct = new Set(salts.map((salt) => salt.toString('base64')));
  if (distinct.size !== salts.length) {
    throw new SeedError('Seed customers must have distinct salts.');
  }
  // Hash outside the transaction (CPU-bound, deterministic).
  const passwordHashes = SEED_CUSTOMERS.map((customer, index) => {
    const salt = salts[index];
    if (salt === undefined) {
      throw new SeedError('Missing salt.');
    }
    return hashPasswordWithSalt(customer.secret.password, salt);
  });

  runInTransaction(db, () => {
    const insertCategory = db.prepare(
      'INSERT INTO categories (id, name, active, created_at) VALUES (?, ?, ?, ?)',
    );
    for (const category of SEED_CATEGORIES) {
      insertCategory.run(category.id, category.name, category.active ? 1 : 0, SEED_TIMESTAMP);
    }

    const insertProduct = db.prepare(`
      INSERT INTO products (id, category_id, name, description, price_cents, stock, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const product of SEED_PRODUCTS) {
      insertProduct.run(
        product.id,
        product.categoryId,
        product.name,
        product.description,
        product.priceCents,
        product.stock,
        product.active ? 1 : 0,
        SEED_TIMESTAMP,
        SEED_TIMESTAMP,
      );
    }

    const insertCustomer = db.prepare(`
      INSERT INTO customers (id, email, email_normalized, first_name, last_name, password_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    SEED_CUSTOMERS.forEach((customer, index) => {
      insertCustomer.run(
        customer.id,
        customer.email,
        normalizeEmail(customer.email),
        customer.firstName,
        customer.lastName,
        passwordHashes[index] ?? '',
        SEED_TIMESTAMP,
        SEED_TIMESTAMP,
      );
    });

    const insertCart = db.prepare(`
      INSERT INTO carts (id, customer_id, status, created_at, updated_at, checked_out_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const cart of SEED_CARTS) {
      insertCart.run(cart.id, cart.customerId, cart.status, cart.createdAt, cart.checkedOutAt, cart.checkedOutAt);
    }

    const insertOrder = db.prepare(`
      INSERT INTO orders (
        id, order_number, customer_id, cart_id, status, total_cents,
        shipping_full_name, shipping_address, shipping_city, shipping_postal_code, shipping_country,
        card_last4, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertOrderItem = db.prepare(`
      INSERT INTO order_items (id, order_id, product_id, product_name, unit_price_cents, quantity, line_total_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const order of SEED_ORDERS) {
      const lines = order.items.map((item) => {
        const product = SEED_PRODUCTS.find((candidate) => candidate.id === item.productId);
        if (product === undefined) {
          throw new SeedError(`Seed order item references unknown product ${String(item.productId)}.`);
        }
        return { ...item, productName: product.name, unitPriceCents: product.priceCents };
      });
      const total = lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);
      insertOrder.run(
        order.id,
        order.orderNumber,
        order.customerId,
        order.cartId,
        order.status,
        total,
        order.shipping.fullName,
        order.shipping.address,
        order.shipping.city,
        order.shipping.postalCode,
        order.shipping.country,
        order.cardLast4,
        order.createdAt,
      );
      // Stock is NOT adjusted: seeded stock values are already post-order quantities.
      for (const line of lines) {
        insertOrderItem.run(
          line.id,
          order.id,
          line.productId,
          line.productName,
          line.unitPriceCents,
          line.quantity,
          line.unitPriceCents * line.quantity,
        );
      }
    }
  });
}
