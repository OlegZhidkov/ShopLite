import { Navigate, Outlet, useLocation } from 'react-router';
import { loginPathFor } from '../lib/next-path.ts';
import { useRouterSnapshot } from '../routing/RouterAccess.tsx';
import { useAuth } from './AuthProvider.tsx';

/**
 * Layout route for protected pages (Build Specification §3.6.2). Protected
 * content never renders before the session is confirmed; anonymous visitors
 * are sent to login with the intended path, replacing the history entry.
 * Its route carries `handle: { requiresAuth: true }` (see RouterAccess).
 */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  const routerSnapshot = useRouterSnapshot();

  if (status === 'loading') {
    return <p role="status">Loading…</p>;
  }
  if (status !== 'authenticated') {
    // Navigations render as transitions: if the router has already moved on,
    // this render is stale and the newer one decides (no second redirect).
    const current = routerSnapshot();
    if (current.pathname !== location.pathname || current.search !== location.search) {
      return null;
    }
    return <Navigate replace to={loginPathFor(location)} />;
  }
  return <Outlet />;
}
