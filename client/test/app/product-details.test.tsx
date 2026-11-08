import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR_MESSAGE, NETWORK_ERROR_MESSAGE } from '../../src/api/client.ts';
import {
  ALICE,
  cartItem,
  cartWith,
  createFakeServer,
  errorBody,
  product,
  UNAUTHENTICATED,
  type FakeResponse,
  type FakeServer,
} from '../helpers/fake-server.ts';
import { renderApp, type RenderedApp } from '../helpers/render-app.tsx';

/** Product details and Add to cart (Build Specification §3.3, §3.6.1, §3.6.4). */

const CHARGER = product(3, {
  name: 'USB-C Charger 65W',
  description: 'Compact fast charger.',
  priceCents: 3450,
  categoryName: 'Electronics',
  stock: 3,
});

const banner = () => screen.getByRole('banner');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function productServer(options: { signedIn?: boolean; productResponse?: FakeResponse } = {}): FakeServer {
  const server = createFakeServer();
  if (options.signedIn === true) {
    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  }
  server.on('GET', '/products/3', options.productResponse ?? { status: 200, body: { product: CHARGER } });
  server.on('GET', '/cart', { status: 200, body: cartWith(2) });
  return server;
}

async function addToCart(app: RenderedApp, quantity?: string): Promise<void> {
  const input = await screen.findByLabelText('Quantity');
  if (quantity !== undefined) {
    await app.user.clear(input);
    if (quantity !== '') {
      await app.user.type(input, quantity);
    }
  }
  await app.user.click(screen.getByRole('button', { name: 'Add to cart' }));
}

function cartPosts(server: FakeServer) {
  return server.requests.filter((r) => r.method === 'POST' && r.path === '/api/v1/cart/items');
}

