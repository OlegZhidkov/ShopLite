import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CategoryRepository } from '../../src/repositories/category-repository.ts';
import { ProductRepository, toSearchPattern } from '../../src/repositories/product-repository.ts';
import { createSeededDatabase, scalar, T0 } from '../helpers/test-db.ts';

let db: DatabaseSync;
let products: ProductRepository;
let categories: CategoryRepository;

beforeEach(() => {
  db = createSeededDatabase();
  products = new ProductRepository(db);
  categories = new CategoryRepository(db);
});

afterEach(() => {
  db.close();
});

const names = (list: { name: string }[]): string[] => list.map((item) => item.name);

describe('ProductRepository.list', () => {
  it('returns only active products', () => {
    const list = products.list();

    expect(list).toHaveLength(11);
    expect(names(list)).not.toContain('Legacy Systems Handbook');
    expect(list.every((product) => product.active)).toBe(true);
  });

  it('includes active out-of-stock products', () => {
    expect(names(products.list())).toContain('Bamboo Cutting Board');
  });

  it('searches names case-insensitively', () => {
    expect(names(products.list({ search: 'MUG' }))).toEqual(['Ceramic Coffee Mug']);
    expect(names(products.list({ search: 'testing' }))).toEqual(['Testing in Practice', 'Exploratory Testing Field Guide']);
  });

  it('does not find inactive products by search', () => {
    expect(products.list({ search: 'legacy' })).toEqual([]);
  });

  it('filters by category', () => {
    expect(names(products.list({ categoryId: 3 }))).toEqual([
      'Testing in Practice',
      'Exploratory Testing Field Guide',
      'SQL for Testers',
    ]);
  });

  it('combines search and category filters', () => {
    expect(names(products.list({ search: 'testing', categoryId: 3 }))).toEqual([
      'Testing in Practice',
      'Exploratory Testing Field Guide',
    ]);
    expect(products.list({ search: 'mug', categoryId: 1 })).toEqual([]);
  });

  it.each(['%', '_', '\\', '%mug', 'm_g'])('treats LIKE wildcards in %j literally', (search) => {
    expect(products.list({ search })).toEqual([]);
  });

  it('builds escaped LIKE patterns', () => {
    expect(toSearchPattern('A%b_C\\')).toBe('%a\\%b\\_c\\\\%');
  });
});

describe('ProductRepository lookups and stock', () => {
  it('findActiveById hides inactive products; findById does not', () => {
    expect(products.findActiveById(12)).toBeUndefined();
    expect(products.findById(12)?.active).toBe(false);
    expect(products.findActiveById(1)).toMatchObject({ name: 'Wireless Mouse', categoryName: 'Electronics', priceCents: 2499 });
    expect(products.findById(999)).toBeUndefined();
  });

  it('decrements stock only when enough is available', () => {
    expect(products.decrementStock(3, 2, T0)).toBe(true);
    expect(products.findById(3)?.stock).toBe(1);
    expect(products.decrementStock(3, 2, T0)).toBe(false);
    expect(products.findById(3)?.stock).toBe(1);
    expect(products.decrementStock(3, 1, T0)).toBe(true);
    expect(products.findById(3)?.stock).toBe(0);
  });

  it('never decrements stock of out-of-stock or inactive products', () => {
    expect(products.decrementStock(8, 1, T0)).toBe(false);
    expect(products.decrementStock(12, 1, T0)).toBe(false);
    expect(scalar(db, 'SELECT stock FROM products WHERE id = 12')).toBe(5);
  });
});

describe('CategoryRepository', () => {
  it('lists active categories with active products', () => {
    expect(categories.listActiveWithActiveProducts()).toEqual([
      { id: 1, name: 'Electronics' },
      { id: 2, name: 'Home & Kitchen' },
      { id: 3, name: 'Books' },
    ]);
  });

  it('omits inactive categories', () => {
    db.exec('UPDATE categories SET active = 0 WHERE id = 2');

    expect(names(categories.listActiveWithActiveProducts())).toEqual(['Electronics', 'Books']);
  });

  it('omits categories whose products are all inactive', () => {
    db.exec('UPDATE products SET active = 0 WHERE category_id = 1');

    expect(names(categories.listActiveWithActiveProducts())).toEqual(['Home & Kitchen', 'Books']);
  });
});
