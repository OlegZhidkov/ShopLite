import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  ApiError,
  createApiClient,
  errorMessage,
  GENERIC_ERROR_MESSAGE,
  isAbortError,
  NETWORK_ERROR_MESSAGE,
  type ApiClient,
} from '../../src/api/client.ts';
import { ALICE, API, cartWith, createFakeServer, errorBody, order, UNAUTHENTICATED, type FakeServer } from '../helpers/fake-server.ts';

let server: FakeServer;
let api: ApiClient;
let unauthorized: Mock<() => void>;

beforeEach(() => {
  server = createFakeServer();
  api = createApiClient({ fetch: server.fetch });
  unauthorized = vi.fn<() => void>();
  api.onUnauthorized(unauthorized);
});

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error('expected the promise to reject');
}

async function apiError(promise: Promise<unknown>): Promise<ApiError> {
  const err = await rejection(promise);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

function headersOf(init: RequestInit): Headers {
  return new Headers(init.headers);
}

describe('requests', () => {
  it('GET /auth/me: relative URL, same-origin credentials, JSON Accept, no body', async () => {
    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });

    await expect(api.me()).resolves.toEqual(ALICE);

    const [req] = server.requests;
    expect(req?.path).toBe(`${API}/auth/me`);
    expect(req?.method).toBe('GET');
    expect(req?.init.credentials).toBe('same-origin');
    expect(headersOf(req?.init ?? {}).get('Accept')).toBe('application/json');
    expect(headersOf(req?.init ?? {}).has('Content-Type')).toBe(false);
    expect(req?.init.body).toBeUndefined();
  });

  it('POST /auth/login sends JSON and returns the customer', async () => {
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });

    await expect(api.login({ email: 'alice@shoplite.test', password: 'pw' })).resolves.toEqual(ALICE);

    const [req] = server.requests;
    expect(req?.method).toBe('POST');
    expect(headersOf(req?.init ?? {}).get('Content-Type')).toBe('application/json');
    expect(req?.body).toEqual({ email: 'alice@shoplite.test', password: 'pw' });
  });

  it('POST /auth/register sends JSON and returns the customer', async () => {
    server.on('POST', '/auth/register', { status: 201, body: { customer: ALICE } });
    const input = { firstName: 'Alice', lastName: 'Anders', email: 'alice@shoplite.test', password: 'pw' };

    await expect(api.register(input)).resolves.toEqual(ALICE);
    expect(server.requests[0]?.body).toEqual(input);
  });

  it('POST /auth/logout sends no body and resolves on 204', async () => {
    server.on('POST', '/auth/logout', { status: 204 });

    await expect(api.logout()).resolves.toBeUndefined();
    expect(server.requests[0]?.init.body).toBeUndefined();
  });

  it('GET /cart returns the cart', async () => {
    server.on('GET', '/cart', { status: 200, body: cartWith(5) });

    await expect(api.getCart()).resolves.toMatchObject({ itemCount: 5 });
  });

  it('never retries a failed request', async () => {
    server.on('POST', '/auth/login', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') });

    await apiError(api.login({ email: 'a@b.c', password: 'pw' }));
    expect(server.count('POST', '/auth/login')).toBe(1);
  });
});

