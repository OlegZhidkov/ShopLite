import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_CUSTOMER_A_ID, SEED_CUSTOMER_B_ID } from '../../db/seed/seed-data.ts';
import { CONTENT_SECURITY_POLICY } from '../../src/middleware/security-headers.ts';
import { startCompiledServer, type CompiledServer, type ExitResult } from '../helpers/compiled-server.ts';

/**
 * Production smoke test (Phase 4 step 9): the real production artifacts,
 * running as a real process, over real HTTP.
 *
 * 1. Builds the frontend (the client's Vite config) and the server (its
 *    tsconfig.build.json) into temporary directories. The real server/dist
 *    and client/dist are never touched.
 * 2. Builds a fresh baseline snapshot and restores it to a separate run
 *    database (the evaluator's tools). The working development database is
 *    never used, and the snapshot is checked to be unchanged afterwards.
 * 3. Starts `node dist/server.js` with SHOPLITE_STATIC_DIR, checks §8.4
 *    serving, a full customer journey, the logs and a graceful SIGTERM.
 *
 * Cleanup runs even if a build, startup or assertion fails: the server is
 * killed if still running and every temporary file is removed.
 *
 * Secrets: passwords are random per run; nothing captured from the server
 * is printed except startup output when startup itself fails.
 */

const SERVER_DIR = resolve(import.meta.dirname, '../..');
const REPO_ROOT = resolve(SERVER_DIR, '..');
const CLIENT_DIR = join(REPO_ROOT, 'client');
const VITE_BIN = join(REPO_ROOT, 'node_modules/vite/bin/vite.js');
const TSC_BIN = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');
// Inside the server package, so the compiled code resolves express and zod; git-ignored.
const CACHE_ROOT = join(SERVER_DIR, 'node_modules/.cache');

const SUCCESS_CARD = '4111111111111111';
const DECLINED_CARD = '4000000000000002';
const UNSUPPORTED_CARD = '5105105105105100';
const SHIPPING = { fullName: 'Robin Quill', address: '9 Lantern Lane', city: 'Bramble', postalCode: 'BR4 2QQ', country: 'IE' };

const STALE_SESSION_HASH = 'a'.repeat(64);

let workDir: string | undefined;
let createdCacheRoot = false;
let buildDir: string | undefined;
let clientOut: string;
let serverOut: string;
let snapshotPath: string;
let manifestPath: string;
let runDbPath: string;
let snapshotHashBefore: string;
let server: CompiledServer | undefined;
let exit: ExitResult | undefined;
const secrets: string[] = [SUCCESS_CARD, DECLINED_CARD, UNSUPPORTED_CARD];

/**
 * Runs a Node script and fails on a non-zero exit. Output is shown only for
 * the builds; the snapshot tools' output is never shown.
 */
