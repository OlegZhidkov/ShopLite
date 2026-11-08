import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { isAbortError, isUnauthenticated } from '../api/client.ts';
import type { Customer, LoginInput, RegisterInput } from '../api/types.ts';
import { isAuthPage, loginPathFor } from '../lib/next-path.ts';
import { AuthStore, type AuthStatus } from './auth-store.ts';

/** Authentication state (Build Specification §3.6.2). The session itself lives only in the HTTP-only cookie. */
export interface AuthContextValue {
  readonly status: AuthStatus;
  readonly customer: Customer | null;
  readonly epoch: number;
  /** The epoch right now, read synchronously (for async results). */
  readonly currentEpoch: () => number;
  readonly retry: () => void;
  readonly login: (input: LoginInput) => Promise<Customer>;
  readonly register: (input: RegisterInput) => Promise<Customer>;
  /** Ends the session. Rejects (and keeps the customer signed in) on a network error or 5xx. */
  readonly logout: () => Promise<void>;
  /**
   * Used by RequireAuth while it shows protected content; returns the
   * matching exit function. While a protected region is mounted, the route
   * guard performs the login redirect itself, so the 401 handler does not
   * navigate a second time.
   */
  readonly enterProtectedRegion: () => () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const api = useApi();
  const navigate = useNavigate();
  const location = useLocation();
  const [store] = useState(() => new AuthStore());
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);

  const locationRef = useRef(location);
  const protectedRegions = useRef(0);
  const enterProtectedRegion = useCallback(() => {
    protectedRegions.current += 1;
    return () => {
      protectedRegions.current -= 1;
    };
  }, []);
  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  const checkSession = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      const epoch = store.epoch;
      try {
        const customer = await api.me(signal);
        if (store.epoch === epoch) {
          store.signIn(customer);
        }
      } catch (err) {
        if (isAbortError(err) || store.epoch !== epoch) {
          return;
        }
        if (isUnauthenticated(err)) {
          store.signOut();
        } else {
          store.markUnavailable();
        }
      }
    },
    [api, store],
  );

  // Startup: GET /auth/me once. Under StrictMode (development only) the first
  // request is cancelled by the cleanup and its result ignored.
  useEffect(() => {
    const controller = new AbortController();
    void checkSession(controller.signal);
    return () => {
      controller.abort();
    };
  }, [checkSession]);

  // 401 from a protected request: idempotent. Only the first 401 while
  // authenticated acts; the store changes synchronously, so others are ignored.
  useEffect(
    () =>
      api.onUnauthorized(() => {
        if (store.status !== 'authenticated') {
          return;
        }
        const guardWillRedirect = protectedRegions.current > 0;
        store.signOut();
        const current = locationRef.current;
        if (!guardWillRedirect && !isAuthPage(current.pathname)) {
          void navigate(loginPathFor(current), { replace: true });
        }
      }),
    [api, navigate, store],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      customer: state.customer,
      epoch: state.epoch,
      currentEpoch: () => store.epoch,
      retry: () => {
        store.startCheck();
        void checkSession();
      },
      login: async (input) => {
        const customer = await api.login(input);
        store.signIn(customer);
        return customer;
      },
      register: async (input) => {
        const customer = await api.register(input);
        store.signIn(customer);
        return customer;
      },
      logout: async () => {
        await api.logout();
        store.signOut();
      },
      enterProtectedRegion,
    }),
    [api, checkSession, enterProtectedRegion, state, store],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const auth = useContext(AuthContext);
  if (auth === null) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return auth;
}
