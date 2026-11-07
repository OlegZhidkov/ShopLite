import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { num, str, type Row } from '../db/row.ts';
import type { Category } from '../domain/types.ts';

export class CategoryRepository {
  readonly #listActive: StatementSync;

  constructor(db: DatabaseSync) {
    this.#listActive = db.prepare(`
      SELECT c.id, c.name
      FROM categories c
      WHERE c.active = 1
        AND EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.active = 1)
      ORDER BY c.id
    `);
  }

  /** Active categories that contain at least one active product. */
  listActiveWithActiveProducts(): Category[] {
    return this.#listActive.all().map((row: Row) => ({ id: num(row, 'id'), name: str(row, 'name') }));
  }
}
