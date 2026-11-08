import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request, { type Response } from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkStaticDir, StaticDirError } from '../../src/http/static-site.ts';
import { createTestApp, errorCode, type TestApp } from '../helpers/test-app.ts';

/**
 * Frontend serving (Build Specification §8.4), tested against a fixture build
 * directory. The real production build is covered in production-build.test.ts.
 */

const CSP = "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";
const IMMUTABLE = 'public, max-age=31536000, immutable';
const INDEX_HTML = '<!doctype html><html><head><title>ShopLite</title></head><body><div id="root"></div></body></html>';
const HASHED_JS = '/assets/index-Ab3_x-9Z.js';
const HASHED_CSS = '/assets/index-Q1w2E3r4.css';
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

let workDir: string;
let staticDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), 'shoplite-static-'));
  staticDir = join(workDir, 'dist');
  mkdirSync(join(staticDir, 'assets'), { recursive: true });
  writeFileSync(join(staticDir, 'index.html'), INDEX_HTML);
  writeFileSync(join(staticDir, HASHED_JS), 'console.log("app");');
  writeFileSync(join(staticDir, HASHED_CSS), 'body{margin:0}');
  writeFileSync(join(staticDir, 'assets', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(staticDir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(staticDir, '.env'), 'SECRET=dotfile');
  // A build should never contain this, but if it did, /api must still win.
  mkdirSync(join(staticDir, 'api', 'v1'), { recursive: true });
  writeFileSync(join(staticDir, 'api', 'leak.json'), '{"leaked":true}');
  writeFileSync(join(staticDir, 'api', 'v1', 'health'), 'static health');
  writeFileSync(join(workDir, 'outside.txt'), 'outside the static root');
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function expectSecurityHeaders(res: Response): void {
  expect(res.headers['content-security-policy']).toBe(CSP);
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['x-frame-options']).toBe('DENY');
  expect(res.headers['referrer-policy']).toBe('same-origin');
  expect(res.headers['x-powered-by']).toBeUndefined();
}

function expectIndexHtml(res: Response): void {
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/^text\/html/);
  expect(res.headers['cache-control']).toBe('no-store');
}

function expectJson404(res: Response): void {
  expect(res.status).toBe(404);
  expect(res.headers['content-type']).toMatch(/^application\/json/);
  expect(errorCode(res)).toBe('NOT_FOUND');
  expect(res.text).not.toContain('<div id="root">');
}

describe('checkStaticDir', () => {
  it('accepts a directory that contains index.html', () => {
    expect(() => {
      checkStaticDir(staticDir);
    }).not.toThrow();
  });

  it('rejects a missing directory', () => {
    expect(() => {
      checkStaticDir(join(workDir, 'missing'));
    }).toThrow(StaticDirError);
    expect(() => {
      checkStaticDir(join(workDir, 'missing'));
    }).toThrow(/SHOPLITE_STATIC_DIR is not a directory/);
  });

  it('rejects a file instead of a directory', () => {
    expect(() => {
      checkStaticDir(join(workDir, 'outside.txt'));
    }).toThrow(/SHOPLITE_STATIC_DIR is not a directory/);
  });

  it('rejects a directory without index.html', () => {
    expect(() => {
      checkStaticDir(join(staticDir, 'assets'));
    }).toThrow(/SHOPLITE_STATIC_DIR has no index\.html/);
  });

  it('rejects a directory whose index.html is not a file', () => {
    const dir = join(workDir, 'index-is-dir');
    mkdirSync(join(dir, 'index.html'), { recursive: true });
    expect(() => {
      checkStaticDir(dir);
    }).toThrow(/SHOPLITE_STATIC_DIR has no index\.html/);
  });
});

describe('index.html removed after startup', () => {
  it('returns a generic 500 with no-store and security headers, without leaking the path', async () => {
    const dir = join(workDir, 'vanishing');
    mkdirSync(dir);
    writeFileSync(join(dir, 'index.html'), INDEX_HTML);
    checkStaticDir(dir);
    const t = createTestApp({ staticDir: dir });
    try {
      rmSync(join(dir, 'index.html'));

      const res = await request(t.app).get('/cart').set('Accept', BROWSER_ACCEPT);

      expect(res.status).toBe(500);
      expect(errorCode(res)).toBe('INTERNAL_ERROR');
      expect(res.headers['cache-control']).toBe('no-store');
      expectSecurityHeaders(res);
      expect(res.text).not.toContain(workDir);
      expect(t.logger.text()).toContain('GET /cart');
    } finally {
      t.close();
    }
  });
});