describe('details', () => {
  it('shows the product from the API with its stock', async () => {
    renderApp('/products/3', { server: productServer() });

    expect(await screen.findByRole('heading', { level: 1, name: 'USB-C Charger 65W' })).toBeInTheDocument();
    expect(screen.getByText('Compact fast charger.')).toBeInTheDocument();
    expect(screen.getByText('$34.50')).toBeInTheDocument();
    expect(screen.getByText('Electronics')).toBeInTheDocument();
    expect(screen.getByText('In stock: 3')).toBeInTheDocument();
    expect(document.title).toBe('USB-C Charger 65W – ShopLite');
  });

  it('shows Out of stock and still allows adding (stock is checked at checkout)', async () => {
    renderApp('/products/3', {
      server: productServer({ productResponse: { status: 200, body: { product: { ...CHARGER, stock: 0 } } } }),
    });

    expect(await screen.findByText('Out of stock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeEnabled();
  });

  it('shows a loading status first', async () => {
    const server = productServer();
    const pending = server.defer('GET', '/products/3');
    renderApp('/products/3', { server });
    await pending.received;

    expect(screen.getByRole('status')).toHaveTextContent('Loading product');
    pending.respond({ status: 200, body: { product: CHARGER } });
    expect(await screen.findByRole('heading', { level: 1, name: 'USB-C Charger 65W' })).toBeInTheDocument();
  });

  it('has a labelled quantity field defaulting to 1, without client-side limits', async () => {
    renderApp('/products/3', { server: productServer() });

    const input = await screen.findByLabelText('Quantity');
    expect(input).toHaveValue(1);
    expect(input).not.toHaveAttribute('min');
    expect(input).not.toHaveAttribute('max');
  });
});

describe('not found', () => {
  it.each([
    ['/products/999', '/api/v1/products/999'],
    ['/products/abc', '/api/v1/products/abc'],
    ['/products/..%2Fcart', '/api/v1/products/%2E%2E%2Fcart'],
    // React Router decodes %25 sequences in params twice, so the param here is "a/b";
    // the client encodes that value exactly once.
    ['/products/a%252Fb', '/api/v1/products/a%2Fb'],
    ['/products/%E0%A4%A', '/api/v1/products/%25E0%25A4%25A'],
    ['/products/1%3Fx%3D1', '/api/v1/products/1%3Fx%3D1'],
  ])('%s requests %s and shows Product not found', async (url, apiPath) => {
    const app = renderApp(url);

    expect(await screen.findByRole('heading', { level: 1, name: 'Product not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the catalogue' })).toHaveAttribute('href', '/');
    const productRequests = app.server.requests.filter((r) => r.path.startsWith('/api/v1/products'));
    expect(productRequests.map((r) => r.path)).toEqual([apiPath]);
    expect(document.title).toBe('Product not found – ShopLite');
  });

  it.each(['/products/..', '/products/%2E%2E', '/products/.'])('%s shows Product not found', async (url) => {
    const app = renderApp(url);

    expect(await screen.findByRole('heading', { level: 1, name: /Product not found|Page not found|Products/ })).toBeInTheDocument();
    expect(app.server.requests.filter((r) => r.path.startsWith('/api/v1/products/'))).toEqual([]);
    expect(app.server.requests.every((r) => !r.path.endsWith('/api/v1/'))).toBe(true);
  });

  it('a 500 shows the generic message with Retry', async () => {
    const server = productServer({ productResponse: { status: 500, body: errorBody('INTERNAL_ERROR', 'x /srv') } });
    const app = renderApp('/products/3', { server });

    expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    server.on('GET', '/products/3', { status: 200, body: { product: CHARGER } });
    await app.user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'USB-C Charger 65W' })).toBeInTheDocument();
  });

  it('navigating to another product never shows the previous one', async () => {
    const server = productServer();
    server.on('GET', '/products/5', { status: 200, body: { product: product(5, { name: 'Ceramic Coffee Mug' }) } });
    const app = renderApp('/products/3', { server });
    await screen.findByRole('heading', { level: 1, name: 'USB-C Charger 65W' });

    const slow = server.defer('GET', '/products/5');
    await app.router.navigate('/products/5');
    await slow.received;
    expect(screen.queryByRole('heading', { level: 1, name: 'USB-C Charger 65W' })).not.toBeInTheDocument();

    slow.respond({ status: 200, body: { product: product(5, { name: 'Ceramic Coffee Mug' }) } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Ceramic Coffee Mug' })).toBeInTheDocument();
  });
});

describe('add to cart while anonymous', () => {
  it('goes to login with the product URL as next (push), adds nothing, and returns after login', async () => {
    const server = productServer();
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    const app = renderApp('/products/3', { server });
    await within(banner()).findByRole('link', { name: 'Log in' });

    await addToCart(app, '2');

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Fproducts%2F3');
    });
    expect(app.navigations).toEqual([{ action: 'PUSH', pathname: '/login', search: '?next=%2Fproducts%2F3' }]);
    expect(cartPosts(server)).toHaveLength(0);

    await app.user.type(await screen.findByLabelText('Email'), ALICE.email);
    await app.user.type(screen.getByLabelText('Password'), 'pw-for-tests');
    await app.user.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => {
      expect(app.location()).toBe('/products/3');
    });
    expect(await screen.findByLabelText('Quantity')).toHaveValue(1);
    await settle();
    expect(cartPosts(server)).toHaveLength(0);

    await app.router.navigate(-1);
    await waitFor(() => {
      expect(app.location()).toBe('/products/3');
    });
  });
});

