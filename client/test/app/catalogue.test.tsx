import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR_MESSAGE } from '../../src/api/client.ts';
import type { Product } from '../../src/api/types.ts';
import { CATEGORIES, createFakeServer, errorBody, product, type FakeRequest, type FakeServer } from '../helpers/fake-server.ts';
import { renderApp, type RenderedApp } from '../helpers/render-app.tsx';

/** Product catalogue at "/" (Build Specification §3.2, §3.6.1, §3.6.4). */

const MOUSE = product(1, { name: 'Wireless Mouse', priceCents: 2499, categoryId: 1, categoryName: 'Electronics', stock: 50 });
const MUG = product(5, { name: 'Ceramic Coffee Mug', priceCents: 1250, categoryId: 2, categoryName: 'Home & Kitchen', stock: 100 });
const BOARD = product(8, { name: 'Bamboo Cutting Board', priceCents: 2275, categoryId: 2, categoryName: 'Home & Kitchen', stock: 0 });
const ALL = [MOUSE, MUG, BOARD];

/** A fake GET /products that filters like the API, so results follow the query. */
function catalogueServer(products: Product[] = ALL): FakeServer {
  const server = createFakeServer();
  server.on('GET', '/products', (req: FakeRequest) => {
    const search = (req.query.get('search') ?? '').trim().toLowerCase();
    const categoryId = req.query.get('categoryId');
    const matches = products.filter(
      (p) => p.name.toLowerCase().includes(search) && (categoryId === null || String(p.categoryId) === categoryId),
    );
    return { status: 200, body: { products: matches } };
  });
  return server;
}

const productList = () => screen.findByRole('list', { name: 'Products' });

async function shownNames(): Promise<string[]> {
  const list = await productList();
  return within(list)
    .getAllByRole('heading', { level: 2 })
    .map((h) => h.textContent);
}

function productRequests(app: RenderedApp): FakeRequest[] {
  return app.server.requests.filter((r) => r.method === 'GET' && r.path === '/api/v1/products');
}

describe('product list', () => {
  it('shows every product with a link, category, price and stock label', async () => {
    renderApp('/', { server: catalogueServer() });

    const list = await productList();
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(3);

    const mouse = items[0];
    if (mouse === undefined) {
      throw new Error('expected a first item');
    }
    expect(within(mouse).getByRole('link', { name: 'Wireless Mouse' })).toHaveAttribute('href', '/products/1');
    expect(mouse).toHaveTextContent('Electronics');
    expect(mouse).toHaveTextContent('$24.99');
    expect(mouse).not.toHaveTextContent('Out of stock');
    expect(items[2]).toHaveTextContent('Out of stock');
    expect(screen.getByRole('status')).toHaveTextContent('3 products');
  });

  it('shows a loading status first', async () => {
    const server = catalogueServer();
    const products = server.defer('GET', '/products');
    renderApp('/', { server });
    await products.received;

    expect(screen.getByRole('status')).toHaveTextContent('Loading products');
    products.respond({ status: 200, body: { products: [MOUSE] } });
    expect(await screen.findByRole('status')).toHaveTextContent('1 product');
  });

  it('says so when nothing matches', async () => {
    renderApp('/?search=zzz', { server: catalogueServer() });

    expect(await screen.findByText('No products match your search.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Products' })).not.toBeInTheDocument();
  });

  it('shows prices exactly as formatted from the API cents, without arithmetic', async () => {
    renderApp('/', { server: catalogueServer([product(1, { name: 'Odd', priceCents: 100001 })]) });

    expect(await productList()).toHaveTextContent('$1,000.01');
  });
});

