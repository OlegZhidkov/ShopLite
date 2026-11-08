import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALICE, createFakeServer, errorBody, product, UNAUTHENTICATED } from '../helpers/fake-server.ts';
import { harnessRoutes } from '../helpers/harness.tsx';
import { renderApp } from '../helpers/render-app.tsx';

/** Startup authentication state (Build Specification §3.6.2). */

function signedInServer() {
  const server = createFakeServer();
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  return server;
}

const banner = () => screen.getByRole('banner');

describe('startup', () => {
  it('calls GET /auth/me exactly once, even across navigation', async () => {
    const app = renderApp('/', { server: signedInServer() });

    expect(await within(banner()).findByText('Signed in as Alice')).toBeInTheDocument();
    await app.user.click(screen.getByRole('link', { name: 'Orders' }));
    await app.user.click(screen.getByRole('link', { name: 'Catalogue' }));

    expect(app.server.count('GET', '/auth/me')).toBe(1);
  });

  it('shows neither account links nor a name while the check is pending', async () => {
    const server = createFakeServer();
    const me = server.defer('GET', '/auth/me');
    renderApp('/', { server });
    await me.received;

    expect(within(banner()).queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(within(banner()).queryByText(/Signed in as/)).not.toBeInTheDocument();

    me.respond({ status: 200, body: { customer: ALICE } });
    expect(await within(banner()).findByText('Signed in as Alice')).toBeInTheDocument();
  });

  it('a 401 makes the visitor anonymous without redirecting a public page', async () => {
    const server = createFakeServer();
    server.on('GET', '/products/1', { status: 200, body: { product: product(1, { name: 'Wireless Mouse' }) } });
    const app = renderApp('/products/1?ref=home', { server });

    expect(await within(banner()).findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(within(banner()).getByRole('link', { name: 'Register' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Wireless Mouse' })).toBeInTheDocument();
    expect(app.location()).toBe('/products/1?ref=home');
    expect(app.navigations).toEqual([]);
  });

  it('works under StrictMode: one effective check, correct final state', async () => {
    const app = renderApp('/', { server: signedInServer(), strict: true });

    expect(await within(banner()).findByText('Signed in as Alice')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Cart, 0 items' })).toBeInTheDocument();
    // Development double-invocation may start a second request; the first is cancelled.
    expect(app.server.count('GET', '/auth/me')).toBeLessThanOrEqual(2);
  });

  it('a stale startup 401 does not sign out a customer who logged in meanwhile', async () => {
    const server = createFakeServer();
    const me = server.defer('GET', '/auth/me');
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await me.received;

    await app.user.click(screen.getByRole('button', { name: 'Log in via context' }));
    expect(await within(banner()).findByText('Signed in as Alice')).toBeInTheDocument();

    me.respond(UNAUTHENTICATED);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(banner()).getByText('Signed in as Alice')).toBeInTheDocument();
    expect(screen.getByText('Status: authenticated')).toBeInTheDocument();
  });
});

describe('store unavailable', () => {
  it.each([
    ['a 500', { status: 500, body: errorBody('INTERNAL_ERROR', 'SQLITE_BUSY /srv/db') }],
    ['a 503 with an HTML body', { status: 503, raw: '<h1>down</h1>', contentType: 'text/html' }],
  ])('%s from /auth/me shows the unavailable message instead of the page', async (_label, response) => {
    const server = createFakeServer();
    server.on('GET', '/auth/me', response);
    renderApp('/', { server });

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('heading', { name: 'ShopLite is unavailable' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Products' })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/SQLITE|srv|down/);
  });

  it('a network failure shows the unavailable message', async () => {
    const server = createFakeServer();
    server.on('GET', '/auth/me', () => Promise.reject(new TypeError('Failed to fetch')));
    renderApp('/', { server });

    expect(await screen.findByRole('heading', { name: 'ShopLite is unavailable' })).toBeInTheDocument();
  });

  it('Retry checks the session again and then shows the page', async () => {
    const server = createFakeServer();
    server.on('GET', '/auth/me', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') });
    const app = renderApp('/', { server });
    await screen.findByRole('heading', { name: 'ShopLite is unavailable' });

    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
    await app.user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Products' })).toBeInTheDocument();
    expect(within(banner()).getByText('Signed in as Alice')).toBeInTheDocument();
    await waitFor(() => {
      expect(app.server.count('GET', '/auth/me')).toBe(2);
    });
  });
});
