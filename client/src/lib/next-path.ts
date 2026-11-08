/**
 * Validation of the login `next` parameter (Build Specification §3.6.3).
 * Only a same-origin application path is ever returned; anything else
 * becomes "/". The result is safe to pass to the router's navigate().
 */

export const MAX_NEXT_LENGTH = 2048;

const FALLBACK = '/';

/** ASCII control characters, DEL, and any Unicode whitespace. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f\s]/u;

const AUTH_PAGES = new Set(['/login', '/register']);

/** True for /login and /register, in any case, with or without a trailing slash or encoding. */
export function isAuthPage(pathname: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  return AUTH_PAGES.has(decoded.toLowerCase().replace(/\/+$/, ''));
}

export function safeNextPath(raw: string | null | undefined, origin: string = window.location.origin): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_NEXT_LENGTH) {
    return FALLBACK;
  }
  // A single leading slash: excludes schemes, relative paths, // and /\.
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || UNSAFE_CHARACTERS.test(raw)) {
    return FALLBACK;
  }

  let url: URL;
  let base: URL;
  try {
    base = new URL(origin);
    url = new URL(raw, base);
  } catch {
    return FALLBACK;
  }
  if (url.origin !== base.origin) {
    return FALLBACK;
  }

  // Dot segments can normalise "/.//evil.com" into "//evil.com".
  if (url.pathname.startsWith('//')) {
    return FALLBACK;
  }
  try {
    decodeURIComponent(url.pathname);
  } catch {
    return FALLBACK;
  }
  if (isAuthPage(url.pathname)) {
    return FALLBACK;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The login URL for a redirect, carrying the intended path and query. */
export function loginPathFor(location: { readonly pathname: string; readonly search: string }): string {
  const target = `${location.pathname}${location.search}`;
  return target === '/' ? '/login' : `/login?next=${encodeURIComponent(target)}`;
}
