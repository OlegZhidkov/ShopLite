import { describe, expect, it } from 'vitest';
import { loginPathFor, MAX_NEXT_LENGTH, safeNextPath } from '../../src/lib/next-path.ts';

/** Build Specification §3.6.3. */

const ORIGIN = 'http://127.0.0.1:3001';

const next = (raw: string | null | undefined): string => safeNextPath(raw, ORIGIN);

describe('safeNextPath: accepted application paths', () => {
  it.each([
    ['/', '/'],
    ['/cart', '/cart'],
    ['/orders?x=1', '/orders?x=1'],
    ['/?search=coffee%20mug&categoryId=2', '/?search=coffee%20mug&categoryId=2'],
    ['/orders/7#items', '/orders/7#items'],
    ['/orders/7/confirmation', '/orders/7/confirmation'],
    ['/login-help', '/login-help'],
    ['/registered', '/registered'],
    ['/products?next=/login', '/products?next=/login'],
    // Normalised, still same-origin.
    ['/cart/../orders', '/orders'],
    ['/a/./b', '/a/b'],
    // Encoded or unusual characters stay a path on this origin.
    ['/%2F%2Fevil.com', '/%2F%2Fevil.com'],
    ['/%5Cevil.com', '/%5Cevil.com'],
    ['/@evil.com', '/@evil.com'],
    ['/evil.com', '/evil.com'],
    ['/http://evil.com', '/http://evil.com'],
    ['/／evil.com', '/%EF%BC%8Fevil.com'],
    ['/café', '/caf%C3%A9'],
  ])('%j -> %j', (raw, expected) => {
    expect(next(raw)).toBe(expected);
  });
});

describe('safeNextPath: rejected values fall back to "/"', () => {
  it.each([
    ['missing', null],
    ['undefined', undefined],
    ['empty', ''],
    ['relative path', 'cart'],
    ['absolute URL', 'https://evil.com/'],
    ['absolute same-origin URL', `${ORIGIN}/cart`],
    ['protocol-relative', '//evil.com'],
    ['protocol-relative, three slashes', '///evil.com'],
    ['protocol-relative with path', '//evil.com/cart'],
    ['slash-backslash', '/\\evil.com'],
    ['backslashes', '\\\\evil.com'],
    ['slash, backslash, slash', '/\\/evil.com'],
    ['backslash later in the path', '/cart\\..\\..\\evil'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['mixed-case javascript scheme', 'JaVaScRiPt:alert(1)'],
    ['data URL', 'data:text/html,<script>alert(1)</script>'],
    ['leading space', ' /cart'],
    ['trailing space', '/cart '],
    ['leading tab', '\t//evil.com'],
    ['tab between slashes', '/\t/evil.com'],
    ['newline between slashes', '/\n/evil.com'],
    ['carriage return between slashes', '/\r/evil.com'],
    ['NUL', '/\u0000/evil.com'],
    ['DEL', '/cart\u007f'],
    ['non-breaking space', ' /cart'],
    ['line separator', '/ /evil.com'],
    ['ideographic space', '/　/evil.com'],
    ['dot segment collapsing to //', '/.//evil.com'],
    ['dot-dot segment collapsing to //', '/..//evil.com'],
    ['encoded dot-dot collapsing to //', '/%2e%2e//evil.com'],
    ['encoded dot collapsing to //', '/%2E//evil.com'],
    ['login', '/login'],
    ['login with trailing slash', '/login/'],
    ['login in upper case', '/LOGIN'],
    ['login with a query', '/Login?next=/cart'],
    ['register', '/register'],
    ['register with slash and query', '/register/?x=1'],
    ['path normalising to login', '/cart/../login'],
    ['percent-encoded login', '/%6Cogin'],
    ['percent-encoded register', '/%72egister'],
    ['malformed percent-encoding', '/%E0%A4%A'],
    ['too long', `/${'a'.repeat(MAX_NEXT_LENGTH)}`],
  ])('%s: %j', (_label, raw) => {
    expect(next(raw)).toBe('/');
  });

  it('accepts a value exactly at the length limit', () => {
    const raw = `/${'a'.repeat(MAX_NEXT_LENGTH - 1)}`;
    expect(next(raw)).toBe(raw);
  });
});

describe('safeNextPath: generated inputs', () => {
  // Deterministic generator: the same cases run every time.
  let seed = 20261108;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const alphabet = [
    '/', '/', '/', '\\', '.', '%', '2', '5', 'e', 'E', 'f', 'F', 'c', 'C', ':', '@', '?', '#', '&', '=',
    'a', 'l', 'o', 'g', 'i', 'n', 'r', 's', 't', 'h', 'p', 'j', 'v', '\t', '\n', '\r', ' ', '\u0000',
    ' ', '／', '＼', '。', '​',
  ];
  const cases = Array.from({ length: 5000 }, () => {
    const length = 1 + Math.floor(random() * 14);
    return Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)] ?? '/').join('');
  });

  it('never returns anything but a same-origin, non-looping application path', () => {
    for (const raw of cases) {
      const result = next(raw);
      if (result === '/') {
        continue;
      }
      expect(result.startsWith('/'), raw).toBe(true);
      expect(result.startsWith('//'), raw).toBe(false);
      expect(result.includes('\\'), raw).toBe(false);
      // eslint-disable-next-line no-control-regex -- checking for control characters is the point
      expect(/[\s\u0000-\u001f\u007f]/.test(result), raw).toBe(false);
      const resolved = new URL(result, ORIGIN);
      expect(resolved.origin, raw).toBe(ORIGIN);
      const path = decodeURIComponent(resolved.pathname).toLowerCase().replace(/\/+$/, '');
      expect(['/login', '/register'], raw).not.toContain(path);
    }
  });

  it('is stable: a returned path is accepted unchanged', () => {
    for (const raw of cases) {
      const result = next(raw);
      expect(next(result), raw).toBe(result);
    }
  });
});

describe('loginPathFor', () => {
  it('carries the path and query, URL-encoded', () => {
    expect(loginPathFor({ pathname: '/orders', search: '?x=1' })).toBe('/login?next=%2Forders%3Fx%3D1');
  });

  it('round-trips through URLSearchParams and safeNextPath', () => {
    for (const [pathname, search] of [
      ['/', '?search=coffee%20mug&categoryId=2'],
      ['/orders/7/confirmation', ''],
      ['/products/3', '?next=%2Fcart'],
    ] as const) {
      const target = loginPathFor({ pathname, search });
      const value = new URL(target, ORIGIN).searchParams.get('next');
      expect(next(value)).toBe(`${pathname}${search}`);
    }
  });

  it('uses no next parameter for the catalogue root', () => {
    expect(loginPathFor({ pathname: '/', search: '' })).toBe('/login');
  });
});
