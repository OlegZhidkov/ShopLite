import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { bool, num, str, type Row } from '../db/row.ts';
import type { Product } from '../domain/types.ts';

const PRODUCT_COLUMNS = `
  p.id, p.category_id, c.name AS category_name, p.name, p.description,
  p.price_cents, p.stock, p.active
`;

function toProduct(row: Row): Product {
  return {
    id: num(row, 'id'),
    categoryId: num(row, 'category_id'),
    categoryName: str(row, 'category_name'),
    name: str(row, 'name'),
    description: str(row, 'description'),
    priceCents: num(row, 'price_cents'),
    stock: num(row, 'stock'),
    active: bool(row, 'active'),
  };
}

/** Builds a LIKE pattern that treats %, _ and \ in the search text literally. */
export function toSearchPattern(search: string): string {
  const escaped = search.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`);
  return `%${escaped}%`;
}

export interface ProductListFilter {
  readonly search?: string;
  readonly categoryId?: number;
}

export class ProductRepository {
  readonly #list: StatementSync;
  readonly #findActiveById: StatementSync;
  readonly #findById: StatementSync;
  readonly #decrementStock: StatementSync;

  constructor(db: DatabaseSync) {
    this.#list = db.prepare(`
      SELECT ${PRODUCT_COLUMNS}
      FROM products p JOIN categories c ON c.id = p.category_id
      WHERE p.active = 1
        AND (:pattern IS NULL OR p.name_normalized LIKE :pattern ESCAPE '\\')
        AND (:categoryId IS NULL OR p.category_id = :categoryId)
      ORDER BY p.id
    `);
    this.#findActiveById = db.prepare(`
      SELECT ${PRODUCT_COLUMNS}
      FROM products p JOIN categories c ON c.id = p.category_id
      WHERE p.id = :id AND p.active = 1
    `);
    this.#findById = db.prepare(`
      SELECT ${PRODUCT_COLUMNS}
      FROM products p JOIN categories c ON c.id = p.category_id
      WHERE p.id = :id
    `);
    this.#decrementStock = db.prepare(`
      UPDATE products
      SET stock = stock - :quantity, updated_at = :now
      WHERE id = :id AND active = 1 AND stock >= :quantity
    `);
  }

  /** Active products only, optionally filtered by name search and/or category. */
  list(filter: ProductListFilter = {}): Product[] {
    return this.#list
      .all({
        pattern: filter.search === undefined ? null : toSearchPattern(filter.search),
        categoryId: filter.categoryId ?? null,
      })
      .map(toProduct);
  }

  findActiveById(id: number): Product | undefined {
    const row = this.#findActiveById.get({ id });
    return row === undefined ? undefined : toProduct(row);
  }

  /** Any product regardless of active status (used to re-check at checkout). */
  findById(id: number): Product | undefined {
    const row = this.#findById.get({ id });
    return row === undefined ? undefined : toProduct(row);
  }

  /**
   * Conditionally decrements stock. Returns false (and changes nothing) if the
   * product is inactive, missing or has insufficient stock.
   */
  decrementStock(id: number, quantity: number, now: string): boolean {
    return this.#decrementStock.run({ id, quantity, now }).changes === 1;
  }
}
