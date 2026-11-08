import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApi } from '../api/ApiContext.tsx';
import type { Cart } from '../api/types.ts';
import { useAuth } from '../auth/AuthProvider.tsx';

/**
 * The header cart count (Build Specification §3.6.4). The only source is
 * `Cart.itemCount` from the API; the client never adds up quantities.
 *
 * Each count is tagged with the authentication epoch it was loaded in, and is
 * shown only while that epoch is current. A response that arrives after a
 * logout or a new login can therefore never show up.
 */
export interface CartCountValue {
  /** null when unknown or anonymous: the header then shows no count. */
  readonly count: number | null;
  /** Reloads the count from GET /cart. Failures keep the last known count. */
  readonly refresh: () => void;
  /**
   * Call before a cart request; pass the cart the API returns to the result.
   * The update is dropped if authentication changed in the meantime.
   */
  readonly capture: () => (cart: Cart) => void;
}

interface TaggedCount {
  readonly epoch: number;
  readonly count: number;
}

const CartCountContext = createContext<CartCountValue | null>(null);

export function CartCountProvider({ children }: { readonly children: ReactNode }) {
  const api = useApi();
  const { status, epoch, currentEpoch } = useAuth();
  const [tagged, setTagged] = useState<TaggedCount | null>(null);

  const capture = useCallback(() => {
    const startedIn = currentEpoch();
    return (cart: Cart) => {
      if (currentEpoch() === startedIn) {
        setTagged({ epoch: startedIn, count: cart.itemCount });
      }
    };
  }, [currentEpoch]);

  const load = useCallback(
    (signal?: AbortSignal) => {
      const apply = capture();
      api.getCart(signal).then(apply, () => {
        // Keep the last known count: 409 CHECKOUT_IN_PROGRESS, network, 5xx
        // and aborts. A 401 is handled globally by the API client listener.
      });
    },
    [api, capture],
  );

  useEffect(() => {
    if (status !== 'authenticated') {
      return undefined;
    }
    const controller = new AbortController();
    load(controller.signal);
    return () => {
      controller.abort();
    };
  }, [status, epoch, load]);

  const count = status === 'authenticated' && tagged !== null && tagged.epoch === epoch ? tagged.count : null;

  const value = useMemo<CartCountValue>(
    () => ({
      count,
      refresh: () => {
        load();
      },
      capture,
    }),
    [count, load, capture],
  );

  return <CartCountContext value={value}>{children}</CartCountContext>;
}

export function useCartCount(): CartCountValue {
  const value = useContext(CartCountContext);
  if (value === null) {
    throw new Error('useCartCount must be used inside <CartCountProvider>');
  }
  return value;
}
