import type { ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { safeNextPath } from '../lib/next-path.ts';
import { useAuth } from './AuthProvider.tsx';

/** The validated `next` destination of the current URL (§3.6.3). */
export function useNextPath(): string {
  const [params] = useSearchParams();
  return safeNextPath(params.get('next'));
}

/**
 * Wraps /login and /register. A signed-in visitor, including one who has
 * just logged in or registered, is sent to the validated next path,
 * replacing the history entry, so Back never returns to the form.
 */
export function GuestOnly({ children }: { readonly children: ReactNode }) {
  const { status } = useAuth();
  const next = useNextPath();

  if (status === 'loading') {
    return <p role="status">Loading…</p>;
  }
  if (status === 'authenticated') {
    return <Navigate replace to={next} />;
  }
  return children;
}

/** A link to the other auth page that carries a safe next along. */
export function authPageHref(page: '/login' | '/register', next: string): string {
  return next === '/' ? page : `${page}?next=${encodeURIComponent(next)}`;
}
