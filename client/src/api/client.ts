import type { ApiErrorBody, Cart, Customer, LoginInput, RegisterInput } from './types.ts';

/**
 * HTTP client for the ShopLite API (Build Specification §3.6.2, §4).
 *
 * - Relative, same-origin URLs only (the CSP allows nothing else).
 * - Never retries: a repeated checkout must never be sent by accident.
 * - 5xx, malformed bodies and network failures get a fixed generic message,
 *   so server text and internal details never reach the page.
 * - 401 policy per request: see `UnauthorizedPolicy`.
 */

export const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.';
export const NETWORK_ERROR_MESSAGE = 'Could not reach ShopLite. Check your connection and try again.';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function isUnauthenticated(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

/** The message to show for any error: the API message, or the generic one. */
export function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : GENERIC_ERROR_MESSAGE;
}

export type UnauthorizedListener = () => void;

export interface ApiClient {
  /** Registers a listener for 401s from protected requests; returns an unsubscribe function. */
  onUnauthorized(listener: UnauthorizedListener): () => void;
  me(signal?: AbortSignal): Promise<Customer>;
  login(input: LoginInput): Promise<Customer>;
  register(input: RegisterInput): Promise<Customer>;
  /** Resolves when the session is gone, including when it had already ended (401). */
  logout(): Promise<void>;
  getCart(signal?: AbortSignal): Promise<Cart>;
}

export interface ApiClientOptions {
  readonly fetch?: typeof fetch;
  readonly baseUrl?: string;
}

/**
 * - `notify`: a protected request; a 401 notifies the listeners (global redirect).
 * - `local`: the caller handles a 401 itself (`/auth/me`, login, registration).
 * - `ended`: a 401 means the goal is already reached (logout).
 */
type UnauthorizedPolicy = 'notify' | 'local' | 'ended';

interface RequestOptions {
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
  readonly unauthorized: UnauthorizedPolicy;
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return false;
  }
  const error: unknown = value.error;
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'message' in error &&
    typeof error.code === 'string' &&
    typeof error.message === 'string'
  );
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch (err) {
    if (isAbortError(err)) {
      throw err;
    }
    return undefined;
  }
}

function toApiError(status: number, body: unknown): ApiError {
  if (status >= 500) {
    return new ApiError(status, 'INTERNAL_ERROR', GENERIC_ERROR_MESSAGE);
  }
  if (isErrorBody(body)) {
    return new ApiError(status, body.error.code, body.error.message);
  }
  if (status === 401) {
    return new ApiError(401, 'UNAUTHENTICATED', GENERIC_ERROR_MESSAGE);
  }
  return new ApiError(status, 'INTERNAL_ERROR', GENERIC_ERROR_MESSAGE);
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const fetchImpl: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const baseUrl = options.baseUrl ?? '/api/v1';
  const listeners = new Set<UnauthorizedListener>();

  async function request(method: string, path: string, opts: RequestOptions): Promise<unknown> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const init: RequestInit = { method, headers, credentials: 'same-origin' };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    if (opts.signal !== undefined) {
      init.signal = opts.signal;
    }

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, init);
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      throw new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE);
    }

    if (response.status === 401 && opts.unauthorized === 'ended') {
      return undefined;
    }
    if (response.status === 204) {
      return undefined;
    }

    const body = await readJson(response);
    if (response.ok) {
      if (body === undefined) {
        throw new ApiError(response.status, 'INTERNAL_ERROR', GENERIC_ERROR_MESSAGE);
      }
      return body;
    }

    const error = toApiError(response.status, body);
    if (response.status === 401 && opts.unauthorized === 'notify') {
      for (const listener of [...listeners]) {
        listener();
      }
    }
    throw error;
  }

  return {
    onUnauthorized(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async me(signal) {
      const body = (await request('GET', '/auth/me', { signal, unauthorized: 'local' })) as { customer: Customer };
      return body.customer;
    },
    async login(input) {
      const body = (await request('POST', '/auth/login', { body: input, unauthorized: 'local' })) as { customer: Customer };
      return body.customer;
    },
    async register(input) {
      const body = (await request('POST', '/auth/register', { body: input, unauthorized: 'local' })) as {
        customer: Customer;
      };
      return body.customer;
    },
    async logout() {
      await request('POST', '/auth/logout', { unauthorized: 'ended' });
    },
    async getCart(signal) {
      const body = (await request('GET', '/cart', { signal, unauthorized: 'notify' })) as { cart: Cart };
      return body.cart;
    },
  };
}