function run(command: string, args: string[], cwd: string, label: string, showOutput: boolean): void {
  const result = spawnSync(process.execPath, [command, ...args], { cwd, encoding: 'utf8', timeout: 120_000 });
  if (result.status !== 0) {
    const detail = showOutput ? `\n${result.stdout}${result.stderr}` : '';
    throw new Error(`${label} failed (status ${String(result.status)}, signal ${String(result.signal)}).${detail}`);
  }
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .sort();
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Puts state into the run database that only startup recovery can clean up (§3.4.3). */
function addRecoveryFixtures(path: string): void {
  const db = new DatabaseSync(path);
  try {
    const at = '2026-01-01T00:00:00.000Z';
    db.prepare("INSERT INTO carts (customer_id, status, created_at, updated_at) VALUES (?, 'CHECKING_OUT', ?, ?)").run(
      SEED_CUSTOMER_A_ID,
      at,
      at,
    );
    db.prepare(
      'INSERT INTO sessions (token_hash, customer_id, created_at, last_seen_at, idle_expires_at, absolute_expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(STALE_SESSION_HASH, SEED_CUSTOMER_B_ID, at, at, '2026-01-01T01:00:00.000Z', '2026-01-02T00:00:00.000Z');
  } finally {
    db.close();
  }
}

async function cleanUp(): Promise<void> {
  await server?.kill();
  for (const dir of [workDir, buildDir]) {
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (createdCacheRoot && existsSync(CACHE_ROOT) && readdirSync(CACHE_ROOT).length === 0) {
    rmdirSync(CACHE_ROOT);
  }
}

beforeAll(async () => {
  try {
    workDir = mkdtempSync(join(tmpdir(), 'shoplite-prod-'));
    createdCacheRoot = !existsSync(CACHE_ROOT);
    mkdirSync(CACHE_ROOT, { recursive: true });
    buildDir = mkdtempSync(join(CACHE_ROOT, 'shoplite-prod-'));
    clientOut = join(workDir, 'client');
    serverOut = join(buildDir, 'dist');

    run(VITE_BIN, ['build', '--outDir', clientOut, '--emptyOutDir', '--logLevel', 'warn'], CLIENT_DIR, 'Client build', true);
    run(TSC_BIN, ['-p', 'tsconfig.build.json', '--outDir', serverOut], SERVER_DIR, 'Server build', true);
    // The compiled server is an ES module package, like server/package.json.
    writeFileSync(join(buildDir, 'package.json'), `${JSON.stringify({ private: true, type: 'module' })}\n`);

    snapshotPath = join(workDir, 'snapshot', 'baseline.db');
    manifestPath = `${snapshotPath}.manifest.json`;
    runDbPath = join(workDir, 'run', 'shoplite.db');
    mkdirSync(join(workDir, 'snapshot'));
    mkdirSync(join(workDir, 'run'));
    run('tools/db/build-snapshot.ts', ['--out', snapshotPath], SERVER_DIR, 'Snapshot build', false);
    snapshotHashBefore = sha256(snapshotPath);
    run(
      'tools/db/restore-snapshot.ts',
      ['--snapshot', snapshotPath, '--manifest', manifestPath, '--target', runDbPath],
      SERVER_DIR,
      'Snapshot restore',
      false,
    );
    addRecoveryFixtures(runDbPath);

    server = await startCompiledServer({
      entry: join(serverOut, 'server.js'),
      env: {
        PATH: process.env.PATH ?? '',
        NODE_ENV: 'production',
        SHOPLITE_HOST: '127.0.0.1',
        SHOPLITE_DB_PATH: runDbPath,
        SHOPLITE_STATIC_DIR: clientOut,
        SHOPLITE_COOKIE_SECURE: 'false',
        SHOPLITE_PAYMENT_DELAY_MS: '0',
      },
      startTimeoutMs: 20_000,
      maxAttempts: 3,
    });
  } catch (err) {
    await cleanUp();
    throw err;
  }
}, 180_000);

afterAll(async () => {
  await cleanUp();
});

// --- HTTP helpers -----------------------------------------------------------

interface Reply {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
}

async function http(path: string, init: RequestInit & { cookie?: string } = {}): Promise<Reply> {
  if (server === undefined) {
    throw new Error('server not started');
  }
  const headers = new Headers(init.headers);
  if (init.cookie !== undefined) {
    headers.set('Cookie', init.cookie);
  }
  const res = await fetch(`${server.baseUrl}${path}`, { ...init, headers, redirect: 'manual' });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

async function api(method: string, path: string, body?: unknown, cookie?: string): Promise<Reply & { json: unknown }> {
  const init: RequestInit & { cookie?: string } = { method, headers: { Accept: 'application/json' } };
  if (cookie !== undefined) {
    init.cookie = cookie;
  }
  if (body !== undefined) {
    init.headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const reply = await http(`/api/v1${path}`, init);
  return { ...reply, json: reply.text === '' ? undefined : (JSON.parse(reply.text) as unknown) };
}

/** The session cookie from a response, as "name=value"; its value is recorded as a secret. */
function sessionCookie(reply: Reply): string {
  const cookie = reply.headers.getSetCookie().find((c) => c.startsWith('shoplite_session='));
  if (cookie === undefined) {
    throw new Error('no session cookie');
  }
  const pair = cookie.split(';')[0] ?? '';
  secrets.push(pair.slice('shoplite_session='.length));
  return pair;
}

function expectSecurityHeaders(reply: Reply): void {
  expect(reply.headers.get('content-security-policy')).toBe(
    "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  );
  expect(reply.headers.get('x-content-type-options')).toBe('nosniff');
  expect(reply.headers.get('x-frame-options')).toBe('DENY');
  expect(reply.headers.get('referrer-policy')).toBe('same-origin');
  expect(reply.headers.has('x-powered-by')).toBe(false);
}

const HTML = { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

// --- Tests ------------------------------------------------------------------

describe('build outputs', () => {
  it('the frontend build has index.html, hashed assets and no source maps', () => {
    const files = filesUnder(clientOut);
    expect(files).toContain('index.html');
    for (const file of files.filter((f) => f !== 'index.html')) {
      expect(file).toMatch(/^assets\/.+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/);
    }
    for (const file of files) {
      expect(file.endsWith('.map'), file).toBe(false);
      expect(readFileSync(join(clientOut, file), 'utf8').includes('sourceMappingURL'), file).toBe(false);
    }
  });

  it('the server build is exactly the compiled application source: one .js file per src/**/*.ts', () => {
    const expected = filesUnder(join(SERVER_DIR, 'src'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => f.replace(/\.ts$/, '.js'));
    expect(expected.length).toBeGreaterThan(10);
    expect(filesUnder(serverOut)).toEqual(expected);
  });

  it('the server build has no source maps, tests, tools, migrations or seed data', () => {
    const files = filesUnder(serverOut);
    expect(files.filter((f) => /\.map$|test|tools\/|migrations|seed|\.sql$|\.db$/i.test(f))).toEqual([]);
    for (const file of files) {
      const code = readFileSync(join(serverOut, file), 'utf8');
      expect(code.includes('sourceMappingURL'), file).toBe(false);
      expect(/seed-passwords|db\/seed|db\/migrations/.test(code), file).toBe(false);
    }
  });
});

describe('startup', () => {
  it('runs from the restored run database, never the snapshot, and the snapshot is read-only', () => {
    expect(runDbPath).not.toBe(snapshotPath);
    expect(statSync(snapshotPath).mode & 0o222).toBe(0);
  });

  it('logs the frontend directory and the configured address', () => {
    const out = server?.stdout() ?? '';
    expect(out).toContain(`[startup] Serving the frontend from ${clientOut}`);
    expect(out).toContain(`[startup] ShopLite listening on http://127.0.0.1:${String(server?.port)} (production)`);
  });

  it('ran startup recovery on the interrupted checkout and the expired session', () => {
    expect(server?.stdout()).toContain('[startup] Recovery: 1 cart(s) returned to OPEN, 1 expired session(s) deleted');
  });

  it('listens only on the configured address', async () => {
    await expect(fetch(`http://[::1]:${String(server?.port)}/api/v1/health`)).rejects.toThrow();
  });
});

describe('frontend serving (§8.4)', () => {
  it('/ is index.html, not cached, with the exact security headers', async () => {
    const reply = await http('/', { headers: HTML });

    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-type')).toMatch(/^text\/html/);
    expect(reply.headers.get('cache-control')).toBe('no-store');
    expect(reply.text).toBe(readFileSync(join(clientOut, 'index.html'), 'utf8'));
    expectSecurityHeaders(reply);
    // The test's literal matches the server's constant, so a change to either is noticed.
    expect(CONTENT_SECURITY_POLICY).toBe(reply.headers.get('content-security-policy'));
  });

  it('/index.html requested directly is not cached either', async () => {
    const reply = await http('/index.html', { headers: HTML });

    expect(reply.status).toBe(200);
    expect(reply.headers.get('cache-control')).toBe('no-store');
    expect(reply.text).toBe(readFileSync(join(clientOut, 'index.html'), 'utf8'));
    expectSecurityHeaders(reply);
  });

  it('every built asset is served as built, cached immutable, with its type', async () => {
    const assets = filesUnder(clientOut).filter((f) => f.startsWith('assets/'));
    expect(assets.some((f) => f.endsWith('.js'))).toBe(true);
    expect(assets.some((f) => f.endsWith('.css'))).toBe(true);
    for (const asset of assets) {
      const reply = await http(`/${asset}`);
      expect(reply.status, asset).toBe(200);
      expect(reply.headers.get('cache-control'), asset).toBe('public, max-age=31536000, immutable');
      expect(reply.headers.get('content-type'), asset).toMatch(asset.endsWith('.js') ? /javascript/ : /^text\/css/);
      expect(reply.text, asset).toBe(readFileSync(join(clientOut, asset), 'utf8'));
      expectSecurityHeaders(reply);
    }
  });

  it('a missing asset is a 404, never index.html', async () => {
    const reply = await http('/assets/index-00000000.js', { headers: HTML });

    expect(reply.status).toBe(404);
    expect(reply.text).not.toContain('<div id="root">');
    expectSecurityHeaders(reply);
  });

  it.each(['/products/1', '/cart', '/checkout', '/orders', '/orders/1', '/orders/1/confirmation', '/login?next=%2Fcart'])(
    '%s returns index.html for a browser, and 404 for a non-HTML client',
    async (path) => {
      const page = await http(path, { headers: HTML });
      expect(page.status).toBe(200);
      expect(page.headers.get('cache-control')).toBe('no-store');
      expect(page.text).toBe(readFileSync(join(clientOut, 'index.html'), 'utf8'));
      expectSecurityHeaders(page);

      const other = await http(path, { headers: { Accept: 'application/json' } });
      expect(other.status).toBe(404);
      expect(other.text).not.toContain('<div id="root">');
    },
  );

  it('POST to a page path is a 404, never index.html', async () => {
    const reply = await http('/checkout', { method: 'POST', headers: HTML });

    expect(reply.status).toBe(404);
    expect(reply.text).not.toContain('<div id="root">');
  });

  it('an unknown /api path is a JSON 404, not cached', async () => {
    const reply = await http('/api/v1/no-such-endpoint', { headers: HTML });

    expect(reply.status).toBe(404);
    expect(reply.headers.get('content-type')).toMatch(/^application\/json/);
    expect(reply.headers.get('cache-control')).toBe('no-store');
    expect(JSON.parse(reply.text)).toEqual({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    expectSecurityHeaders(reply);
  });

  it('HEAD works for the page and for an asset', async () => {
    const page = await http('/', { method: 'HEAD', headers: HTML });
    expect(page.status).toBe(200);
    expect(page.text).toBe('');
    expect(page.headers.get('cache-control')).toBe('no-store');

    const asset = filesUnder(clientOut).find((f) => f.endsWith('.js')) ?? '';
    const head = await http(`/${asset}`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });
});

describe('customer journey against the compiled API', () => {
  let alice = '';
  let ben = '';
  let stockBefore = 0;
  let order: { id: number; orderNumber: string } & Record<string, unknown>;

  const register = async (name: string): Promise<string> => {
    const password = randomBytes(12).toString('hex');
    secrets.push(password);
    const reply = await api('POST', '/auth/register', {
      firstName: name,
      lastName: 'Smoke',
      email: `${name.toLowerCase()}-${randomBytes(4).toString('hex')}@shoplite.test`,
      password,
    });
    expect(reply.status).toBe(201);
    return sessionCookie(reply);
  };

  const stockOf = async (productId: number): Promise<number> =>
    ((await api('GET', `/products/${String(productId)}`)).json as { product: { stock: number } }).product.stock;

  it('registration starts a session', async () => {
    alice = await register('Alice');
    const me = await api('GET', '/auth/me', undefined, alice);
    expect(me.status).toBe(200);
  });

  it('lists products and categories', async () => {
    const products = await api('GET', '/products');
    const categories = await api('GET', '/categories');

    expect(products.status).toBe(200);
    expect((products.json as { products: unknown[] }).products.length).toBeGreaterThan(0);
    expect(categories.status).toBe(200);
    stockBefore = await stockOf(1);
  });

  it('the cart accepts a quantity above stock; checkout refuses it with 409 INSUFFICIENT_STOCK', async () => {
    const add = await api('POST', '/cart/items', { productId: 1, quantity: Math.min(stockBefore + 1, 99) }, alice);
    expect(add.status).toBe(200);
    expect(stockBefore + 1).toBeLessThanOrEqual(99);

    const checkout = await api('POST', '/checkout', { ...SHIPPING, cardNumber: SUCCESS_CARD }, alice);
    expect(checkout.status).toBe(409);
    expect((checkout.json as { error: { code: string } }).error.code).toBe('INSUFFICIENT_STOCK');

    const itemId = (add.json as { cart: { items: { id: number }[] } }).cart.items[0]?.id ?? 0;
    const patch = await api('PATCH', `/cart/items/${String(itemId)}`, { quantity: 2 }, alice);
    expect(patch.status).toBe(200);
    expect((patch.json as { cart: { itemCount: number } }).cart.itemCount).toBe(2);
  });

  it('a declined card: 402, and the cart and stock are unchanged', async () => {
    const reply = await api('POST', '/checkout', { ...SHIPPING, cardNumber: DECLINED_CARD }, alice);

    expect(reply.status).toBe(402);
    expect(reply.json).toEqual({ error: { code: 'PAYMENT_DECLINED', message: 'The payment was declined.' } });
    const cart = (await api('GET', '/cart', undefined, alice)).json as { cart: { itemCount: number } };
    expect(cart.cart.itemCount).toBe(2);
    expect(await stockOf(1)).toBe(stockBefore);
  });

  it.each([
    ['an unsupported card', { ...SHIPPING, cardNumber: UNSUPPORTED_CARD }, 'cardNumber: This card number is not supported.'],
    ['a blank name', { ...SHIPPING, fullName: '   ', cardNumber: SUCCESS_CARD }, 'fullName: Full name is required.'],
  ])('%s gets the exact §4.4 message', async (_label, body, message) => {
    const reply = await api('POST', '/checkout', body, alice);

    expect(reply.status).toBe(400);
    expect(reply.json).toEqual({ error: { code: 'VALIDATION_ERROR', message } });
  });

  it('a successful checkout: 201 with an SL- order, an empty next cart and decremented stock', async () => {
    const reply = await api('POST', '/checkout', { ...SHIPPING, cardNumber: SUCCESS_CARD }, alice);

    expect(reply.status).toBe(201);
    order = (reply.json as { order: typeof order }).order;
    expect(order.orderNumber).toMatch(/^SL-\d{6}$/);
    expect(order).toMatchObject({ status: 'CONFIRMED', cardLast4: '1111', shipping: SHIPPING });
    const cart = (await api('GET', '/cart', undefined, alice)).json as { cart: { itemCount: number } };
    expect(cart.cart.itemCount).toBe(0);
    expect(await stockOf(1)).toBe(stockBefore - 2);
  });

  it('the order is first in the history and its details match the checkout response', async () => {
    const history = (await api('GET', '/orders', undefined, alice)).json as { orders: { id: number }[] };
    expect(history.orders[0]?.id).toBe(order.id);

    const details = await api('GET', `/orders/${String(order.id)}`, undefined, alice);
    expect(details.status).toBe(200);
    expect((details.json as { order: unknown }).order).toEqual(order);
  });

  it('another customer gets the same 404 for that order, the seeded order and a missing one', async () => {
    ben = await register('Ben');
    const notFound = await api('GET', '/orders/999999', undefined, ben);
    expect(notFound.status).toBe(404);

    for (const id of [order.id, 1]) {
      const reply = await api('GET', `/orders/${String(id)}`, undefined, ben);
      expect(reply.status).toBe(404);
      expect(reply.text).toBe(notFound.text);
    }
    expect(((await api('GET', '/orders', undefined, ben)).json as { orders: unknown[] }).orders).toEqual([]);
  });

  it('after logout the session no longer works', async () => {
    expect((await api('POST', '/auth/logout', undefined, alice)).status).toBe(204);
    expect((await api('GET', '/cart', undefined, alice)).status).toBe(401);
  });
});

describe('shutdown and afterwards', () => {
  it('SIGTERM shuts the server down gracefully: exit code 0, not killed by a signal', async () => {
    exit = await server?.stopGracefully(15_000);

    expect(exit).toEqual({ code: 0, signal: null });
    const out = server?.stdout() ?? '';
    expect(out).toContain('[shutdown] SIGTERM received, closing server');
    expect(out).toContain('[shutdown] Server closed');
    expect(out).not.toContain('Timed out waiting for connections to close');
    // Longer than the server's own 10 s forced exit, so a hung shutdown is seen as such.
  }, 20_000);

  it('nothing sensitive reached stdout or stderr, and nothing was logged as an error', () => {
    const stdout = server?.stdout() ?? '';
    const stderr = server?.stderr() ?? '';
    expect(secrets.length).toBeGreaterThanOrEqual(7);
    for (const secret of secrets) {
      // Booleans only: a failure must not print the secret itself.
      expect(stdout.includes(secret)).toBe(false);
      expect(stderr.includes(secret)).toBe(false);
    }
    expect(stdout).not.toMatch(/^\s+at /m);
    expect(stderr).toBe('');
  });

  it('recovery really changed the run database: the cart is OPEN and the expired session is gone', () => {
    const db = new DatabaseSync(runDbPath, { readOnly: true });
    try {
      const statuses = db.prepare('SELECT status FROM carts WHERE customer_id = ?').all(SEED_CUSTOMER_A_ID);
      expect(statuses).toEqual([{ status: 'OPEN' }]);
      const stale = db.prepare('SELECT count(*) AS n FROM sessions WHERE token_hash = ?').get(STALE_SESSION_HASH);
      expect(stale).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });

  it('the baseline snapshot is byte-for-byte unchanged', () => {
    expect(sha256(snapshotPath)).toBe(snapshotHashBefore);
  });
});
