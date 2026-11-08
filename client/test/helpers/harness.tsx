import { useState } from 'react';
import type { RouteObject } from 'react-router';
import { useApi } from '../../src/api/ApiContext.tsx';
import type { Cart } from '../../src/api/types.ts';
import { useAuth } from '../../src/auth/AuthProvider.tsx';
import { useCartCount } from '../../src/cart/CartCountProvider.tsx';
import { ALICE } from './fake-server.ts';

/**
 * Test-only page under the real root layout. Its buttons drive the auth and
 * cart-count providers directly, so race conditions can be set up precisely
 * before the real forms and pages exist.
 */
function Harness() {
  const api = useApi();
  const auth = useAuth();
  const cartCount = useCartCount();
  const [apply, setApply] = useState<{ fn: (cart: Cart) => void } | null>(null);

  const swallow = (promise: Promise<unknown>): void => {
    promise.catch(() => undefined);
  };

  return (
    <section>
      <h1>Harness</h1>
      <p>Status: {auth.status}</p>
      <button
        type="button"
        onClick={() => {
          swallow(Promise.allSettled([api.getCart(), api.getCart(), api.getCart()]));
        }}
      >
        Three protected requests
      </button>
      <button
        type="button"
        onClick={() => {
          swallow(auth.login({ email: ALICE.email, password: 'pw' }));
        }}
      >
        Log in via context
      </button>
      <button
        type="button"
        onClick={() => {
          swallow(auth.logout());
        }}
      >
        Log out via context
      </button>
      <button
        type="button"
        onClick={() => {
          cartCount.refresh();
        }}
      >
        Refresh count
      </button>
      <button
        type="button"
        onClick={() => {
          setApply({ fn: cartCount.capture() });
        }}
      >
        Capture
      </button>
      <button
        type="button"
        onClick={() => {
          apply?.fn({ id: 10, items: [], itemCount: 9, totalCents: 0 });
        }}
      >
        Apply captured cart of 9
      </button>
    </section>
  );
}

function Thrower(): never {
  throw new Error('secret internal detail at /srv/shoplite/src/x.ts');
}

export const harnessRoutes: RouteObject[] = [
  { path: 'test-harness', element: <Harness /> },
  { path: 'test-throws', element: <Thrower /> },
];
