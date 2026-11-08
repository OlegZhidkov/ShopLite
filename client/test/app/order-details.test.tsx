import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR_MESSAGE } from '../../src/api/client.ts';
import type { Order } from '../../src/api/types.ts';
import { ALICE, createFakeServer, errorBody, order, UNAUTHENTICATED, type FakeServer } from '../helpers/fake-server.ts';
import { renderApp } from '../helpers/render-app.tsx';

/** Order details (Build Specification §3.5, §3.6.1, §4.2): everything shown comes from GET /orders/:id. */

function detailsServer(id: string, body: Order | null): FakeServer {
  const server = createFakeServer();
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  if (body !== null) {
    server.on('GET', `/orders/${id}`, { status: 200, body: { order: body } });
  }
  return server;
}

const NOT_FOUND = errorBody('NOT_FOUND', 'Resource not found.');

describe('order details', () => {
  it('takes its heading and title from the order number', async () => {
    renderApp('/orders/42', { server: detailsServer('42', order(42, { orderNumber: 'SL-900042' })) });

    expect(await screen.findByRole('heading', { level: 1, name: 'Order SL-900042' })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe('Order SL-900042 – ShopLite');
    });
  });

  it('shows the order number, status, date, items, total, shipping address and card ending', async () => {
    renderApp('/orders/42', { server: detailsServer('42', order(42)) });
    await screen.findByRole('heading', { level: 1, name: 'Order SL-000042' });

    const details = screen.getByRole('region', { name: 'Order details' });
    expect(details).toHaveTextContent('Order numberSL-000042');
    expect(details).toHaveTextContent('StatusConfirmed');
    expect(details).toHaveTextContent('PaymentCard ending in 7319');
    expect(within(details).getByText('March 4, 2026, 17:05 UTC')).toHaveAttribute('datetime', '2026-03-04T17:05:00.000Z');

    const items = screen.getByRole('table', { name: 'Items in this order' });
    const lamp = within(items).getByRole('row', { name: /Desk Lamp/ });
    expect(lamp).toHaveTextContent('$15.00');
    expect(lamp).toHaveTextContent('$30.00');
    expect(screen.getByText('Total: $43.21')).toBeInTheDocument();

    const shipping = screen.getByRole('region', { name: 'Shipping address' });
    expect(within(shipping).getByText('Robin Quill')).toBeInTheDocument();
    expect(within(shipping).getByText('Bramble BR4 2QQ')).toBeInTheDocument();
    expect(within(shipping).getByText('Ireland')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'Back to your orders' })).toHaveAttribute('href', '/orders');
  });

  it('shows the purchase-time snapshot: item names are plain text, never links to the current product', async () => {
    // A product that has since been renamed, repriced or hidden: only the order's values are shown.
    const snapshot = order(1, {
      items: [{ id: 1, productId: 5, productName: 'Old Mug Name', unitPriceCents: 999, quantity: 2, lineTotalCents: 1998 }],
      totalCents: 1998,
    });
    renderApp('/orders/1', { server: detailsServer('1', snapshot) });

    const items = await screen.findByRole('table', { name: 'Items in this order' });
    const row = within(items).getByRole('row', { name: /Old Mug Name/ });
    expect(row).toHaveTextContent('$9.99');
    expect(within(items).queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Old Mug Name' })).not.toBeInTheDocument();
    expect(screen.getByText('Total: $19.98')).toBeInTheDocument();
  });

  it('never consults the catalogue', async () => {
    const app = renderApp('/orders/1', { server: detailsServer('1', order(1)) });
    await screen.findByRole('table', { name: 'Items in this order' });

    expect(app.server.requests.filter((r) => r.path.startsWith('/api/v1/products'))).toEqual([]);
  });

  it('shows whatever the API returns, including an unknown status and country, without computing anything', async () => {
    const odd = order(7, {
      orderNumber: 'SL-123456',
      status: 'ON_HOLD' as Order['status'],
      totalCents: 1,
      createdAt: '2026-12-31T23:59:00.000Z',
      cardLast4: '0002',
      shipping: { fullName: 'Kit Marlow', address: '1 Quay', city: 'Porth', postalCode: '99', country: 'XX' },
      items: [{ id: 1, productId: 2, productName: 'Odd Widget', unitPriceCents: 333, quantity: 4, lineTotalCents: 5 }],
    });
    renderApp('/orders/7', { server: detailsServer('7', odd) });
    await screen.findByRole('heading', { level: 1, name: 'Order SL-123456' });

    const details = screen.getByRole('region', { name: 'Order details' });
    expect(details).toHaveTextContent('StatusON_HOLD');
    expect(details).toHaveTextContent('Card ending in 0002');
    expect(details).toHaveTextContent('December 31, 2026, 23:59 UTC');
    const row = within(screen.getByRole('table', { name: 'Items in this order' })).getByRole('row', { name: /Odd Widget/ });
    expect(row).toHaveTextContent('$3.33');
    expect(row).toHaveTextContent('$0.05');
    expect(screen.getByText('Total: $0.01')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Shipping address' })).getByText('XX')).toBeInTheDocument();
  });

  it.each([
    ['a missing order', NOT_FOUND],
    // The server answers another customer's order exactly like a missing one (§3.5).
    ['another customer’s order', NOT_FOUND],
  ])('404 for %s: Order not found, revealing nothing else', async (_label, body) => {
    const server = detailsServer('-', null);
    server.on('GET', '/orders/1', { status: 404, body });
    renderApp('/orders/1', { server });

    expect(await screen.findByRole('heading', { level: 1, name: 'Order not found' })).toBeInTheDocument();
    expect(screen.getByText('We couldn’t find this order.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View your orders' })).toHaveAttribute('href', '/orders');
    expect(document.title).toBe('Order not found – ShopLite');
    expect(document.body.textContent).not.toMatch(/another|customer|belongs|Resource/i);
  });

  it('a 404 message from the API is never shown, whatever it says', async () => {
    const server = detailsServer('-', null);
    server.on('GET', '/orders/1', { status: 404, body: errorBody('NOT_FOUND', 'Order 1 belongs to customer 3') });
    renderApp('/orders/1', { server });

    expect(await screen.findByRole('heading', { level: 1, name: 'Order not found' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/belongs|customer 3/);
  });

  it.each([
    ['/orders/abc', '/api/v1/orders/abc'],
    ['/orders/a%252Fb', '/api/v1/orders/a%2Fb'],
    ['/orders/1%3Fx%3D1', '/api/v1/orders/1%3Fx%3D1'],
    ['/orders/..%2Fcart', '/api/v1/orders/%2E%2E%2Fcart'],
  ])('%s requests %s, encoded exactly once', async (url, apiPath) => {
    const app = renderApp(url, { server: detailsServer('-', null) });

    expect(await screen.findByRole('heading', { level: 1, name: 'Order not found' })).toBeInTheDocument();
    expect(app.server.requests.filter((r) => r.rawUrl.startsWith('/api/v1/orders/')).map((r) => r.rawUrl)).toEqual([apiPath]);
  });

  it.each(['/orders/%2E%2E', '/orders/.'])('%s never requests a dot segment', async (url) => {
    const app = renderApp(url, { server: detailsServer('-', null) });

    expect(await screen.findByRole('heading', { level: 1, name: /Order not found|Order history|Page not found/ })).toBeInTheDocument();
    expect(app.server.requests.filter((r) => r.path.startsWith('/api/v1/orders/') || r.path.endsWith('/api/v1/'))).toEqual([]);
  });

  it.each([
    ['success', { status: 200, body: { order: order(1, { orderNumber: 'SL-000001' }) } }],
    ['failure', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') }],
    ['404', { status: 404, body: NOT_FOUND }],
  ])('switching orders: a slow earlier %s never replaces the newer order', async (_label, late) => {
    const server = createFakeServer({ ignoreAbort: true });
    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
    server.on('GET', '/orders/2', { status: 200, body: { order: order(2, { orderNumber: 'SL-000002' }) } });
    const slow = server.defer('GET', '/orders/1');
    const app = renderApp('/orders/1', { server });
    await slow.received;

    await app.router.navigate('/orders/2');
    expect(await screen.findByRole('heading', { level: 1, name: 'Order SL-000002' })).toBeInTheDocument();

    slow.respond(late);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole('heading', { level: 1, name: 'Order SL-000002' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(document.title).toBe('Order SL-000002 – ShopLite');
  });

  it('shows Order details while loading', async () => {
    const server = detailsServer('-', null);
    const pending = server.defer('GET', '/orders/5');
    renderApp('/orders/5', { server });
    await pending.received;

    expect(screen.getByRole('status')).toHaveTextContent('Loading your order…');
    expect(screen.getByRole('heading', { level: 1, name: 'Order details' })).toBeInTheDocument();
    expect(document.title).toBe('Order details – ShopLite');
    pending.respond({ status: 200, body: { order: order(5) } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Order SL-000005' })).toBeInTheDocument();
  });

  it('a load failure shows the generic message, and Retry loads the order', async () => {
    const server = detailsServer('-', null);
    server.on('GET', '/orders/42', { status: 500, body: errorBody('INTERNAL_ERROR', 'SQLITE_BUSY /srv/db') });
    const app = renderApp('/orders/42', { server });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(screen.getByRole('heading', { level: 1, name: 'Order details' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/SQLITE|srv/);

    server.on('GET', '/orders/42', { status: 200, body: { order: order(42) } });
    await app.user.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Order SL-000042' })).toBeInTheDocument();
  });

  it('401: redirects to login with next', async () => {
    const server = detailsServer('-', null);
    server.on('GET', '/orders/42', UNAUTHENTICATED);
    const app = renderApp('/orders/42', { server });

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Forders%2F42');
    });
  });
});
