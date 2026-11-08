import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR_MESSAGE, NETWORK_ERROR_MESSAGE } from '../../src/api/client.ts';
import { ALICE, cartWith, createFakeServer, errorBody, UNAUTHENTICATED } from '../helpers/fake-server.ts';
import { renderApp } from '../helpers/render-app.tsx';

/** Logout from the header (Build Specification §3.6.2). */

function signedInServer() {
  const server = createFakeServer();
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  server.on('GET', '/cart', { status: 200, body: cartWith(3) });
  return server;
}

const banner = () => screen.getByRole('banner');

describe('logout', () => {
  it.each([
    ['204', { status: 204 }],
    ['401 (session already ended)', UNAUTHENTICATED],
  ])('%s clears the state and navigates to the catalogue', async (_label, response) => {
    const server = signedInServer();
    server.on('POST', '/auth/logout', response);
    const app = renderApp('/orders', { server });
    await screen.findByRole('link', { name: 'Cart, 3 items' });

    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));

    expect(await within(banner()).findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    expect(app.navigations.at(-1)).toEqual({ action: 'PUSH', pathname: '/', search: '' });
    expect(within(banner()).getByRole('link', { name: 'Cart' })).toHaveTextContent(/^Cart$/);
    expect(server.count('POST', '/auth/logout')).toBe(1);
  });

  it.each([
    ['a 500', { status: 500, body: errorBody('INTERNAL_ERROR', 'session table locked /srv/db') }, GENERIC_ERROR_MESSAGE],
    ['a 503 HTML page', { status: 503, raw: '<p>down</p>', contentType: 'text/html' }, GENERIC_ERROR_MESSAGE],
  ])('%s keeps the customer signed in and shows a safe error', async (_label, response, message) => {
    const server = signedInServer();
    server.on('POST', '/auth/logout', response);
    const app = renderApp('/orders', { server });
    await screen.findByText('Signed in as Alice');

    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));

    const alert = await within(banner()).findByRole('alert');
    expect(alert).toHaveTextContent(`Could not log out. ${message}`);
    expect(alert.textContent).not.toMatch(/srv|locked|down/);
    expect(within(banner()).getByText('Signed in as Alice')).toBeInTheDocument();
    expect(within(banner()).getByRole('button', { name: 'Log out' })).toBeEnabled();
    expect(app.location()).toBe('/orders');
  });

  it('a network failure keeps the customer signed in and says so', async () => {
    const server = signedInServer();
    server.on('POST', '/auth/logout', () => Promise.reject(new TypeError('Failed to fetch')));
    const app = renderApp('/', { server });
    await screen.findByText('Signed in as Alice');

    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));

    expect(await within(banner()).findByRole('alert')).toHaveTextContent(`Could not log out. ${NETWORK_ERROR_MESSAGE}`);
    expect(within(banner()).getByText('Signed in as Alice')).toBeInTheDocument();
  });

  it('the button is disabled while logout is in progress', async () => {
    const server = signedInServer();
    const logout = server.defer('POST', '/auth/logout');
    const app = renderApp('/', { server });
    await screen.findByText('Signed in as Alice');

    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await logout.received;
    expect(within(banner()).getByRole('button', { name: 'Log out' })).toBeDisabled();

    logout.respond({ status: 204 });
    expect(await within(banner()).findByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });

  it('a successful retry after a failure clears the error', async () => {
    const server = signedInServer();
    server.on('POST', '/auth/logout', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') });
    const app = renderApp('/', { server });
    await screen.findByText('Signed in as Alice');
    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await within(banner()).findByRole('alert');

    server.on('POST', '/auth/logout', { status: 204 });
    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));

    expect(await within(banner()).findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(within(banner()).queryByRole('alert')).not.toBeInTheDocument();
  });
});
