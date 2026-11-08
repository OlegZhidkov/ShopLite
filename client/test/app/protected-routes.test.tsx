import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALICE, createFakeServer, UNAUTHENTICATED } from '../helpers/fake-server.ts';
import { renderApp } from '../helpers/render-app.tsx';

/** Protected routes and history (Build Specification §3.6.1–§3.6.3). */

const PROTECTED = [
  ['/cart', 'Shopping cart'],
  ['/checkout', 'Checkout'],
  ['/orders', 'Order history'],
  ['/orders/7', 'Order details'],
  ['/orders/7/confirmation', 'Order confirmation'],
] as const;

describe('anonymous visitors', () => {
  it.each(PROTECTED)('%s redirects to login with next, replacing the history entry', async (path) => {
    const app = renderApp(path);

    await waitFor(() => {
      expect(app.location()).toBe(`/login?next=${encodeURIComponent(path)}`);
    });
    expect(app.navigations).toEqual([{ action: 'REPLACE', pathname: '/login', search: `?next=${encodeURIComponent(path)}` }]);
    // Router state updates before React renders the new page (a transition).
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeInTheDocument();
  });

  it('keeps the query string in next', async () => {
    const app = renderApp('/orders?page=2&sort=new');

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Forders%3Fpage%3D2%26sort%3Dnew');
    });
  });

  it('never renders protected content while the session check is pending', async () => {
    const server = createFakeServer();
    const me = server.defer('GET', '/auth/me');
    const app = renderApp('/cart', { server });
    await me.received;

    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    expect(screen.queryByRole('heading', { name: 'Shopping cart' })).not.toBeInTheDocument();

    me.respond(UNAUTHENTICATED);
    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Fcart');
    });
    expect(screen.queryByRole('heading', { name: 'Shopping cart' })).not.toBeInTheDocument();
  });

  it('Back after a redirect returns to the page before, not into a redirect loop', async () => {
    const app = renderApp('/');
    await within(screen.getByRole('banner')).findByRole('link', { name: 'Log in' });

    await app.user.click(screen.getByRole('link', { name: 'Cart' }));
    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Fcart');
    });
    expect(app.navigations.map((n) => n.action)).toEqual(['PUSH', 'REPLACE']);

    await app.router.navigate(-1);
    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Products' })).toBeInTheDocument();
  });
});

describe('authenticated customers', () => {
  it.each(PROTECTED)('%s renders the page', async (path, heading) => {
    const server = createFakeServer();
    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
    const app = renderApp(path, { server });

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(app.location()).toBe(path);
  });
});