describe('API-only mode (SHOPLITE_STATIC_DIR unset)', () => {
  let t: TestApp;

  beforeEach(() => {
    t = createTestApp();
  });

  afterEach(() => {
    t.close();
  });

  it.each(['/', '/index.html', '/products/1', '/cart', HASHED_JS, '/favicon.svg'])(
    'does not serve the frontend at %s, even for an HTML request',
    async (path) => {
      const res = await request(t.app).get(path).set('Accept', BROWSER_ACCEPT);
      expectJson404(res);
      expect(res.headers['cache-control']).toBe('no-store');
      expectSecurityHeaders(res);
    },
  );

  it('still serves the API', async () => {
    const res = await request(t.app).get('/api/v1/health');
    expect(res.status).toBe(200);
  });
});

describe('frontend serving (SHOPLITE_STATIC_DIR set)', () => {
  let t: TestApp;

  beforeEach(() => {
    t = createTestApp({ staticDir });
  });

  afterEach(() => {
    t.close();
  });

  describe('static files', () => {
    it('serves hashed JavaScript and CSS with immutable caching', async () => {
      const js = await request(t.app).get(HASHED_JS);
      expect(js.status).toBe(200);
      expect(js.headers['content-type']).toMatch(/^text\/javascript|^application\/javascript/);
      expect(js.text).toBe('console.log("app");');
      expect(js.headers['cache-control']).toBe(IMMUTABLE);

      const css = await request(t.app).get(HASHED_CSS);
      expect(css.status).toBe(200);
      expect(css.headers['content-type']).toMatch(/^text\/css/);
      expect(css.headers['cache-control']).toBe(IMMUTABLE);
    });

    it('serves an unhashed file in /assets/ with no-cache, not immutable', async () => {
      const res = await request(t.app).get('/assets/logo.svg');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-cache');
    });

    it('serves other static files with no-cache', async () => {
      const res = await request(t.app).get('/favicon.svg');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-cache');
    });

    it('serves /index.html directly with no-store', async () => {
      const res = await request(t.app).get('/index.html');
      expectIndexHtml(res);
      expect(res.text).toBe(INDEX_HTML);
    });

    it('never serves index.html with a cacheable header under another spelling', async () => {
      for (const path of ['/INDEX.HTML', '/Index.html']) {
        const res = await request(t.app).get(path).set('Accept', BROWSER_ACCEPT);
        expectIndexHtml(res);
      }
    });

    it('applies the same cache headers to HEAD requests', async () => {
      const js = await request(t.app).head(HASHED_JS);
      expect(js.status).toBe(200);
      expect(js.headers['cache-control']).toBe(IMMUTABLE);

      const index = await request(t.app).head('/index.html');
      expectIndexHtml(index);
    });

    it('does not serve dotfiles', async () => {
      const res = await request(t.app).get('/.env');
      expectJson404(res);
      const html = await request(t.app).get('/.env').set('Accept', BROWSER_ACCEPT);
      expect(html.text).not.toContain('SECRET');
    });

    it('does not list directories', async () => {
      expectJson404(await request(t.app).get('/assets/'));
      expectJson404(await request(t.app).get('/assets'));
    });

    it.each(['/../outside.txt', '/%2e%2e/outside.txt', '/assets/..%2f..%2foutside.txt', '/..%5coutside.txt'])(
      'never serves files outside the static directory: %s',
      async (path) => {
        const res = await request(t.app).get(path).set('Accept', BROWSER_ACCEPT);
        expect(res.text).not.toContain('outside the static root');
      },
    );
  });

  describe('missing assets', () => {
    it.each([
      ['/assets/missing-Zz9Yy8Xx.js', '*/*'],
      ['/assets/missing-Zz9Yy8Xx.js', BROWSER_ACCEPT],
      ['/assets/missing.css', 'text/css,*/*;q=0.1'],
      ['/assets/missing.css', BROWSER_ACCEPT],
      ['/missing.js', '*/*'],
      ['/missing.css', 'text/css,*/*;q=0.1'],
      ['/assets/nested/missing.png', BROWSER_ACCEPT],
    ])('%s with Accept %s returns 404, never index.html', async (path, accept) => {
      const res = await request(t.app).get(path).set('Accept', accept);
      expectJson404(res);
      expect(res.headers['cache-control']).toBe('no-store');
    });
  });

  describe('frontend fallback', () => {
    it.each(['/', '/products/1', '/cart', '/checkout', '/orders', '/orders/7', '/orders/7/confirmation', '/login', '/no/such/page'])(
      'GET %s with a browser Accept header returns index.html',
      async (path) => {
        const res = await request(t.app).get(path).set('Accept', BROWSER_ACCEPT);
        expectIndexHtml(res);
        expect(res.text).toBe(INDEX_HTML);
      },
    );

    it('keeps the query string out of the decision', async () => {
      const res = await request(t.app).get('/?search=mug&categoryId=2').set('Accept', 'text/html');
      expectIndexHtml(res);
    });

    it('HEAD with Accept text/html returns the index headers without a body', async () => {
      const res = await request(t.app).head('/orders/7').set('Accept', 'text/html');
      expectIndexHtml(res);
      expect([undefined, '']).toContain(res.text);
    });

    it.each([
      ['no Accept header', undefined],
      ['*/*', '*/*'],
      ['application/json', 'application/json'],
      ['text/*', 'text/*'],
      ['text/html;q=0', 'text/html;q=0'],
      ['text/html; q=0.000', 'application/json, text/html; q=0.000'],
      ['text/htmlx', 'text/htmlx'],
    ])('GET without an HTML Accept header (%s) returns 404', async (_label, accept) => {
      const req = request(t.app).get('/products/1');
      const res = await (accept === undefined ? req.unset('Accept') : req.set('Accept', accept));
      expectJson404(res);
    });

    it.each([
      ['TEXT/HTML', 'TEXT/HTML'],
      ['text/html with parameters', 'text/html;charset=utf-8;q=0.5'],
      ['text/html after other types', 'application/json, text/html'],
    ])('accepts %s', async (_label, accept) => {
      const res = await request(t.app).get('/products/1').set('Accept', accept);
      expectIndexHtml(res);
    });

    it('HEAD without an HTML Accept header returns 404', async () => {
      const res = await request(t.app).head('/products/1').set('Accept', '*/*');
      expect(res.status).toBe(404);
    });

    it.each(['post', 'put', 'patch', 'delete'] as const)('%s never falls back to index.html', async (method) => {
      const res = await request(t.app)[method]('/products/1').set('Accept', BROWSER_ACCEPT);
      expectJson404(res);
    });
  });

  describe('API paths', () => {
    it.each(['/api', '/api/', '/api/unknown', '/api/v1', '/api/v1/', '/api/v1/unknown', '/api/v2/products', '/API/v1/unknown', '/api/index.html'])(
      'unknown %s returns a JSON 404 with no-store, never index.html',
      async (path) => {
        const res = await request(t.app).get(path).set('Accept', BROWSER_ACCEPT);
        expectJson404(res);
        expect(res.headers['cache-control']).toBe('no-store');
        expectSecurityHeaders(res);
      },
    );

    it('files under an api/ directory in the build are never served', async () => {
      for (const path of ['/api/leak.json', '/api/v1/leak.json']) {
        const res = await request(t.app).get(path).set('Accept', '*/*');
        expectJson404(res);
        expect(res.text).not.toContain('leaked');
      }
      const health = await request(t.app).get('/api/v1/health');
      expect(health.text).not.toContain('static health');
    });

    it('HEAD and POST on unknown API paths return 404', async () => {
      expect((await request(t.app).head('/api/unknown').set('Accept', 'text/html')).status).toBe(404);
      expectJson404(await request(t.app).post('/api/unknown').set('Accept', BROWSER_ACCEPT));
    });

    it('a path merely starting with "api" is a frontend route', async () => {
      const res = await request(t.app).get('/apiary').set('Accept', BROWSER_ACCEPT);
      expectIndexHtml(res);
    });

    it('existing API routes still respond with JSON', async () => {
      const res = await request(t.app).get('/api/v1/products/1').set('Accept', BROWSER_ACCEPT);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/^application\/json/);
    });
  });

  describe('security and API cache headers', () => {
    it('API success responses', async () => {
      const res = await request(t.app).get('/api/v1/health');
      expect(res.status).toBe(200);
      expectSecurityHeaders(res);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('API 401 responses', async () => {
      const res = await request(t.app).get('/api/v1/cart');
      expect(res.status).toBe(401);
      expectSecurityHeaders(res);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('API 400 responses from the error handler', async () => {
      const res = await request(t.app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{not json');
      expect(res.status).toBe(400);
      expectSecurityHeaders(res);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('API 404 responses from a registered route', async () => {
      const res = await request(t.app).get('/api/v1/products/999999');
      expect(res.status).toBe(404);
      expectSecurityHeaders(res);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('authenticated API responses', async () => {
      const res = await request(t.app).get('/api/v1/orders').set('Cookie', t.cookieFor(2));
      expect(res.status).toBe(200);
      expectSecurityHeaders(res);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('static files, index.html, the fallback and non-API 404s', async () => {
      for (const res of [
        await request(t.app).get(HASHED_JS),
        await request(t.app).get('/favicon.svg'),
        await request(t.app).get('/index.html'),
        await request(t.app).get('/cart').set('Accept', BROWSER_ACCEPT),
        await request(t.app).get('/assets/missing.js'),
      ]) {
        expectSecurityHeaders(res);
      }
    });
  });
});
