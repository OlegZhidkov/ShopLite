import type { Cart, CartItem, Category, Customer, Order, OrderSummary, Product } from '../../src/api/types.ts';

/**
 * An in-memory stand-in for the ShopLite API at the fetch level. The real API
 * client runs on top of it, so its error and 401 handling are exercised
 * end-to-end without any network access.
 */

export interface FakeRequest {
  readonly method: string;
  /** The URL exactly as passed to fetch. */
  readonly rawUrl: string;
  /** The path after URL resolution, as a browser's fetch would request it (dot segments resolved). */
  readonly path: string;
  readonly query: URLSearchParams;
  readonly body: unknown;
  readonly init: RequestInit;
}

export interface FakeResponse {
  readonly status: number;
  readonly body?: unknown;
  /** Sent verbatim instead of JSON (for malformed or non-JSON bodies). */
  readonly raw?: string;
  readonly contentType?: string;
}

export type FakeHandler = (req: FakeRequest) => FakeResponse | Promise<FakeResponse>;

export interface Deferred {
  /** Resolves once the request has been received. */
  readonly received: Promise<FakeRequest>;
  respond(response: FakeResponse): void;
  fail(err: unknown): void;
}

export interface FakeServerOptions {
  /**
   * When true, aborting a request does not cancel it: the response still
   * arrives, as it can for a request already in flight. Used to test that
   * stale responses are ignored even when cancellation does not happen.
   */
  readonly ignoreAbort?: boolean;
}

export interface FakeServer {
  readonly fetch: typeof fetch;
  readonly requests: FakeRequest[];
  on(method: string, path: string, handler: FakeHandler | FakeResponse): void;
  /** The next request to this route waits until the test responds. */
  defer(method: string, path: string): Deferred;
  count(method: string, path: string): number;
}

export const API = '/api/v1';

export const CATEGORIES: Category[] = [
  { id: 1, name: 'Electronics' },
  { id: 2, name: 'Home & Kitchen' },
  { id: 3, name: 'Books' },
];

export function product(id: number, overrides: Partial<Product> = {}): Product {
  return {
    id,
    categoryId: 1,
    categoryName: 'Electronics',
    name: `Product ${String(id)}`,
    description: `Description of product ${String(id)}.`,
    priceCents: 1000 + id,
    stock: 10,
    ...overrides,
  };
}

