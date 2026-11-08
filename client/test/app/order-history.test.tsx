import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR_MESSAGE } from '../../src/api/client.ts';
import type { OrderSummary } from '../../src/api/types.ts';
import { ALICE, createFakeServer, errorBody, order, orderSummary, UNAUTHENTICATED, type FakeServer } from '../helpers/fake-server.ts';
import { renderApp } from '../helpers/render-app.tsx';

/** Order history (Build Specification §3.5, §3.6.1, §4.3): GET /orders, shown exactly as received. */

function historyServer(orders: OrderSummary[]): FakeServer {
  const server = createFakeServer();
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  server.on('GET', '/orders', { status: 200, body: { orders } });
  return server;
}

const table = () => screen.findByRole('table', { name: 'Your orders' });

async function rows(): Promise<HTMLElement[]> {
  // The first row is the header.
  return within(await table()).getAllByRole('row').slice(1);
}

describe('order history', () => {
  it('has the page heading and title', async () => {
    renderApp('/orders', { server: historyServer([orderSummary(1)]) });

    expect(await screen.findByRole('heading', { level: 1, name: 'Order history' })).toBeInTheDocument();
    expect(document.title).toBe('Order history – ShopLite');
  });

  it('shows the orders in exactly the order the API returns, with no client-side sorting', async () => {
    // Deliberately not newest first, and not by ID: the client must not reorder.
    const orders = [
      orderSummary(5, { createdAt: '2026-01-01T09:00:00.000Z' }),
      orderSummary(12, { createdAt: '2026-06-01T09:00:00.000Z' }),
      orderSummary(3, { createdAt: '2026-03-01T09:00:00.000Z' }),
    ];
    renderApp('/orders', { server: historyServer(orders) });

    const numbers = (await rows()).map((r) => within(r).getByRole('link').textContent);
    expect(numbers).toEqual(['SL-000005', 'SL-000012', 'SL-000003']);
  });

  it('shows each value as received: number, UTC date, status, item count and total', async () => {
    // itemCount and totalCents are not derivable from anything else on the page.
    const odd = orderSummary(77, {
      orderNumber: 'SL-424242',
      status: 'CONFIRMED',
      totalCents: 98765,
      itemCount: 13,
      createdAt: '2026-12-31T23:59:00.000Z',
    });
    renderApp('/orders', { server: historyServer([odd]) });

    const [row] = await rows();
    if (row === undefined) {
      throw new Error('no order row');
    }
    expect(within(row).getByRole('link', { name: 'SL-424242' })).toHaveAttribute('href', '/orders/77');
    const time = within(row).getByText('December 31, 2026, 23:59 UTC');
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveAttribute('datetime', '2026-12-31T23:59:00.000Z');
    expect(row).toHaveTextContent('Confirmed');
    expect(row).toHaveTextContent('13 items');
    expect(row).toHaveTextContent('$987.65');
  });

  it.each([
    ['CONFIRMED', 'Confirmed'],
    ['PENDING', 'Pending'],
    ['CANCELLED', 'Cancelled'],
    ['ON_HOLD', 'ON_HOLD'],
  ])('status %s is shown as %s (an unknown status as received)', async (status, label) => {
    renderApp('/orders', { server: historyServer([orderSummary(1, { status } as Partial<OrderSummary>)]) });

    const [row] = await rows();
    expect(row).toHaveTextContent(label);
  });

  it('shows "1 item" for a single item', async () => {
    renderApp('/orders', { server: historyServer([orderSummary(1, { itemCount: 1 })]) });

    const [row] = await rows();
    expect(row).toHaveTextContent('1 item');
    expect(row).not.toHaveTextContent('1 items');
  });

  it('an order link opens its details with a history entry', async () => {
    const server = historyServer([orderSummary(8)]);
    server.on('GET', '/orders/8', { status: 200, body: { order: order(8) } });
    const app = renderApp('/orders', { server });

    await app.user.click(await screen.findByRole('link', { name: 'SL-000008' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Order SL-000008' })).toBeInTheDocument();
    expect(app.navigations).toEqual([{ action: 'PUSH', pathname: '/orders/8', search: '' }]);
  });

  it('no orders: says so, with a link to the catalogue', async () => {
    renderApp('/orders', { server: historyServer([]) });

    expect(await screen.findByText('You haven’t placed any orders yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue shopping' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('ignores the query string: there is no pagination', async () => {
    const app = renderApp('/orders?page=2', { server: historyServer([orderSummary(1)]) });

    expect(await rows()).toHaveLength(1);
    expect(app.server.requests.filter((r) => r.path === '/api/v1/orders').map((r) => r.rawUrl)).toEqual(['/api/v1/orders']);
  });

  it('a load failure shows the generic message without details, and Retry loads the list', async () => {
    const server = historyServer([]);
    server.on('GET', '/orders', { status: 500, body: errorBody('INTERNAL_ERROR', 'SQLITE_BUSY /srv/db') });
    const app = renderApp('/orders', { server });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(document.body.textContent).not.toMatch(/SQLITE|srv/);

    server.on('GET', '/orders', { status: 200, body: { orders: [orderSummary(4)] } });
    await app.user.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await rows()).toHaveLength(1);
  });

  it('401: redirects to login with next=/orders', async () => {
    const server = historyServer([]);
    server.on('GET', '/orders', UNAUTHENTICATED);
    const app = renderApp('/orders', { server });

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Forders');
    });
  });

  it('makes no cart requests beyond the header count', async () => {
    const app = renderApp('/orders', { server: historyServer([orderSummary(1)]) });
    await rows();

    expect(app.server.requests.filter((r) => r.path.startsWith('/api/v1/cart') && r.method !== 'GET')).toEqual([]);
    expect(app.server.count('GET', '/cart')).toBe(1);
  });
});