describe('add to cart while signed in', () => {
  it('posts productId from the API and the quantity, then sets the count from the returned cart', async () => {
    const server = productServer({ signedIn: true });
    server.on('POST', '/cart/items', { status: 200, body: cartWith(7, [cartItem(1, 4), cartItem(3, 3)]) });
    const app = renderApp('/products/3', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 2 items' });

    await addToCart(app, '3');

    expect(await screen.findByRole('status')).toHaveTextContent('Added to your cart.');
    expect(screen.getByRole('link', { name: 'View cart' })).toHaveAttribute('href', '/cart');
    // 7 from the response, not 2 + 3.
    expect(within(banner()).getByRole('link', { name: 'Cart, 7 items' })).toBeInTheDocument();
    expect(cartPosts(server).map((r) => r.body)).toEqual([{ productId: 3, quantity: 3 }]);
    expect(screen.getByLabelText('Quantity')).toHaveValue(1);
    expect(app.navigations).toEqual([]);
  });

  it('uses the count from the returned cart even when it is lower than before', async () => {
    const server = productServer({ signedIn: true });
    server.on('POST', '/cart/items', { status: 200, body: cartWith(1) });
    const app = renderApp('/products/3', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 2 items' });

    await addToCart(app);

    expect(await within(banner()).findByRole('link', { name: 'Cart, 1 item' })).toBeInTheDocument();
  });

  it.each([
    ['empty', '', null],
    ['zero', '0', 0],
    ['large', '100', 100],
    ['a fraction', '1.5', 1.5],
  ])('sends %s quantities to the server unchanged for it to judge', async (_label, typed, sent) => {
    const server = productServer({ signedIn: true });
    server.on('POST', '/cart/items', {
      status: 400,
      body: errorBody('VALIDATION_ERROR', 'quantity: Quantity must be a whole number from 1 to 99.'),
    });
    const app = renderApp('/products/3', { server });
    await screen.findByText('Signed in as Alice');

    await addToCart(app, typed);

    await waitFor(() => {
      expect(cartPosts(server)).toHaveLength(1);
    });
    expect(cartPosts(server)[0]?.body).toEqual({ productId: 3, quantity: sent });
  });

  it.each([
    'quantity: Quantity must be a whole number from 1 to 99.',
    'quantity: The resulting quantity would exceed 99.',
  ])('a 400 "%s" is attached to the Quantity field and announced', async (message) => {
    const server = productServer({ signedIn: true });
    server.on('POST', '/cart/items', { status: 400, body: errorBody('VALIDATION_ERROR', message) });
    const app = renderApp('/products/3', { server });
    await screen.findByText('Signed in as Alice');

    await addToCart(app, '50');

    const text = message.slice('quantity: '.length);
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    const input = screen.getByLabelText('Quantity');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(text);
    expect(input).toHaveValue(50);
    expect(within(banner()).getByRole('link', { name: 'Cart, 2 items' })).toBeInTheDocument();
  });

  it.each([
    ['404', { status: 404, body: errorBody('NOT_FOUND', 'Resource not found.') }, 'This product is no longer available.'],
    [
      '409 CHECKOUT_IN_PROGRESS',
      { status: 409, body: errorBody('CHECKOUT_IN_PROGRESS', 'A checkout is already in progress for this cart.') },
      'A checkout is already in progress for this cart.',
    ],
    ['500', { status: 500, body: errorBody('INTERNAL_ERROR', 'x /srv') }, GENERIC_ERROR_MESSAGE],
    ['a network failure', (() => Promise.reject(new TypeError('Failed to fetch'))), NETWORK_ERROR_MESSAGE],
  ])('%s shows a form-level message and keeps the count', async (_label, response, message) => {
    const server = productServer({ signedIn: true });
    server.on('POST', '/cart/items', response);
    const app = renderApp('/products/3', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 2 items' });

    await addToCart(app);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('Quantity')).not.toHaveAttribute('aria-invalid', 'true');
    expect(within(banner()).getByRole('link', { name: 'Cart, 2 items' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('/srv');
  });

  it('the button is disabled while adding: one request only', async () => {
    const server = productServer({ signedIn: true });
    const post = server.defer('POST', '/cart/items');
    const app = renderApp('/products/3', { server });
    await screen.findByText('Signed in as Alice');

    await addToCart(app);
    await post.received;
    const button = screen.getByRole('button', { name: 'Add to cart' });
    expect(button).toBeDisabled();
    await app.user.click(button);

    post.respond({ status: 200, body: cartWith(3) });
    expect(await within(banner()).findByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
    expect(cartPosts(server)).toHaveLength(1);
  });

  it('an expired session redirects to login with the product as next, without an error message', async () => {
    const server = productServer({ signedIn: true });
    server.on('POST', '/cart/items', UNAUTHENTICATED);
    const app = renderApp('/products/3', { server });
    await screen.findByText('Signed in as Alice');

    await addToCart(app);

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Fproducts%2F3');
    });
    expect(app.navigations).toEqual([{ action: 'REPLACE', pathname: '/login', search: '?next=%2Fproducts%2F3' }]);
    expect(await within(banner()).findByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });

  it('a response that arrives after logout does not set the count', async () => {
    const server = productServer({ signedIn: true });
    server.on('POST', '/auth/logout', { status: 204 });
    const post = server.defer('POST', '/cart/items');
    const app = renderApp('/products/3', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 2 items' });

    await addToCart(app);
    await post.received;
    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await within(banner()).findByRole('link', { name: 'Log in' });

    post.respond({ status: 200, body: cartWith(9) });
    await settle();
    expect(within(banner()).getByRole('link', { name: 'Cart' })).toHaveTextContent(/^Cart$/);
  });
});