describe('the URL is the source of the query', () => {
  it.each([
    ['/', null, null],
    ['/?search=mug', 'mug', null],
    ['/?categoryId=2', null, '2'],
    ['/?search=mug&categoryId=2', 'mug', '2'],
    ['/?search=coffee%20mug', 'coffee mug', null],
    ['/?search=&categoryId=', null, null],
  ])('%s requests search=%j categoryId=%j', async (url, search, categoryId) => {
    const app = renderApp(url, { server: catalogueServer() });
    await productList().catch(() => screen.findByText(/No products/));

    const [req] = productRequests(app);
    expect(req?.query.get('search')).toBe(search);
    expect(req?.query.get('categoryId')).toBe(categoryId);
  });

  it('fills the form from the URL', async () => {
    renderApp('/?search=mug&categoryId=2', { server: catalogueServer() });

    expect(await screen.findByRole('searchbox', { name: 'Search products' })).toHaveValue('mug');
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('2');
    });
    expect(await shownNames()).toEqual(['Ceramic Coffee Mug']);
  });
});

describe('searching and filtering', () => {
  it('submitting pushes the query to the URL and loads matching products', async () => {
    const app = renderApp('/', { server: catalogueServer() });
    await productList();

    await screen.findByRole('option', { name: 'Home & Kitchen' });
    await app.user.type(screen.getByRole('searchbox', { name: 'Search products' }), 'board');
    // user-event matches option text by innerHTML ("&amp;"), so pass the option element.
    await app.user.selectOptions(
      screen.getByRole('combobox', { name: 'Category' }),
      screen.getByRole('option', { name: 'Home & Kitchen' }),
    );
    await app.user.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(app.location()).toBe('/?search=board&categoryId=2');
    });
    expect(app.navigations).toEqual([{ action: 'PUSH', pathname: '/', search: '?search=board&categoryId=2' }]);
    await waitFor(async () => {
      expect(await shownNames()).toEqual(['Bamboo Cutting Board']);
    });
  });

  it('does not search while typing: one request per submit', async () => {
    const app = renderApp('/', { server: catalogueServer() });
    await productList();

    await screen.findByRole('option', { name: 'Electronics' });
    await app.user.type(screen.getByRole('searchbox', { name: 'Search products' }), 'mouse');
    await app.user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Electronics');
    expect(productRequests(app)).toHaveLength(1);

    await app.user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(productRequests(app)).toHaveLength(2);
    });
  });

  it('leaves empty values out of the URL', async () => {
    const app = renderApp('/?search=mug&categoryId=2', { server: catalogueServer() });
    await productList();

    await app.user.clear(screen.getByRole('searchbox', { name: 'Search products' }));
    await app.user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'All categories');
    await app.user.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    expect(app.navigations.at(-1)?.action).toBe('PUSH');
  });

  it('Back and Forward restore the URL, the fields and the results', async () => {
    const app = renderApp('/?search=mouse', { server: catalogueServer() });
    expect(await shownNames()).toEqual(['Wireless Mouse']);

    const box = screen.getByRole('searchbox', { name: 'Search products' });
    await app.user.clear(box);
    await app.user.type(box, 'mug');
    await app.user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(async () => {
      expect(await shownNames()).toEqual(['Ceramic Coffee Mug']);
    });

    await app.router.navigate(-1);
    await waitFor(async () => {
      expect(await shownNames()).toEqual(['Wireless Mouse']);
    });
    expect(app.location()).toBe('/?search=mouse');
    expect(screen.getByRole('searchbox', { name: 'Search products' })).toHaveValue('mouse');
    expect(app.navigations.at(-1)?.action).toBe('POP');

    await app.router.navigate(1);
    await waitFor(async () => {
      expect(await shownNames()).toEqual(['Ceramic Coffee Mug']);
    });
    expect(screen.getByRole('searchbox', { name: 'Search products' })).toHaveValue('mug');
  });

  it('Clear filters goes back to the full catalogue', async () => {
    const app = renderApp('/?search=mug&categoryId=2', { server: catalogueServer() });
    await productList();

    await app.user.click(screen.getByRole('link', { name: 'Clear filters' }));

    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    await waitFor(async () => {
      expect(await shownNames()).toHaveLength(3);
    });
    expect(screen.getByRole('searchbox', { name: 'Search products' })).toHaveValue('');
  });

  it('a slow earlier search never replaces a newer one', async () => {
    const server = catalogueServer();
    const app = renderApp('/?search=mouse', { server });
    await productList();

    const slow = server.defer('GET', '/products');
    await app.router.navigate('/?search=mug');
    await slow.received;
    await app.router.navigate('/?search=board');
    await waitFor(async () => {
      expect(await shownNames()).toEqual(['Bamboo Cutting Board']);
    });

    slow.respond({ status: 200, body: { products: [MUG] } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await shownNames()).toEqual(['Bamboo Cutting Board']);
  });

  it('a slow earlier failure never replaces newer results', async () => {
    const server = catalogueServer();
    const app = renderApp('/?search=mouse', { server });
    await productList();

    const slow = server.defer('GET', '/products');
    await app.router.navigate('/?search=mug');
    await slow.received;
    await app.router.navigate('/?search=board');
    await waitFor(async () => {
      expect(await shownNames()).toEqual(['Bamboo Cutting Board']);
    });

    slow.respond({ status: 500, body: errorBody('INTERNAL_ERROR', 'x') });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await shownNames()).toEqual(['Bamboo Cutting Board']);
  });
});