export function errorBody(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

export const UNAUTHENTICATED: FakeResponse = {
  status: 401,
  body: errorBody('UNAUTHENTICATED', 'Authentication required.'),
};

export const ALICE: Customer = { id: 2, email: 'alice@shoplite.test', firstName: 'Alice', lastName: 'Anders' };

export function cartItem(id: number, quantity: number, overrides: Partial<CartItem> = {}): CartItem {
  return {
    id,
    productId: id,
    productName: `Product ${String(id)}`,
    unitPriceCents: 1000,
    quantity,
    lineTotalCents: 1000 * quantity,
    available: true,
    stock: 50,
    ...overrides,
  };
}

/** A Cart response. `itemCount` is set explicitly, as the API sends it. */
export function cartWith(itemCount: number, items: CartItem[] = []): { cart: Cart } {
  return {
    cart: { id: 10, items, itemCount, totalCents: items.reduce((sum, item) => sum + item.lineTotalCents, 0) },
  };
}

/**
 * An Order response. The defaults are deliberately unlike the seed data and
 * the test cards, so a page that hard-codes any value fails its tests.
 */
export function order(id: number, overrides: Partial<Order> = {}): Order {
  return {
    id,
    orderNumber: `SL-${String(id).padStart(6, '0')}`,
    status: 'CONFIRMED',
    totalCents: 4321,
    createdAt: '2026-03-04T17:05:00.000Z',
    shipping: { fullName: 'Robin Quill', address: '9 Lantern Lane', city: 'Bramble', postalCode: 'BR4 2QQ', country: 'IE' },
    cardLast4: '7319',
    items: [
      { id: 31, productId: 4, productName: 'Desk Lamp', unitPriceCents: 1500, quantity: 2, lineTotalCents: 3000 },
      { id: 32, productId: 8, productName: 'Notebook', unitPriceCents: 1321, quantity: 1, lineTotalCents: 1321 },
    ],
    ...overrides,
  };
}

/** An OrderSummary response (GET /orders). */
export function orderSummary(id: number, overrides: Partial<OrderSummary> = {}): OrderSummary {
  return {
    id,
    orderNumber: `SL-${String(id).padStart(6, '0')}`,
    status: 'CONFIRMED',
    totalCents: 1000 + id,
    itemCount: id,
    createdAt: '2026-03-04T17:05:00.000Z',
    ...overrides,
  };
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function toResponse(spec: FakeResponse): Response {
  if (spec.status === 204) {
    return new Response(null, { status: 204 });
  }
  const text = spec.raw ?? JSON.stringify(spec.body ?? {});
  return new Response(text, {
    status: spec.status,
    headers: { 'Content-Type': spec.contentType ?? 'application/json; charset=utf-8' },
  });
}

function asHandler(handler: FakeHandler | FakeResponse): FakeHandler {
  return typeof handler === 'function' ? handler : () => handler;
}

export function createFakeServer(options: FakeServerOptions = {}): FakeServer {
  const handlers = new Map<string, FakeHandler>();
  const pendingDeferred = new Map<string, ((req: FakeRequest) => Promise<FakeResponse>)[]>();
  const requests: FakeRequest[] = [];

  const routeKey = (method: string, path: string): string => `${method.toUpperCase()} ${path}`;

  // Defaults: an anonymous visitor with an empty cart.
  handlers.set(routeKey('GET', `${API}/auth/me`), () => UNAUTHENTICATED);
  handlers.set(routeKey('GET', `${API}/cart`), () => ({ status: 200, body: cartWith(0) }));
  handlers.set(routeKey('GET', `${API}/products`), () => ({ status: 200, body: { products: [] } }));
  handlers.set(routeKey('GET', `${API}/categories`), () => ({ status: 200, body: { categories: CATEGORIES } }));

  const fakeFetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const resolved = new URL(rawUrl, 'http://shoplite.test');
    const method = (init.method ?? 'GET').toUpperCase();
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const path = resolved.pathname;
    const req: FakeRequest = { method, rawUrl, path, query: resolved.searchParams, body, init };
    requests.push(req);

    const signal = init.signal;
    if (signal?.aborted === true && options.ignoreAbort !== true) {
      throw abortError();
    }

    const key = routeKey(method, path);
    const waiting = pendingDeferred.get(key)?.shift();
    const handler = handlers.get(key);
    const responsePromise = Promise.resolve(
      waiting === undefined
        ? handler === undefined
          ? { status: 404, body: errorBody('NOT_FOUND', 'Resource not found.') }
          : handler(req)
        : waiting(req),
    );

    if (signal === undefined || signal === null || options.ignoreAbort === true) {
      return toResponse(await responsePromise);
    }
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener(
        'abort',
        () => {
          reject(abortError());
        },
        { once: true },
      );
    });
    return toResponse(await Promise.race([responsePromise, aborted]));
  };

  return {
    fetch: fakeFetch,
    requests,
    on(method, path, handler) {
      handlers.set(routeKey(method, `${API}${path}`), asHandler(handler));
    },
    defer(method, path) {
      const key = routeKey(method, `${API}${path}`);
      let markReceived!: (req: FakeRequest) => void;
      let settle!: { respond: (r: FakeResponse) => void; fail: (e: unknown) => void };
      const received = new Promise<FakeRequest>((resolve) => {
        markReceived = resolve;
      });
      const response = new Promise<FakeResponse>((resolve, reject) => {
        settle = { respond: resolve, fail: reject };
      });
      const queue = pendingDeferred.get(key) ?? [];
      queue.push((req) => {
        markReceived(req);
        return response;
      });
      pendingDeferred.set(key, queue);
      return { received, respond: settle.respond, fail: settle.fail };
    },
    count(method, path) {
      const full = `${API}${path}`;
      return requests.filter((r) => r.method === method.toUpperCase() && r.path === full).length;
    },
  };
}