describe('error mapping', () => {
  it.each([
    [400, 'VALIDATION_ERROR', 'email: Invalid email address'],
    [404, 'NOT_FOUND', 'Resource not found.'],
    [409, 'EMAIL_ALREADY_REGISTERED', 'Email is already registered.'],
    [402, 'PAYMENT_DECLINED', 'Payment was declined.'],
  ])('%i keeps the API code and message', async (status, code, message) => {
    server.on('POST', '/auth/register', { status, body: errorBody(code, message) });

    const err = await apiError(api.register({ firstName: 'A', lastName: 'B', email: 'a@b.c', password: 'pw' }));
    expect(err).toMatchObject({ status, code, message });
  });

  it('5xx never shows the server message', async () => {
    server.on('GET', '/cart', { status: 500, body: errorBody('INTERNAL_ERROR', 'SQLITE_BUSY at /srv/shoplite/db.ts:12') });

    const err = await apiError(api.getCart());
    expect(err).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', message: GENERIC_ERROR_MESSAGE });
    expect(err.message).not.toContain('SQLITE');
  });

  it('a non-JSON error body gets the generic message', async () => {
    server.on('GET', '/cart', { status: 502, raw: '<html>Bad gateway</html>', contentType: 'text/html' });

    expect(await apiError(api.getCart())).toMatchObject({ status: 502, code: 'INTERNAL_ERROR', message: GENERIC_ERROR_MESSAGE });
  });

  it('a 4xx without the standard error structure gets the generic message', async () => {
    server.on('GET', '/cart', { status: 409, body: { unexpected: true } });

    expect(await apiError(api.getCart())).toMatchObject({ status: 409, code: 'INTERNAL_ERROR', message: GENERIC_ERROR_MESSAGE });
  });

  it('a malformed success body is an error, not data', async () => {
    server.on('GET', '/auth/me', { status: 200, raw: '{"customer":' });

    expect(await apiError(api.me())).toMatchObject({ status: 200, message: GENERIC_ERROR_MESSAGE });
  });

  it('a network failure becomes NETWORK_ERROR with status 0', async () => {
    const failing = createApiClient({
      fetch: () => Promise.reject(new TypeError('Failed to fetch http://internal:3001')),
    });

    const err = await apiError(failing.getCart());
    expect(err).toMatchObject({ status: 0, code: 'NETWORK_ERROR', message: NETWORK_ERROR_MESSAGE });
    expect(err.message).not.toContain('internal');
  });

  it('an aborted request rejects with an AbortError, not an ApiError', async () => {
    const controller = new AbortController();
    const deferred = server.defer('GET', '/cart');
    const pending = api.getCart(controller.signal);
    await deferred.received;
    controller.abort();

    const err = await rejection(pending);
    expect(isAbortError(err)).toBe(true);
    expect(err).not.toBeInstanceOf(ApiError);
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('errorMessage gives the API message, or the generic one for anything else', () => {
    expect(errorMessage(new ApiError(409, 'CART_EMPTY', 'Cart is empty.'))).toBe('Cart is empty.');
    expect(errorMessage(new Error('internal detail'))).toBe(GENERIC_ERROR_MESSAGE);
    expect(errorMessage('weird')).toBe(GENERIC_ERROR_MESSAGE);
  });
});

describe('401 handling (§3.6.2)', () => {
  it('a protected request notifies the unauthorized listeners and still rejects', async () => {
    server.on('GET', '/cart', UNAUTHENTICATED);

    expect(await apiError(api.getCart())).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('GET /auth/me 401 rejects without notifying', async () => {
    expect(await apiError(api.me())).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('login 401 rejects with the API message without notifying', async () => {
    server.on('POST', '/auth/login', { status: 401, body: errorBody('UNAUTHENTICATED', 'Invalid email or password.') });

    expect(await apiError(api.login({ email: 'a@b.c', password: 'x' }))).toMatchObject({
      status: 401,
      message: 'Invalid email or password.',
    });
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('register 401 rejects without notifying', async () => {
    server.on('POST', '/auth/register', UNAUTHENTICATED);

    await apiError(api.register({ firstName: 'A', lastName: 'B', email: 'a@b.c', password: 'pw' }));
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('logout 401 counts as success without notifying', async () => {
    server.on('POST', '/auth/logout', UNAUTHENTICATED);

    await expect(api.logout()).resolves.toBeUndefined();
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('logout 5xx still rejects', async () => {
    server.on('POST', '/auth/logout', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') });

    expect(await apiError(api.logout())).toMatchObject({ status: 500, message: GENERIC_ERROR_MESSAGE });
  });

  it('a 401 without the standard body is still UNAUTHENTICATED', async () => {
    server.on('GET', '/cart', { status: 401, raw: 'nope', contentType: 'text/plain' });

    expect(await apiError(api.getCart())).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('listeners can unsubscribe', async () => {
    const other = vi.fn<() => void>();
    const unsubscribe = api.onUnauthorized(other);
    unsubscribe();
    server.on('GET', '/cart', UNAUTHENTICATED);

    await apiError(api.getCart());
    expect(other).not.toHaveBeenCalled();
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});

describe('catalogue and cart requests', () => {
  it('listProducts sends search and categoryId as given, leaving out empty values', async () => {
    server.on('GET', '/products', { status: 200, body: { products: [] } });

    await api.listProducts({ search: 'coffee mug', categoryId: '2' });
    await api.listProducts({ search: '', categoryId: '' });
    await api.listProducts({ search: '  ', categoryId: 'abc' });

    const [both, none, raw] = server.requests;
    expect(both?.rawUrl).toBe(`${API}/products?search=coffee+mug&categoryId=2`);
    expect(none?.rawUrl).toBe(`${API}/products`);
    expect(raw?.query.get('search')).toBe('  ');
    expect(raw?.query.get('categoryId')).toBe('abc');
  });

  it('listProducts returns the products array', async () => {
    server.on('GET', '/products', { status: 200, body: { products: [{ id: 1 }] } });

    await expect(api.listProducts({})).resolves.toEqual([{ id: 1 }]);
  });

  it('listCategories returns the categories array', async () => {
    await expect(api.listCategories()).resolves.toHaveLength(3);
  });

  it.each([
    ['3', `${API}/products/3`, `${API}/products/3`],
    ['../cart', `${API}/products/%2E%2E%2Fcart`, `${API}/products/%2E%2E%2Fcart`],
    ['a/b', `${API}/products/a%2Fb`, `${API}/products/a%2Fb`],
    ['a%20b', `${API}/products/a%2520b`, `${API}/products/a%2520b`],
    ['%E0%A4%A', `${API}/products/%25E0%25A4%25A`, `${API}/products/%25E0%25A4%25A`],
    ['1?x=1#y', `${API}/products/1%3Fx%3D1%23y`, `${API}/products/1%3Fx%3D1%23y`],
    ['\\..\\cart', `${API}/products/%5C%2E%2E%5Ccart`, `${API}/products/%5C%2E%2E%5Ccart`],
  ])('getProduct(%j) encodes the value exactly once and stays under /products/', async (id, rawUrl, resolvedPath) => {
    await rejection(api.getProduct(id));

    const [req] = server.requests;
    expect(req?.rawUrl).toBe(rawUrl);
    expect(req?.path).toBe(resolvedPath);
    expect(decodeURIComponent(req?.path.slice(`${API}/products/`.length) ?? '')).toBe(id);
  });

  it.each(['.', '..', '%2e', '%2E%2e', '.%2E'])('getProduct(%j) answers 404 without sending a dot-segment request', async (id) => {
    expect(await apiError(api.getProduct(id))).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(server.requests).toHaveLength(0);
  });

  it('getProduct 404 is an ApiError and does not notify', async () => {
    expect(await apiError(api.getProduct('999'))).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('addCartItem posts productId and quantity and returns the cart', async () => {
    server.on('POST', '/cart/items', { status: 200, body: cartWith(4) });

    await expect(api.addCartItem({ productId: 3, quantity: 2 })).resolves.toMatchObject({ itemCount: 4 });
    expect(server.requests[0]?.body).toEqual({ productId: 3, quantity: 2 });
  });

  it('addCartItem 401 notifies the unauthorized listeners', async () => {
    server.on('POST', '/cart/items', UNAUTHENTICATED);

    await apiError(api.addCartItem({ productId: 3, quantity: 1 }));
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});

describe('cart item changes', () => {
  it('updateCartItem PATCHes the encoded item path with the quantity and returns the cart', async () => {
    server.on('PATCH', '/cart/items/7', { status: 200, body: cartWith(3) });

    await expect(api.updateCartItem(7, 3)).resolves.toMatchObject({ itemCount: 3 });
    expect(server.requests[0]).toMatchObject({ method: 'PATCH', rawUrl: `${API}/cart/items/7`, body: { quantity: 3 } });
  });

  it('updateCartItem sends an empty quantity as null', async () => {
    server.on('PATCH', '/cart/items/7', { status: 400, body: errorBody('VALIDATION_ERROR', 'quantity: x') });

    await apiError(api.updateCartItem(7, null));
    expect(server.requests[0]?.body).toEqual({ quantity: null });
  });

  it('removeCartItem DELETEs the item path without a body and returns the cart', async () => {
    server.on('DELETE', '/cart/items/7', { status: 200, body: cartWith(0) });

    await expect(api.removeCartItem(7)).resolves.toMatchObject({ itemCount: 0 });
    expect(server.requests[0]).toMatchObject({ method: 'DELETE', rawUrl: `${API}/cart/items/7` });
    expect(server.requests[0]?.init.body).toBeUndefined();
  });

  it.each([
    ['PATCH', () => api.updateCartItem(7, 1)],
    ['DELETE', () => api.removeCartItem(7)],
  ] as const)('%s 401 notifies the unauthorized listeners', async (method, call) => {
    server.on(method, '/cart/items/7', UNAUTHENTICATED);

    await apiError(call());
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});

describe('checkout and orders', () => {
  const INPUT = {
    fullName: ' Robin ',
    address: '9 Lantern Lane',
    city: 'Bramble',
    postalCode: 'br4 2qq',
    country: 'IE',
    cardNumber: '4111 1111 1111 1111',
  };

  it('checkout POSTs the input exactly as given and returns the order', async () => {
    server.on('POST', '/checkout', { status: 201, body: { order: order(7) } });

    await expect(api.checkout(INPUT)).resolves.toEqual(order(7));
    expect(server.requests[0]).toMatchObject({ method: 'POST', rawUrl: `${API}/checkout`, body: INPUT });
    expect(headersOf(server.requests[0]?.init ?? {}).get('Content-Type')).toBe('application/json');
  });

  it('checkout is sent once, even when it fails', async () => {
    server.on('POST', '/checkout', () => Promise.reject(new TypeError('Failed to fetch')));

    expect((await apiError(api.checkout(INPUT))).code).toBe('NETWORK_ERROR');
    expect(server.count('POST', '/checkout')).toBe(1);
  });

  it('checkout 401 notifies the unauthorized listeners', async () => {
    server.on('POST', '/checkout', UNAUTHENTICATED);

    await apiError(api.checkout(INPUT));
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('listOrders GETs /orders and returns the list as received', async () => {
    const orders = [
      { id: 2, orderNumber: 'SL-000002', status: 'CONFIRMED', totalCents: 10, itemCount: 1, createdAt: '2026-01-02T10:00:00.000Z' },
      { id: 9, orderNumber: 'SL-000009', status: 'CONFIRMED', totalCents: 20, itemCount: 2, createdAt: '2026-01-03T10:00:00.000Z' },
    ];
    server.on('GET', '/orders', { status: 200, body: { orders } });

    await expect(api.listOrders()).resolves.toEqual(orders);
    expect(server.requests[0]).toMatchObject({ method: 'GET', rawUrl: `${API}/orders` });
  });

  it('listOrders 401 notifies the unauthorized listeners', async () => {
    server.on('GET', '/orders', UNAUTHENTICATED);

    await apiError(api.listOrders());
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('getOrder GETs the order by id and returns it', async () => {
    server.on('GET', '/orders/7', { status: 200, body: { order: order(7) } });

    await expect(api.getOrder('7')).resolves.toEqual(order(7));
    expect(server.requests[0]).toMatchObject({ method: 'GET', rawUrl: `${API}/orders/7` });
  });

  it.each([
    ['a/b', `${API}/orders/a%2Fb`],
    ['7?x=1', `${API}/orders/7%3Fx%3D1`],
    ['%2F', `${API}/orders/%252F`],
    ['1.5', `${API}/orders/1%2E5`],
  ])('getOrder encodes %j exactly once', async (id, url) => {
    await apiError(api.getOrder(id));
    expect(server.requests[0]?.rawUrl).toBe(url);
  });

  it.each(['.', '..', '%2e', '%2E%2e'])('getOrder answers %j with 404 without a request', async (id) => {
    const err = await apiError(api.getOrder(id));
    expect(err.status).toBe(404);
    expect(server.requests).toHaveLength(0);
  });

  it('getOrder 401 notifies the unauthorized listeners', async () => {
    server.on('GET', '/orders/7', UNAUTHENTICATED);

    await apiError(api.getOrder('7'));
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });
});
