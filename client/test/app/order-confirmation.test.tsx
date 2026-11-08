import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR_MESSAGE } from '../../src/api/client.ts';
import type { Order } from '../../src/api/types.ts';
import { ALICE, createFakeServer, errorBody, order, UNAUTHENTICATED, type FakeServer } from '../helpers/fake-server.ts';
import { renderApp } from '../helpers/render-app.tsx';

/** Order confirmation (Build Specification §3.5, §3.6.1, §4.2): everything shown comes from GET /orders/:id. */

function orderServer(id: string, body: Order | null): FakeServer {
  const server = createFakeServer();
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  if (body !== null) {
    server.on('GET', `/orders/${id}`, { status: 200, body: { order: body } });
  }
  return server;
}

const heading = () => screen.findByRole('heading', { level: 1, name: 'Thank you for your order' });

describe('order confirmation', () => {
  it('loads the order from the API, so it works on a fresh page load', async () => {
    const app = renderApp('/orders/42/confirmation', { server: orderServer('42', order(42)) });

    expect(await heading()).toBeInTheDocument();
    expect(app.server.count('GET', '/orders/42')).toBe(1);
    expect(document.title).toBe('Order confirmation – ShopLite');
  });

  it('shows the order number, status, date, items, total, shipping address and card ending', async () => {
    renderApp('/orders/42/confirmation', { server: orderServer('42', order(42)) });
    await heading();

    const details = screen.getByRole('region', { name: 'Order details' });
    expect(details).toHaveTextContent('Order numberSL-000042');
    expect(details).toHaveTextContent('StatusConfirmed');
    expect(details).toHaveTextContent('PaymentCard ending in 7319');
    const time = within(details).getByText('March 4, 2026, 17:05 UTC');
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveAttribute('datetime', '2026-03-04T17:05:00.000Z');

    const items = screen.getByRole('table', { name: 'Items in this order' });
    const lamp = within(items).getByRole('row', { name: /Desk Lamp/ });
    expect(lamp).toHaveTextContent('$15.00');
    expect(lamp).toHaveTextContent('2');
    expect(lamp).toHaveTextContent('$30.00');
    expect(within(items).getByRole('row', { name: /Notebook/ })).toHaveTextContent('$13.21');
    expect(screen.getByText('Total: $43.21')).toBeInTheDocument();

    const shipping = screen.getByRole('region', { name: 'Shipping address' });
    expect(within(shipping).getByText('Robin Quill')).toBeInTheDocument();
    expect(within(shipping).getByText('9 Lantern Lane')).toBeInTheDocument();
    expect(within(shipping).getByText('Bramble BR4 2QQ')).toBeInTheDocument();
    expect(within(shipping).getByText('Ireland')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'View your orders' })).toHaveAttribute('href', '/orders');
    expect(screen.getByRole('link', { name: 'Continue shopping' })).toHaveAttribute('href', '/');
  });

  it('shows whatever the API returns: nothing is hard-coded or computed', async () => {
    const odd = order(7, {
      orderNumber: 'SL-123456',
      status: 'PENDING',
      totalCents: 1,
      createdAt: '2026-12-31T23:59:00.000Z',
      cardLast4: '0002',
      shipping: { fullName: 'Kit Marlow', address: '1 Quay', city: 'Porth', postalCode: '99', country: 'XX' },
      items: [{ id: 1, productId: 2, productName: 'Odd Widget', unitPriceCents: 333, quantity: 4, lineTotalCents: 5 }],
    });
    renderApp('/orders/7/confirmation', { server: orderServer('7', odd) });
    await heading();

    const details = screen.getByRole('region', { name: 'Order details' });
    expect(details).toHaveTextContent('SL-123456');
    expect(details).toHaveTextContent('StatusPending');
    expect(details).toHaveTextContent('Card ending in 0002');
    expect(details).not.toHaveTextContent('7319');
    expect(details).toHaveTextContent('December 31, 2026, 23:59 UTC');
    const row = within(screen.getByRole('table', { name: 'Items in this order' })).getByRole('row', { name: /Odd Widget/ });
    expect(row).toHaveTextContent('$3.33');
    expect(row).toHaveTextContent('$0.05');
    expect(screen.getByText('Total: $0.01')).toBeInTheDocument();
    const shipping = screen.getByRole('region', { name: 'Shipping address' });
    expect(within(shipping).getByText('Porth 99')).toBeInTheDocument();
    // An unknown country code is shown as received.
    expect(within(shipping).getByText('XX')).toBeInTheDocument();
  });

  it('404 (missing, or another customer’s order): Order not found', async () => {
    renderApp('/orders/99/confirmation', { server: orderServer('99', null) });

    expect(await screen.findByRole('heading', { level: 1, name: 'Order not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View your orders' })).toHaveAttribute('href', '/orders');
    expect(document.title).toBe('Order not found – ShopLite');
  });

  it.each([
    ['/orders/a%252Fb/confirmation', '/api/v1/orders/a%2Fb'],
    ['/orders/1%3Fx%3D1/confirmation', '/api/v1/orders/1%3Fx%3D1'],
    ['/orders/..%2Fcart/confirmation', '/api/v1/orders/%2E%2E%2Fcart'],
  ])('%s requests %s, encoded exactly once', async (url, apiPath) => {
    const app = renderApp(url, { server: orderServer('-', null) });

    expect(await screen.findByRole('heading', { level: 1, name: 'Order not found' })).toBeInTheDocument();
    expect(app.server.requests.filter((r) => r.rawUrl.startsWith('/api/v1/orders/')).map((r) => r.rawUrl)).toEqual([apiPath]);
  });

  it.each(['/orders/%2E%2E/confirmation', '/orders/./confirmation'])('%s never requests a dot segment', async (url) => {
    const app = renderApp(url, { server: orderServer('-', null) });

    expect(await screen.findByRole('heading', { level: 1, name: /Order not found|Page not found|Order history/ })).toBeInTheDocument();
    expect(app.server.requests.filter((r) => r.path.startsWith('/api/v1/orders'))).toEqual([]);
  });

  it('a load failure shows the generic message, and Retry loads the order', async () => {
    const server = orderServer('42', null);
    server.on('GET', '/orders/42', { status: 500, body: errorBody('INTERNAL_ERROR', 'SQLITE_BUSY /srv/db') });
    const app = renderApp('/orders/42/confirmation', { server });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(document.body.textContent).not.toMatch(/SQLITE|srv/);

    server.on('GET', '/orders/42', { status: 200, body: { order: order(42) } });
    await app.user.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await heading()).toBeInTheDocument();
  });

  it('401: redirects to login with next', async () => {
    const server = orderServer('42', null);
    server.on('GET', '/orders/42', UNAUTHENTICATED);
    const app = renderApp('/orders/42/confirmation', { server });

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Forders%2F42%2Fconfirmation');
    });
  });
});
