import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALICE, cartItem, cartWith, createFakeServer, errorBody } from '../helpers/fake-server.ts';
import { harnessRoutes } from '../helpers/harness.tsx';
import { renderApp } from '../helpers/render-app.tsx';

/** Header cart count (Build Specification §3.6.4): always Cart.itemCount. */

function signedInServer(options: { ignoreAbort?: boolean } = {}) {
  const server = createFakeServer(options);
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  return server;
}

const banner = () => screen.getByRole('banner');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('cart count', () => {
  it('shows itemCount from the API: lines of 2 and 3 show 5', async () => {
    const server = signedInServer();
    server.on('GET', '/cart', { status: 200, body: cartWith(5, [cartItem(1, 2), cartItem(2, 3)]) });
    renderApp('/', { server });

    const link = await within(banner()).findByRole('link', { name: 'Cart, 5 items' });
    expect(link).toHaveTextContent('Cart (5)');
  });

  it('uses itemCount, never a sum computed from the items', async () => {
    const server = signedInServer();
    // Deliberately inconsistent: the client must show the API's itemCount.
    server.on('GET', '/cart', { status: 200, body: cartWith(7, [cartItem(1, 2), cartItem(2, 3)]) });
    renderApp('/', { server });

    expect(await within(banner()).findByRole('link', { name: 'Cart, 7 items' })).toBeInTheDocument();
  });

  it('uses the singular for one item', async () => {
    const server = signedInServer();
    server.on('GET', '/cart', { status: 200, body: cartWith(1, [cartItem(1, 1)]) });
    renderApp('/', { server });

    expect(await within(banner()).findByRole('link', { name: 'Cart, 1 item' })).toHaveTextContent('Cart (1)');
  });

  it('anonymous visitors see no count and no cart request is made', async () => {
    const app = renderApp('/');

    await within(banner()).findByRole('link', { name: 'Log in' });
    expect(within(banner()).getByRole('link', { name: 'Cart' })).toHaveTextContent(/^Cart$/);
    expect(app.server.count('GET', '/cart')).toBe(0);
  });

  it('a stale /cart response after logout never restores the count', async () => {
    const server = signedInServer({ ignoreAbort: true });
    const cart = server.defer('GET', '/cart');
    server.on('POST', '/auth/logout', { status: 204 });
    const app = renderApp('/', { server });
    await cart.received;

    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await within(banner()).findByRole('link', { name: 'Log in' });

    cart.respond({ status: 200, body: cartWith(9) });
    await settle();
    expect(within(banner()).getByRole('link', { name: 'Cart' })).toHaveTextContent(/^Cart$/);
    expect(within(banner()).queryByText(/9/)).not.toBeInTheDocument();
  });

  it('a stale /cart response from an earlier session does not overwrite the new session’s count', async () => {
    const server = signedInServer({ ignoreAbort: true });
    const firstCart = server.defer('GET', '/cart');
    server.on('POST', '/auth/logout', { status: 204 });
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await firstCart.received;

    await app.user.click(screen.getByRole('button', { name: 'Log out via context' }));
    await screen.findByText('Status: anonymous');
    server.on('GET', '/cart', { status: 200, body: cartWith(2) });
    await app.user.click(screen.getByRole('button', { name: 'Log in via context' }));
    await within(banner()).findByRole('link', { name: 'Cart, 2 items' });

    firstCart.respond({ status: 200, body: cartWith(9) });
    await settle();
    expect(within(banner()).getByRole('link', { name: 'Cart, 2 items' })).toBeInTheDocument();
  });

  it('after logout and re-login, the old count is not shown while the new one loads', async () => {
    const server = signedInServer();
    server.on('GET', '/cart', { status: 200, body: cartWith(4) });
    server.on('POST', '/auth/logout', { status: 204 });
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await within(banner()).findByRole('link', { name: 'Cart, 4 items' });

    await app.user.click(screen.getByRole('button', { name: 'Log out via context' }));
    await screen.findByText('Status: anonymous');
    const secondCart = server.defer('GET', '/cart');
    await app.user.click(screen.getByRole('button', { name: 'Log in via context' }));
    await screen.findByText('Status: authenticated');
    await secondCart.received;

    expect(within(banner()).getByRole('link', { name: 'Cart' })).toHaveTextContent(/^Cart$/);

    secondCart.respond({ status: 200, body: cartWith(1) });
    expect(await within(banner()).findByRole('link', { name: 'Cart, 1 item' })).toBeInTheDocument();
  });

  it('a captured update from before logout is ignored after re-login', async () => {
    const server = signedInServer();
    server.on('GET', '/cart', { status: 200, body: cartWith(2) });
    server.on('POST', '/auth/logout', { status: 204 });
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await within(banner()).findByRole('link', { name: 'Cart, 2 items' });

    await app.user.click(screen.getByRole('button', { name: 'Capture' }));
    await app.user.click(screen.getByRole('button', { name: 'Log out via context' }));
    await screen.findByText('Status: anonymous');
    await app.user.click(screen.getByRole('button', { name: 'Log in via context' }));
    await within(banner()).findByRole('link', { name: 'Cart, 2 items' });

    await app.user.click(screen.getByRole('button', { name: 'Apply captured cart of 9' }));
    expect(within(banner()).getByRole('link', { name: 'Cart, 2 items' })).toBeInTheDocument();
  });

  it('a captured update in the same session sets the count from the returned cart', async () => {
    const server = signedInServer();
    server.on('GET', '/cart', { status: 200, body: cartWith(2) });
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await within(banner()).findByRole('link', { name: 'Cart, 2 items' });

    await app.user.click(screen.getByRole('button', { name: 'Capture' }));
    await app.user.click(screen.getByRole('button', { name: 'Apply captured cart of 9' }));

    expect(within(banner()).getByRole('link', { name: 'Cart, 9 items' })).toBeInTheDocument();
    expect(server.count('GET', '/cart')).toBe(1);
  });

  it.each([
    ['409 CHECKOUT_IN_PROGRESS', { status: 409, body: errorBody('CHECKOUT_IN_PROGRESS', 'Checkout in progress.') }],
    ['500', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') }],
  ])('a failed refresh (%s) keeps the last known count', async (_label, failure) => {
    const server = signedInServer();
    server.on('GET', '/cart', { status: 200, body: cartWith(4) });
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await within(banner()).findByRole('link', { name: 'Cart, 4 items' });

    server.on('GET', '/cart', failure);
    await app.user.click(screen.getByRole('button', { name: 'Refresh count' }));
    await waitFor(() => {
      expect(server.count('GET', '/cart')).toBe(2);
    });
    await settle();

    expect(within(banner()).getByRole('link', { name: 'Cart, 4 items' })).toBeInTheDocument();
  });

  it('a successful refresh updates the count', async () => {
    const server = signedInServer();
    server.on('GET', '/cart', { status: 200, body: cartWith(4) });
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await within(banner()).findByRole('link', { name: 'Cart, 4 items' });

    server.on('GET', '/cart', { status: 200, body: cartWith(6) });
    await app.user.click(screen.getByRole('button', { name: 'Refresh count' }));

    expect(await within(banner()).findByRole('link', { name: 'Cart, 6 items' })).toBeInTheDocument();
  });

  it('logging in loads the count', async () => {
    const server = createFakeServer();
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    server.on('GET', '/cart', { status: 200, body: cartWith(3) });
    const app = renderApp('/test-harness', { server, extraRoutes: harnessRoutes });
    await screen.findByText('Status: anonymous');

    await app.user.click(screen.getByRole('button', { name: 'Log in via context' }));

    expect(await within(banner()).findByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
  });
});