describe('categories', () => {
  it('lists All categories plus the API categories, in order', async () => {
    renderApp('/', { server: catalogueServer() });

    const select = await screen.findByRole('combobox', { name: 'Category' });
    await waitFor(() => {
      expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
        'All categories',
        ...CATEGORIES.map((c) => c.name),
      ]);
    });
  });

  it('a failure to load categories does not stop the catalogue', async () => {
    const server = catalogueServer();
    server.on('GET', '/categories', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') });
    const app = renderApp('/?search=mouse', { server });

    expect(await shownNames()).toEqual(['Wireless Mouse']);
    expect(await screen.findByText('Categories could not be loaded.')).toBeInTheDocument();
    const select = screen.getByRole('combobox', { name: 'Category' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['All categories']);

    const box = screen.getByRole('searchbox', { name: 'Search products' });
    await app.user.clear(box);
    await app.user.type(box, 'mug');
    await app.user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(async () => {
      expect(await shownNames()).toEqual(['Ceramic Coffee Mug']);
    });
  });

  it('an unknown or inactive categoryId gives the empty result, and the select says so', async () => {
    renderApp('/?categoryId=42', { server: catalogueServer() });

    expect(await screen.findByText('No products match your search.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveDisplayValue('Unavailable category');
    });
  });
});

describe('errors', () => {
  it.each([
    ['categoryId=abc', 'categoryId: Category must be a positive whole number.'],
    [`search=${'a'.repeat(101)}`, 'search: Search must be at most 100 characters.'],
  ])('a 400 for %s shows the server message', async (query, message) => {
    const server = createFakeServer();
    server.on('GET', '/products', { status: 400, body: errorBody('VALIDATION_ERROR', message) });
    renderApp(`/?${query}`, { server });

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('a 500 shows the generic message with a Retry that loads again', async () => {
    const server = createFakeServer();
    server.on('GET', '/products', { status: 500, body: errorBody('INTERNAL_ERROR', 'SQLITE_BUSY /srv') });
    const app = renderApp('/', { server });

    expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(document.body.textContent).not.toMatch(/SQLITE|srv/);

    server.on('GET', '/products', { status: 200, body: { products: [MOUSE] } });
    await app.user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await shownNames()).toEqual(['Wireless Mouse']);
  });
});

describe('accessibility', () => {
  it('has a search landmark, a labelled search box and category select', async () => {
    renderApp('/', { server: catalogueServer() });

    const search = await screen.findByRole('search', { name: 'Products' });
    expect(within(search).getByRole('searchbox', { name: 'Search products' })).toBeInTheDocument();
    expect(within(search).getByRole('combobox', { name: 'Category' })).toBeInTheDocument();
    expect(within(search).getByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Products' })).toBeInTheDocument();
  });

  it('the search box has no client-side length limit', async () => {
    renderApp('/', { server: catalogueServer() });

    expect(await screen.findByRole('searchbox', { name: 'Search products' })).not.toHaveAttribute('maxlength');
  });
});
