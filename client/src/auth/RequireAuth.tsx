import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { loginPathFor } from '../lib/next-path.ts';
import { useAuth } from './AuthProvider.tsx';

/**
 * Layout route for protected pages (Build Specification §3.6.2). Protected
 * content never renders before the session is confirmed; anonymous visitors
 * are sent to login with the intended path, replacing the history entry.
 */
export function RequireAuth() {
  const { status, enterProtectedRegion } = useAuth();
  const location = useLocation();

  useEffect(() => (status === 'authenticated' ? enterProtectedRegion() : undefined), [status, enterProtectedRegion]);

  if (status === 'loading') {
    return <p role="status">Loading…</p>;
  }
  if (status !== 'authenticated') {
    return <Navigate replace to={loginPathFor(location)} />;
  }
  return <Outlet />;
}
