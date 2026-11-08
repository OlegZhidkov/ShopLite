import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bodyOf, createTestApp, errorCode, type TestApp } from '../helpers/test-app.ts';

interface ProductBody {
  id: number;
  categoryId: number;
  name: string;
}

let t: TestApp;

beforeEach(() => {
  t = createTestApp();
});

afterEach(() => {
  t.close();
});

const get = (path: string) => request(t.app).get(`/api/v1${path}`);
const productNames = (res: request.Response): string[] => bodyOf<{ products: ProductBody[] }>(res).products.map((p) => p.name);
const productIds = (res: request.Response): number[] => bodyOf<{ products: ProductBody[] }>(res).products.map((p) => p.id);

const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Resource not found.' } };

describe('GET /api/v1/products', () => {
  it('returns the available products ordered by ID, with only public fields', async () => {
    const res = await get('/products');

    expect(res.status).toBe(200);
    expect(productIds(res)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(bodyOf<{ products: unknown[] }>(res).products[0]).toEqual({
      id: 1,
      categoryId: 1,
      categoryName: 'Electronics',
      name: 'Wireless Mouse',
      description: 'Compact wireless mouse with a USB receiver and silent buttons.',
      priceCents: 2499,
      stock: 50,
    });
  });

  it('requires no authentication and ignores an invalid session cookie', async () => {
    const res = await get('/products').set('Cookie', 'shoplite_session=bogus');

    expect(res.status).toBe(200);
  });

  it('searches case-insensitively and trims the search text', async () => {
    expect(productNames(await get('/products?search=MUG'))).toEqual(['Ceramic Coffee Mug']);
    expect(productNames(await get('/products?search=%20%20mug%20'))).toEqual(['Ceramic Coffee Mug']);
  });

  it.each(['', '%20%20%20'])('treats an empty search (%j) as no search', async (search) => {
    expect(productIds(await get(`/products?search=${search}`))).toHaveLength(11);
  });

  it('accepts a 100-character search and rejects 101 characters', async () => {
    expect((await get(`/products?search=${'x'.repeat(100)}`)).status).toBe(200);

    const tooLong = await get(`/products?search=${'x'.repeat(101)}`);
    expect(tooLong.status).toBe(400);
    expect(errorCode(tooLong)).toBe('VALIDATION_ERROR');
  });

  it('treats LIKE wildcards literally', async () => {
    expect(productIds(await get('/products?search=%25'))).toEqual([]);
    expect(productIds(await get('/products?search=_'))).toEqual([]);
  });

  it('filters by category, alone and combined with search', async () => {
    expect(productIds(await get('/products?categoryId=3'))).toEqual([9, 10, 11]);
    expect(productNames(await get('/products?categoryId=3&search=testing'))).toEqual([
      'Testing in Practice',
      'Exploratory Testing Field Guide',
    ]);
    expect(productIds(await get('/products?categoryId=1&search=mug'))).toEqual([]);
  });

  it('returns an empty list for an unknown or inactive category', async () => {
    expect(productIds(await get('/products?categoryId=99'))).toEqual([]);

    t.db.exec('UPDATE categories SET active = 0 WHERE id = 2');
    expect(productIds(await get('/products?categoryId=2'))).toEqual([]);
  });

  it('hides every product of an inactive category from the list and search', async () => {
    t.db.exec('UPDATE categories SET active = 0 WHERE id = 2');

    expect(productIds(await get('/products'))).toEqual([1, 2, 3, 4, 9, 10, 11]);
    expect(productIds(await get('/products?search=mug'))).toEqual([]);
  });

  it.each(['abc', '0', '-1', '1.5', '1e2', '01', '99999999999999999'])(
    'rejects categoryId=%s with 400',
    async (categoryId) => {
      const res = await get(`/products?categoryId=${categoryId}`);

      expect(res.status).toBe(400);
      expect(errorCode(res)).toBe('VALIDATION_ERROR');
    },
  );

  it.each(['search=a&search=b', 'categoryId=1&categoryId=2'])('rejects a repeated parameter (%s) with 400', async (query) => {
    const res = await get(`/products?${query}`);

    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
  });

  it('ignores other query parameters', async () => {
    expect(productIds(await get('/products?sort=price&page=2'))).toHaveLength(11);
  });
});

describe('GET /api/v1/products/:id', () => {
  it('returns an available product', async () => {
    const res = await get('/products/9');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      product: {
        id: 9,
        categoryId: 3,
        categoryName: 'Books',
        name: 'Testing in Practice',
        description: 'A practical guide to everyday software testing.',
        priceCents: 3999,
        stock: 25,
      },
    });
  });

  it('returns an out-of-stock but available product', async () => {
    expect((await get('/products/8')).status).toBe(200);
  });

  it('returns the same 404 for missing, inactive and inactive-category products', async () => {
    t.db.exec('UPDATE categories SET active = 0 WHERE id = 2');

    for (const id of ['999', '12', '5']) {
      const res = await get(`/products/${id}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
  });

  it.each(['abc', '0', '-1', '1.5', '01', '%20'])('returns 404 for the malformed ID %j', async (id) => {
    const res = await get(`/products/${id}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });
});

describe('GET /api/v1/categories', () => {
  it('returns active categories with active products, ordered by ID', async () => {
    const res = await get('/categories');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      categories: [
        { id: 1, name: 'Electronics' },
        { id: 2, name: 'Home & Kitchen' },
        { id: 3, name: 'Books' },
      ],
    });
  });

  it('omits inactive categories and categories without active products', async () => {
    t.db.exec('UPDATE categories SET active = 0 WHERE id = 1');
    t.db.exec('UPDATE products SET active = 0 WHERE category_id = 3');

    expect(bodyOf<{ categories: unknown[] }>(await get('/categories')).categories).toEqual([{ id: 2, name: 'Home & Kitchen' }]);
  });
});

describe('catalogue validation messages (§4.4)', () => {
  const SEARCH = 'search: Search must be at most 100 characters.';
  const CATEGORY = 'categoryId: Category must be a positive whole number.';

  it.each([
    [`search=${'a'.repeat(101)}`, SEARCH],
    [`search=${encodeURIComponent(` ${'a'.repeat(101)} `)}`, SEARCH],
    ['search=a&search=b', 'search: Search must be given only once.'],
    ['categoryId=abc', CATEGORY],
    ['categoryId=0', CATEGORY],
    ['categoryId=-1', CATEGORY],
    ['categoryId=1.5', CATEGORY],
    ['categoryId=', CATEGORY],
    ['categoryId=99999999999999999', CATEGORY],
    ['categoryId=1&categoryId=2', 'categoryId: Category must be given only once.'],
  ])('GET /products?%s -> %j', async (query, message) => {
    const res = await get(`/products?${query}`);

    expect(res.status).toBe(400);
    expect(bodyOf(res)).toEqual({ error: { code: 'VALIDATION_ERROR', message } });
  });

  it('accepts a search of exactly 100 characters after trimming', async () => {
    const res = await get(`/products?search=${encodeURIComponent(` ${'a'.repeat(100)} `)}`);

    expect(res.status).toBe(200);
  });

  it('reports search before categoryId', async () => {
    const res = await get(`/products?search=${'a'.repeat(101)}&categoryId=abc`);

    expect(bodyOf(res)).toEqual({ error: { code: 'VALIDATION_ERROR', message: SEARCH } });
  });
});
