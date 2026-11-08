import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR_MESSAGE, NETWORK_ERROR_MESSAGE } from '../../src/api/client.ts';
import type { Cart, CartItem } from '../../src/api/types.ts';
import { ALICE, cartItem, createFakeServer, errorBody, UNAUTHENTICATED, type FakeServer } from '../helpers/fake-server.ts';
import { renderApp, type RenderedApp } from '../helpers/render-app.tsx';

/** Shopping cart page (Build Specification §3.3, §3.6.4, §4.2). */

const IN_PROGRESS = 'This cart is being checked out and cannot be changed right now.';
const MISSING = 'This item is no longer in your cart.';

const MOUSE = cartItem(11, 2, { productId: 1, productName: 'Wireless Mouse', unitPriceCents: 2499, lineTotalCents: 4998, stock: 50 });
const MUG = cartItem(12, 3, { productId: 5, productName: 'Ceramic Coffee Mug', unitPriceCents: 1250, lineTotalCents: 3750, stock: 100 });

function cartOf(items: CartItem[], itemCount: number, totalCents: number): { cart: Cart } {
  return { cart: { id: 10, items, itemCount, totalCents } };
}

const TWO_LINES = cartOf([MOUSE, MUG], 5, 8748);

function cartServer(initial: { cart: Cart } = TWO_LINES): FakeServer {
  const server = createFakeServer();
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  server.on('GET', '/cart', { status: 200, body: initial });
  return server;
}

const banner = () => screen.getByRole('banner');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const table = () => screen.findByRole('table', { name: 'Items in your cart' });

async function row(name: string): Promise<HTMLElement> {
  const rows = within(await table()).getAllByRole('row');
  const match = rows.find((r) => within(r).queryByText(name) !== null);
  if (match === undefined) {
    throw new Error(`no row for ${name}`);
  }
  return match;
}

async function setQuantity(app: RenderedApp, product: string, value: string): Promise<void> {
  const input = await screen.findByRole('spinbutton', { name: `Quantity for ${product}` });
  await app.user.clear(input);
  if (value !== '') {
    await app.user.type(input, value);
  }
  await app.user.click(screen.getByRole('button', { name: `Update quantity for ${product}` }));
}

function mutations(server: FakeServer) {
  return server.requests.filter((r) => r.method === 'PATCH' || r.method === 'DELETE');
}

describe('viewing the cart', () => {
  it('shows each line, the item count and the total from the API', async () => {
    renderApp('/cart', { server: cartServer() });

    const mouse = await row('Wireless Mouse');
    expect(within(mouse).getByRole('link', { name: 'Wireless Mouse' })).toHaveAttribute('href', '/products/1');
    expect(mouse).toHaveTextContent('$24.99');
    expect(mouse).toHaveTextContent('$49.98');
    expect(within(mouse).getByRole('spinbutton', { name: 'Quantity for Wireless Mouse' })).toHaveValue(2);
    expect(screen.getByText('5 items')).toBeInTheDocument();
    expect(screen.getByText('Total: $87.48')).toBeInTheDocument();
    expect(within(banner()).getByRole('link', { name: 'Cart, 5 items' })).toBeInTheDocument();
  });

  it('shows the API numbers, never values computed in the client', async () => {
    // Deliberately inconsistent: line total, count and total do not add up.
    const odd = cartOf([{ ...MOUSE, lineTotalCents: 111 }], 9, 222);
    renderApp('/cart', { server: cartServer(odd) });

    const mouse = await row('Wireless Mouse');
    expect(mouse).toHaveTextContent('$1.11');
    expect(mouse).not.toHaveTextContent('$49.98');
    expect(screen.getByText('9 items')).toBeInTheDocument();
    expect(screen.getByText('Total: $2.22')).toBeInTheDocument();
  });

  it('uses the singular for one item', async () => {
    renderApp('/cart', { server: cartServer(cartOf([{ ...MOUSE, quantity: 1, lineTotalCents: 2499 }], 1, 2499)) });

    expect(await screen.findByText('1 item')).toBeInTheDocument();
  });

  it('an empty cart says so, links to the catalogue and offers no checkout', async () => {
    renderApp('/cart', { server: cartServer(cartOf([], 0, 0)) });

    expect(await screen.findByText('Your cart is empty.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue shopping' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Proceed to checkout' })).not.toBeInTheDocument();
  });

  it('shows a loading status first', async () => {
    const server = cartServer();
    const pending = server.defer('GET', '/cart');
    renderApp('/cart', { server });
    await pending.received;

    expect(screen.getByRole('status')).toHaveTextContent('Loading your cart');
    pending.respond({ status: 200, body: TWO_LINES });
    expect(await table()).toBeInTheDocument();
  });

  it.each([
    ['409 CHECKOUT_IN_PROGRESS', { status: 409, body: errorBody('CHECKOUT_IN_PROGRESS', IN_PROGRESS) }, IN_PROGRESS],
    ['500', { status: 500, body: errorBody('INTERNAL_ERROR', 'x /srv') }, GENERIC_ERROR_MESSAGE],
  ])('a %s on load shows the message with Retry', async (_label, failure, message) => {
    const server = cartServer();
    server.on('GET', '/cart', failure);
    const app = renderApp('/cart', { server });

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(document.body.textContent).not.toContain('/srv');

    server.on('GET', '/cart', { status: 200, body: TWO_LINES });
    await app.user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await table()).toBeInTheDocument();
  });

  it('a network failure on load shows the network message', async () => {
    const server = cartServer();
    server.on('GET', '/cart', () => Promise.reject(new TypeError('Failed to fetch')));
    renderApp('/cart', { server });

    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR_MESSAGE);
  });
});

