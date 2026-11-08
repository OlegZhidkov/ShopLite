import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALICE, cartWith, createFakeServer, UNAUTHENTICATED } from '../helpers/fake-server.ts';
import { harnessRoutes } from '../helpers/harness.tsx';
import { renderApp } from '../helpers/render-app.tsx';

/** 401 from protected API requests (Build Specification §3.6.2). */

function signedInServer() {
  const server = createFakeServer();
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  server.on('GET', '/cart', { status: 200, body: cartWith(3) });
  return server;
}

const banner = () => screen.getByRole('banner');

describe('global unauthorized handling', () => {
  it('an expired session on a protected page clears the state and redirects with next', async () => {
    const server = signedInServer();
    server.on('GET', '/cart', UNAUTHENTICATED);
    const app = renderApp('/orders?page=2', { server });

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Forders%3Fpage%3D2');
    });
    expect(within(banner()).getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(within(banner()).queryByText(/Signed in as/)).not.toBeInTheDocument();
    expect(within(banner()).getByRole('link', { name: 'Cart' })).toBeInTheDocument();
  });

  it('simultaneous 401s cause exactly one redirect, which replaces the entry', async () => {
    const server = signedInServer();
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await screen.findByText('Status: authenticated');
    await screen.findByRole('link', { name: 'Cart, 3 items' });

    server.on('GET', '/cart', UNAUTHENTICATED);
    await app.user.click(screen.getByRole('button', { name: 'Three protected requests' }));

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Ftest-harness');
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.navigations).toEqual([{ action: 'REPLACE', pathname: '/login', search: '?next=%2Ftest-harness' }]);
  });

  it('a 401 on a protected page produces one navigation, not one from the handler and one from the route guard', async () => {
    const server = signedInServer();
    const cart = server.defer('GET', '/cart');
    const app = renderApp('/cart', { server });
    await cart.received;
    expect(await screen.findByRole('heading', { name: 'Shopping cart' })).toBeInTheDocument();

    cart.respond(UNAUTHENTICATED);
    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Fcart');
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.navigations).toHaveLength(1);
    expect(app.navigations[0]?.action).toBe('REPLACE');
  });

  it('a signed-in visitor on /login is sent away; a later 401 brings them back once', async () => {
    const server = signedInServer();
    const cart = server.defer('GET', '/cart');
    const app = renderApp('/login', { server });
    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    await cart.received;

    cart.respond(UNAUTHENTICATED);
    await waitFor(() => {
      expect(app.location()).toBe('/login');
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.navigations).toEqual([
      { action: 'REPLACE', pathname: '/', search: '' },
      { action: 'REPLACE', pathname: '/login', search: '' },
    ]);
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });

  it('a 401 arriving just after leaving a protected page uses the page the visitor is now on', async () => {
    const server = signedInServer();
    const cart = server.defer('GET', '/cart');
    const app = renderApp('/orders', { server });
    await screen.findByRole('heading', { name: 'Order history' });
    await cart.received;

    // Navigate and deliver the 401 in the same tick, before React renders '/'.
    void app.router.navigate('/?search=mug');
    cart.respond(UNAUTHENTICATED);

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2F%3Fsearch%3Dmug');
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.navigations).toEqual([
      { action: 'PUSH', pathname: '/', search: '?search=mug' },
      { action: 'REPLACE', pathname: '/login', search: '?next=%2F%3Fsearch%3Dmug' },
    ]);
  });

  it('ignores 401s once the visitor is already anonymous', async () => {
    const app = renderApp('/test-harness', { extraRoutes: harnessRoutes });
    await screen.findByText('Status: anonymous');

    app.server.on('GET', '/cart', UNAUTHENTICATED);
    await app.user.click(screen.getByRole('button', { name: 'Three protected requests' }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(app.location()).toBe('/test-harness');
    expect(app.navigations).toEqual([]);
  });
});
