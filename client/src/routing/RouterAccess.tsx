import { createContext, useContext, type ReactNode } from 'react';

/**
 * Synchronous access to the router's own state. React renders navigations
 * as transitions, so the location seen by components can lag behind the
 * router for a moment. Code that reacts to events (such as a 401 arriving)
 * must use the router's current state, not the last rendered one.
 */

export interface RouteHandle {
  /** Set on the RequireAuth layout route. */
  readonly requiresAuth?: boolean;
}

/** The parts of a data router that are read here. */
export interface RouterLike {
  readonly state: {
    readonly location: { readonly pathname: string; readonly search: string };
    readonly matches: readonly { readonly route: { readonly handle?: unknown } }[];
  };
}

export interface RouterSnapshot {
  readonly pathname: string;
  readonly search: string;
  /** True when the current route is behind RequireAuth, which then performs the login redirect itself. */
  readonly requiresAuth: boolean;
}

function requiresAuth(handle: unknown): boolean {
  return typeof handle === 'object' && handle !== null && (handle as RouteHandle).requiresAuth === true;
}

const RouterAccessContext = createContext<(() => RouterSnapshot) | null>(null);

export function RouterAccessProvider({ router, children }: { readonly router: RouterLike; readonly children: ReactNode }) {
  const snapshot = (): RouterSnapshot => {
    const { location, matches } = router.state;
    return {
      pathname: location.pathname,
      search: location.search,
      requiresAuth: matches.some((match) => requiresAuth(match.route.handle)),
    };
  };
  return <RouterAccessContext value={snapshot}>{children}</RouterAccessContext>;
}

/** Returns a function that reads the router's current state when called. */
export function useRouterSnapshot(): () => RouterSnapshot {
  const snapshot = useContext(RouterAccessContext);
  if (snapshot === null) {
    throw new Error('useRouterSnapshot must be used inside <RouterAccessProvider>');
  }
  return snapshot;
}