describe('changing a quantity', () => {
  it('sends nothing until Update is pressed', async () => {
    const app = renderApp('/cart', { server: cartServer() });
    const input = await screen.findByRole('spinbutton', { name: 'Quantity for Wireless Mouse' });

    await app.user.clear(input);
    await app.user.type(input, '7');
    await settle();

    expect(mutations(app.server)).toHaveLength(0);
  });

  it('PATCHes the quantity, replaces the cart with the response and sets the header from it', async () => {
    const server = cartServer();
    server.on('PATCH', '/cart/items/11', {
      status: 200,
      body: cartOf([{ ...MOUSE, quantity: 4, lineTotalCents: 9996 }, MUG], 7, 13746),
    });
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', '4');

    expect(await screen.findByRole('status')).toHaveTextContent('Quantity updated.');
    expect(mutations(server).map((r) => [r.method, r.path, r.body])).toEqual([['PATCH', '/api/v1/cart/items/11', { quantity: 4 }]]);
    expect(await row('Wireless Mouse')).toHaveTextContent('$99.96');
    expect(screen.getByText('7 items')).toBeInTheDocument();
    expect(screen.getByText('Total: $137.46')).toBeInTheDocument();
    expect(within(banner()).getByRole('link', { name: 'Cart, 7 items' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Quantity for Wireless Mouse' })).toHaveValue(4);
  });

  it.each([
    ['empty', '', null],
    ['zero', '0', 0],
    ['too large', '100', 100],
  ])('sends an %s quantity as typed for the server to judge', async (_label, typed, sent) => {
    const server = cartServer();
    server.on('PATCH', '/cart/items/11', {
      status: 400,
      body: errorBody('VALIDATION_ERROR', 'quantity: Quantity must be a whole number from 1 to 99.'),
    });
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', typed);

    await waitFor(() => {
      expect(mutations(server)).toHaveLength(1);
    });
    expect(mutations(server)[0]?.body).toEqual({ quantity: sent });
  });

  it('a 400 is attached to that row’s quantity field, announced, and keeps the typed value', async () => {
    const server = cartServer();
    server.on('PATCH', '/cart/items/11', {
      status: 400,
      body: errorBody('VALIDATION_ERROR', 'quantity: Quantity must be a whole number from 1 to 99.'),
    });
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', '100');

    const message = 'Quantity must be a whole number from 1 to 99.';
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    const input = screen.getByRole('spinbutton', { name: 'Quantity for Wireless Mouse' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(message);
    expect(input).toHaveValue(100);
    expect(screen.getByRole('spinbutton', { name: 'Quantity for Ceramic Coffee Mug' })).not.toHaveAttribute('aria-invalid');
    expect(within(banner()).getByRole('link', { name: 'Cart, 5 items' })).toBeInTheDocument();
  });

  it('shows the quantity the API returns, replacing an unsent edit in another row', async () => {
    const server = cartServer();
    // The server's cart changed elsewhere (another tab): the mouse now has quantity 6.
    server.on('DELETE', '/cart/items/12', { status: 200, body: cartOf([{ ...MOUSE, quantity: 6, lineTotalCents: 14994 }], 6, 14994) });
    const app = renderApp('/cart', { server });
    const input = await screen.findByRole('spinbutton', { name: 'Quantity for Wireless Mouse' });
    await app.user.clear(input);
    await app.user.type(input, '9');

    await app.user.click(screen.getByRole('button', { name: 'Remove Ceramic Coffee Mug' }));

    await screen.findByText('Removed Ceramic Coffee Mug from your cart.');
    expect(screen.getByRole('spinbutton', { name: 'Quantity for Wireless Mouse' })).toHaveValue(6);
  });

  it('a later successful update clears the field error', async () => {
    const server = cartServer();
    server.on('PATCH', '/cart/items/11', { status: 400, body: errorBody('VALIDATION_ERROR', 'quantity: Quantity must be a whole number from 1 to 99.') });
    const app = renderApp('/cart', { server });
    await setQuantity(app, 'Wireless Mouse', '100');
    await screen.findByRole('alert');

    server.on('PATCH', '/cart/items/11', { status: 200, body: cartOf([{ ...MOUSE, quantity: 3 }, MUG], 6, 1) });
    await setQuantity(app, 'Wireless Mouse', '3');

    expect(await screen.findByRole('status')).toHaveTextContent('Quantity updated.');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Quantity for Wireless Mouse' })).not.toHaveAttribute('aria-invalid');
  });
});

describe('removing an item', () => {
  it('DELETEs the item, replaces the cart, announces it and moves focus to the status message', async () => {
    const server = cartServer();
    server.on('DELETE', '/cart/items/11', { status: 200, body: cartOf([MUG], 3, 3750) });
    const app = renderApp('/cart', { server });
    await table();

    await app.user.click(screen.getByRole('button', { name: 'Remove Wireless Mouse' }));

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Removed Wireless Mouse from your cart.');
    await waitFor(() => {
      expect(status).toHaveFocus();
    });
    expect(status).toHaveAttribute('tabindex', '-1');
    expect(screen.queryByText('Wireless Mouse')).not.toBeInTheDocument();
    expect(screen.getByText('3 items')).toBeInTheDocument();
    expect(within(banner()).getByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
    expect(mutations(server).map((r) => [r.method, r.path])).toEqual([['DELETE', '/api/v1/cart/items/11']]);
  });

  it('removing the last item shows the empty cart', async () => {
    const server = cartServer(cartOf([MOUSE], 2, 4998));
    server.on('DELETE', '/cart/items/11', { status: 200, body: cartOf([], 0, 0) });
    const app = renderApp('/cart', { server });
    await table();

    await app.user.click(screen.getByRole('button', { name: 'Remove Wireless Mouse' }));

    expect(await screen.findByText('Your cart is empty.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Removed Wireless Mouse from your cart.');
    expect(within(banner()).getByRole('link', { name: 'Cart, 0 items' })).toBeInTheDocument();
  });
});

describe('one change at a time', () => {
  it('disables every change control and checkout while a change is pending; a second click sends nothing', async () => {
    const server = cartServer();
    const patch = server.defer('PATCH', '/cart/items/11');
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', '4');
    await patch.received;

    for (const name of [
      'Update quantity for Wireless Mouse',
      'Update quantity for Ceramic Coffee Mug',
      'Remove Wireless Mouse',
      'Remove Ceramic Coffee Mug',
      'Proceed to checkout',
    ]) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    expect(screen.getByRole('spinbutton', { name: 'Quantity for Ceramic Coffee Mug' })).toBeDisabled();
    await app.user.click(screen.getByRole('button', { name: 'Remove Ceramic Coffee Mug' }));

    patch.respond({ status: 200, body: cartOf([{ ...MOUSE, quantity: 4 }, MUG], 7, 1) });
    await screen.findByText('Quantity updated.');
    expect(mutations(server)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Remove Ceramic Coffee Mug' })).toBeEnabled();
  });

  it('re-enables the controls after a failure', async () => {
    const server = cartServer();
    server.on('DELETE', '/cart/items/12', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') });
    const app = renderApp('/cart', { server });
    await table();

    await app.user.click(screen.getByRole('button', { name: 'Remove Ceramic Coffee Mug' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(screen.getByRole('button', { name: 'Remove Ceramic Coffee Mug' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Proceed to checkout' })).toBeEnabled();
    expect(await row('Ceramic Coffee Mug')).toBeInTheDocument();
  });
});

describe('late responses', () => {
  it('after leaving the page (same session): the page is gone, but the header shows the response’s count', async () => {
    const server = cartServer();
    const patch = server.defer('PATCH', '/cart/items/11');
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', '4');
    await patch.received;
    await app.user.click(within(banner()).getByRole('link', { name: 'Catalogue' }));
    await screen.findByRole('heading', { level: 1, name: 'Products' });

    patch.respond({ status: 200, body: cartOf([{ ...MOUSE, quantity: 4 }, MUG], 7, 1) });

    expect(await within(banner()).findByRole('link', { name: 'Cart, 7 items' })).toBeInTheDocument();
    expect(app.location()).toBe('/');
    expect(screen.queryByText('Quantity updated.')).not.toBeInTheDocument();
  });

  it('after logout: neither the page nor the header changes', async () => {
    const server = cartServer();
    server.on('POST', '/auth/logout', { status: 204 });
    const patch = server.defer('PATCH', '/cart/items/11');
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', '4');
    await patch.received;
    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await within(banner()).findByRole('link', { name: 'Log in' });

    patch.respond({ status: 200, body: cartOf([{ ...MOUSE, quantity: 4 }, MUG], 7, 1) });
    await settle();

    expect(within(banner()).getByRole('link', { name: 'Cart' })).toHaveTextContent(/^Cart$/);
  });

  it('after logout and a new login: the header keeps the new session’s count', async () => {
    const server = cartServer();
    server.on('POST', '/auth/logout', { status: 204 });
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    const patch = server.defer('PATCH', '/cart/items/11');
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', '4');
    await patch.received;
    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await app.user.click(await within(banner()).findByRole('link', { name: 'Log in' }));
    server.on('GET', '/cart', { status: 200, body: cartOf([MUG], 3, 3750) });
    await app.user.type(await screen.findByLabelText('Email'), ALICE.email);
    await app.user.type(screen.getByLabelText('Password'), 'pw-for-tests');
    await app.user.click(screen.getByRole('button', { name: 'Log in' }));
    await within(banner()).findByRole('link', { name: 'Cart, 3 items' });

    patch.respond({ status: 200, body: cartOf([{ ...MOUSE, quantity: 4 }, MUG], 7, 1) });
    await settle();

    expect(within(banner()).getByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
  });
});

describe('errors during a change', () => {
  it.each([
    ['PATCH', 'update'],
    ['DELETE', 'remove'],
  ] as const)('%s 404: says the item is gone and shows the cart reloaded from the API', async (method, action) => {
    const server = cartServer();
    server.on(method, '/cart/items/11', { status: 404, body: errorBody('NOT_FOUND', 'Resource not found.') });
    const app = renderApp('/cart', { server });
    await table();

    server.on('GET', '/cart', { status: 200, body: cartOf([MUG], 3, 3750) });
    if (action === 'update') {
      await setQuantity(app, 'Wireless Mouse', '4');
    } else {
      await app.user.click(screen.getByRole('button', { name: 'Remove Wireless Mouse' }));
    }

    expect(await screen.findByRole('alert')).toHaveTextContent(MISSING);
    await waitFor(() => {
      expect(screen.queryByText('Wireless Mouse')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('alert')).not.toHaveTextContent('could not be refreshed');
    expect(screen.getByText('3 items')).toBeInTheDocument();
    expect(within(banner()).getByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
  });

  it('a 404 whose reload fails keeps the last cart and says it could not be refreshed, with Retry', async () => {
    const server = cartServer();
    server.on('DELETE', '/cart/items/11', { status: 404, body: errorBody('NOT_FOUND', 'Resource not found.') });
    const app = renderApp('/cart', { server });
    await table();

    server.on('GET', '/cart', { status: 500, body: errorBody('INTERNAL_ERROR', 'x') });
    await app.user.click(screen.getByRole('button', { name: 'Remove Wireless Mouse' }));

    const alert = await screen.findByRole('alert');
    await waitFor(() => {
      expect(alert).toHaveTextContent(
        'This item is no longer in your cart. The cart could not be refreshed; the items shown may be out of date.',
      );
    });
    expect(await row('Wireless Mouse')).toBeInTheDocument();
    expect(screen.getByText('5 items')).toBeInTheDocument();
    expect(within(banner()).getByRole('link', { name: 'Cart, 5 items' })).toBeInTheDocument();

    server.on('GET', '/cart', { status: 200, body: cartOf([MUG], 3, 3750) });
    await app.user.click(within(alert).getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.queryByText('Wireless Mouse')).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(banner()).getByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
  });

  it.each([
    ['409 CHECKOUT_IN_PROGRESS', { status: 409, body: errorBody('CHECKOUT_IN_PROGRESS', IN_PROGRESS) }, IN_PROGRESS],
    ['500', { status: 500, body: errorBody('INTERNAL_ERROR', 'disk /srv') }, GENERIC_ERROR_MESSAGE],
  ])('%s keeps the last cart and shows a page-level message', async (_label, failure, message) => {
    const server = cartServer();
    server.on('PATCH', '/cart/items/11', failure);
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', '4');

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('spinbutton', { name: 'Quantity for Wireless Mouse' })).not.toHaveAttribute('aria-invalid');
    expect(await row('Wireless Mouse')).toHaveTextContent('$49.98');
    expect(screen.getByText('5 items')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('/srv');
  });

  it('a network failure shows the network message', async () => {
    const server = cartServer();
    server.on('DELETE', '/cart/items/11', () => Promise.reject(new TypeError('Failed to fetch')));
    const app = renderApp('/cart', { server });
    await table();

    await app.user.click(screen.getByRole('button', { name: 'Remove Wireless Mouse' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR_MESSAGE);
    expect(await row('Wireless Mouse')).toBeInTheDocument();
  });

  it('an expired session redirects to login with next=/cart, without a page message', async () => {
    const server = cartServer();
    server.on('PATCH', '/cart/items/11', UNAUTHENTICATED);
    const app = renderApp('/cart', { server });

    await setQuantity(app, 'Wireless Mouse', '4');

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Fcart');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('availability and stock', () => {
  const GONE = cartItem(13, 1, { productId: 12, productName: 'Legacy Systems Handbook', lineTotalCents: 4400, available: false, stock: 5 });

  it('marks an unavailable item, allows only removal, and blocks checkout with an explanation', async () => {
    renderApp('/cart', { server: cartServer(cartOf([MOUSE, GONE], 3, 9398)) });

    const gone = await row('Legacy Systems Handbook');
    expect(gone).toHaveTextContent('No longer available');
    expect(within(gone).queryByRole('link')).not.toBeInTheDocument();
    expect(within(gone).getByRole('spinbutton', { name: 'Quantity for Legacy Systems Handbook' })).toBeDisabled();
    expect(within(gone).getByRole('button', { name: 'Update quantity for Legacy Systems Handbook' })).toBeDisabled();
    expect(within(gone).getByRole('button', { name: 'Remove Legacy Systems Handbook' })).toBeEnabled();

    const notice = 'Some items are no longer available. Remove them to continue to checkout.';
    expect(screen.getByText(notice)).toBeInTheDocument();
    const checkout = screen.getByRole('button', { name: 'Proceed to checkout' });
    expect(checkout).toBeDisabled();
    expect(checkout).toHaveAccessibleDescription(notice);
    expect(screen.getByText('The total includes items that are no longer available.')).toBeInTheDocument();
    expect(screen.getByText('Total: $93.98')).toBeInTheDocument();
  });

  it('removing the last unavailable item enables checkout', async () => {
    const server = cartServer(cartOf([MOUSE, GONE], 3, 9398));
    server.on('DELETE', '/cart/items/13', { status: 200, body: cartOf([MOUSE], 2, 4998) });
    const app = renderApp('/cart', { server });
    await table();

    await app.user.click(screen.getByRole('button', { name: 'Remove Legacy Systems Handbook' }));

    await screen.findByText('Removed Legacy Systems Handbook from your cart.');
    expect(screen.getByRole('button', { name: 'Proceed to checkout' })).toBeEnabled();
    expect(screen.queryByText(/no longer available/)).not.toBeInTheDocument();
  });

  it.each([
    ['quantity above stock', { quantity: 5, stock: 3 }, 'Only 3 in stock'],
    ['stock 0', { quantity: 1, stock: 0 }, 'Out of stock'],
  ])('%s shows "%s" and checkout stays enabled', async (_label, values, message) => {
    renderApp('/cart', { server: cartServer(cartOf([{ ...MOUSE, ...values }], values.quantity, 1)) });

    expect(await row('Wireless Mouse')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Proceed to checkout' })).toBeEnabled();
  });

  it('quantity equal to stock shows no stock message', async () => {
    renderApp('/cart', { server: cartServer(cartOf([{ ...MOUSE, quantity: 3, stock: 3 }], 3, 1)) });

    const mouse = await row('Wireless Mouse');
    expect(mouse).not.toHaveTextContent(/in stock|Out of stock/);
  });

  it('an unavailable item shows no stock message', async () => {
    renderApp('/cart', { server: cartServer(cartOf([{ ...GONE, quantity: 9, stock: 0 }], 9, 1)) });

    expect(await row('Legacy Systems Handbook')).not.toHaveTextContent(/in stock|Out of stock/);
  });
});

describe('checkout button', () => {
  it('navigates to /checkout with a history entry', async () => {
    const app = renderApp('/cart', { server: cartServer() });
    await table();

    await app.user.click(screen.getByRole('button', { name: 'Proceed to checkout' }));

    await waitFor(() => {
      expect(app.location()).toBe('/checkout');
    });
    expect(app.navigations).toEqual([{ action: 'PUSH', pathname: '/checkout', search: '' }]);
  });
});
