import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERIC_ERROR_MESSAGE } from '../../src/api/client.ts';
import type { Cart, CartItem } from '../../src/api/types.ts';
import { ALICE, cartItem, createFakeServer, errorBody, order, UNAUTHENTICATED, type FakeServer } from '../helpers/fake-server.ts';
import { renderApp, type RenderedApp } from '../helpers/render-app.tsx';

/** Checkout (Build Specification §3.4, §3.6.4, §4.3, §4.4). */

const DECLINED = 'Your payment was declined. Check the card details or use a different card.';
const IN_PROGRESS = 'A checkout for this cart is already in progress. Check your orders before trying again.';
const UNCONFIRMED = 'We couldn’t confirm whether your order was placed. Check your orders before trying again.';
const UNAVAILABLE_NOTICE = 'Some items are no longer available. Remove them to continue to checkout.';
const SIMULATED = 'Payment is simulated. No real card is charged.';

// Not one of the test cards: the client sends whatever is typed and the server judges it.
const CARD = '5105105105105100';
const OTHER_CARD = '6011000990139424';

const MOUSE = cartItem(11, 2, { productId: 1, productName: 'Wireless Mouse', unitPriceCents: 2499, lineTotalCents: 4998 });
const MUG = cartItem(12, 3, { productId: 5, productName: 'Ceramic Coffee Mug', unitPriceCents: 1250, lineTotalCents: 3750 });

function cartOf(items: CartItem[], itemCount: number, totalCents: number): { cart: Cart } {
  return { cart: { id: 10, items, itemCount, totalCents } };
}

const READY = cartOf([MOUSE, MUG], 5, 8748);

function checkoutServer(cart: { cart: Cart } = READY): FakeServer {
  const server = createFakeServer();
  server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
  server.on('GET', '/cart', { status: 200, body: cart });
  return server;
}

interface Values {
  readonly fullName: string;
  readonly address: string;
  readonly city: string;
  readonly postalCode: string;
  /** The country name as shown, or '' to leave the list unselected. */
  readonly country: string;
  readonly cardNumber: string;
}

const VALUES: Values = {
  fullName: 'Robin Quill',
  address: '9 Lantern Lane',
  city: 'Bramble',
  postalCode: 'BR4 2QQ',
  country: 'Ireland',
  cardNumber: CARD,
};

const TEXT_FIELDS = [
  ['fullName', 'Full name'],
  ['address', 'Address'],
  ['city', 'City'],
  ['postalCode', 'Postal code'],
  ['cardNumber', 'Card number'],
] as const;

const banner = () => screen.getByRole('banner');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const placeOrder = () => screen.getByRole('button', { name: 'Place order' });
const checkouts = (server: FakeServer) => server.requests.filter((r) => r.method === 'POST' && r.path === '/api/v1/checkout');

async function fill(app: RenderedApp, overrides: Partial<Values> = {}): Promise<void> {
  const values = { ...VALUES, ...overrides };
  for (const [field, label] of TEXT_FIELDS) {
    const input = await screen.findByLabelText(label);
    await app.user.clear(input);
    if (values[field] !== '') {
      await app.user.type(input, values[field]);
    }
  }
  if (values.country !== '') {
    await app.user.selectOptions(screen.getByLabelText('Country'), values.country);
  }
}

async function submitWith(app: RenderedApp, overrides: Partial<Values> = {}): Promise<void> {
  await fill(app, overrides);
  await app.user.click(placeOrder());
}

function storageText(storage: Storage): string {
  return Array.from({ length: storage.length }, (_, i) => {
    const key = storage.key(i) ?? '';
    return `${key}=${storage.getItem(key) ?? ''}`;
  }).join('\n');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('loading the checkout page', () => {
  it('shows the order summary exactly as the API returns it, and the form', async () => {
    // Deliberately inconsistent: the line total, count and total do not add up.
    const odd = cartOf([{ ...MOUSE, lineTotalCents: 111 }, MUG], 9, 222);
    renderApp('/checkout', { server: checkoutServer(odd) });

    const summary = await screen.findByRole('table', { name: 'Your order' });
    const mouse = within(summary).getByRole('row', { name: /Wireless Mouse/ });
    expect(mouse).toHaveTextContent('2');
    expect(mouse).toHaveTextContent('$1.11');
    expect(mouse).not.toHaveTextContent('$49.98');
    expect(within(summary).getByRole('row', { name: /Ceramic Coffee Mug/ })).toHaveTextContent('$37.50');
    expect(screen.getByText('9 items')).toBeInTheDocument();
    expect(screen.getByText('Total: $2.22')).toBeInTheDocument();
    expect(placeOrder()).toBeEnabled();
    expect(await within(banner()).findByRole('link', { name: 'Cart, 9 items' })).toBeInTheDocument();
  });

  it('has the page title and heading', async () => {
    renderApp('/checkout', { server: checkoutServer() });

    expect(await screen.findByRole('heading', { level: 1, name: 'Checkout' })).toBeInTheDocument();
    expect(document.title).toBe('Checkout – ShopLite');
  });

  it('an empty cart shows a message and no form', async () => {
    renderApp('/checkout', { server: checkoutServer(cartOf([], 0, 0)) });

    expect(await screen.findByText('Your cart is empty.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue shopping' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('button', { name: 'Place order' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Card number')).not.toBeInTheDocument();
  });

  it('a cart with unavailable items explains why and links back to the cart, with no form', async () => {
    renderApp('/checkout', { server: checkoutServer(cartOf([MOUSE, { ...MUG, available: false }], 5, 8748)) });

    expect(await screen.findByText(UNAVAILABLE_NOTICE)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to your cart' })).toHaveAttribute('href', '/cart');
    expect(screen.queryByRole('button', { name: 'Place order' })).not.toBeInTheDocument();
  });

  it('409 CHECKOUT_IN_PROGRESS: says so, keeps the header count, and Retry loads the page', async () => {
    const server = checkoutServer();
    const app = renderApp('/', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 5 items' });

    server.on('GET', '/cart', {
      status: 409,
      body: errorBody('CHECKOUT_IN_PROGRESS', 'This cart is being checked out and cannot be changed right now.'),
    });
    await app.router.navigate('/checkout');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(IN_PROGRESS);
    expect(within(alert).getByRole('link', { name: 'View your orders' })).toHaveAttribute('href', '/orders');
    expect(within(banner()).getByRole('link', { name: 'Cart, 5 items' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Place order' })).not.toBeInTheDocument();

    server.on('GET', '/cart', { status: 200, body: READY });
    await app.user.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Place order' })).toBeInTheDocument();
  });

  it('a load failure shows the generic message without details, and Retry', async () => {
    const server = checkoutServer();
    server.on('GET', '/cart', { status: 500, body: errorBody('INTERNAL_ERROR', 'SQLITE_BUSY /srv/db') });
    const app = renderApp('/checkout', { server });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(document.body.textContent).not.toMatch(/SQLITE|srv/);

    server.on('GET', '/cart', { status: 200, body: READY });
    await app.user.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Place order' })).toBeInTheDocument();
  });
});

describe('the checkout form', () => {
  it('has a visible label for every control, marked required', async () => {
    renderApp('/checkout', { server: checkoutServer() });

    for (const [, label] of TEXT_FIELDS) {
      const input = await screen.findByRole('textbox', { name: label });
      expect(input).toBeRequired();
    }
    expect(screen.getByRole('combobox', { name: 'Country' })).toBeRequired();
  });

  it('autocomplete hints for shipping; the card number is numeric and not saved by the browser', async () => {
    renderApp('/checkout', { server: checkoutServer() });

    expect(await screen.findByLabelText('Full name')).toHaveAttribute('autocomplete', 'name');
    expect(screen.getByLabelText('Address')).toHaveAttribute('autocomplete', 'street-address');
    expect(screen.getByLabelText('City')).toHaveAttribute('autocomplete', 'address-level2');
    expect(screen.getByLabelText('Postal code')).toHaveAttribute('autocomplete', 'postal-code');
    expect(screen.getByLabelText('Country')).toHaveAttribute('autocomplete', 'country');
    const card = screen.getByLabelText('Card number');
    expect(card).toHaveAttribute('type', 'text');
    expect(card).toHaveAttribute('inputmode', 'numeric');
    expect(card).toHaveAttribute('autocomplete', 'off');
  });

  it('lists the approved countries by name, after a prompt', async () => {
    renderApp('/checkout', { server: checkoutServer() });

    const options = within(await screen.findByLabelText('Country')).getAllByRole('option');
    expect(options.map((o) => [o.textContent, (o as HTMLOptionElement).value])).toEqual([
      ['Select a country', ''],
      ['Australia', 'AU'],
      ['Canada', 'CA'],
      ['Germany', 'DE'],
      ['Spain', 'ES'],
      ['France', 'FR'],
      ['United Kingdom', 'GB'],
      ['Ireland', 'IE'],
      ['Italy', 'IT'],
      ['Netherlands', 'NL'],
      ['United States', 'US'],
    ]);
  });

  it('says payment is simulated and shows no test card numbers', async () => {
    renderApp('/checkout', { server: checkoutServer() });

    expect(await screen.findByText(SIMULATED)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/4111|4000|\d{12,}/);
  });

  it('posts with method=post, so a native submission could never put the card in the URL', async () => {
    renderApp('/checkout', { server: checkoutServer() });

    const form = await screen.findByRole('form', { name: 'Shipping and payment' });
    expect(form).toHaveAttribute('method', 'post');
    expect(form).toHaveAttribute('novalidate');
  });

  it('sends the values exactly as typed, with the country code', async () => {
    const server = checkoutServer();
    const pending = server.defer('POST', '/checkout');
    const app = renderApp('/checkout', { server });

    await submitWith(app, { fullName: ' Robin  Quill ', postalCode: 'br4 2qq', cardNumber: '5105 1051' });

    expect((await pending.received).body).toEqual({
      fullName: ' Robin  Quill ',
      address: '9 Lantern Lane',
      city: 'Bramble',
      postalCode: 'br4 2qq',
      country: 'IE',
      cardNumber: '5105 1051',
    });
  });

  it('an untouched form sends empty strings, including the country', async () => {
    const server = checkoutServer();
    const pending = server.defer('POST', '/checkout');
    const app = renderApp('/checkout', { server });

    await submitWith(app, { fullName: '', address: '', city: '', postalCode: '', country: '', cardNumber: '' });

    expect((await pending.received).body).toEqual({
      fullName: '',
      address: '',
      city: '',
      postalCode: '',
      country: '',
      cardNumber: '',
    });
  });

  it('sends one request however often it is submitted while pending', async () => {
    const server = checkoutServer();
    const pending = server.defer('POST', '/checkout');
    const app = renderApp('/checkout', { server });

    await submitWith(app);
    await pending.received;

    const button = screen.getByRole('button', { name: 'Placing order…' });
    expect(button).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Placing your order…');
    await app.user.click(button);
    // A submit event that bypasses the disabled button (for example, implicit submission).
    fireEvent.submit(screen.getByRole('form', { name: 'Shipping and payment' }));
    await settle();
    expect(checkouts(server)).toHaveLength(1);

    pending.respond({ status: 402, body: errorBody('PAYMENT_DECLINED', 'The payment was declined.') });
    expect(await screen.findByRole('button', { name: 'Place order' })).toBeEnabled();
  });
});

describe('checkout results', () => {
  it('201: refreshes the header from GET /cart and replaces the page with the confirmation', async () => {
    const server = checkoutServer();
    server.on('POST', '/checkout', { status: 201, body: { order: order(42) } });
    server.on('GET', '/orders/42', { status: 200, body: { order: order(42) } });
    const app = renderApp('/checkout', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 5 items' });
    const cartLoads = server.count('GET', '/cart');

    // The count comes from the API, never set by the client (another tab may have added items).
    server.on('GET', '/cart', { status: 200, body: cartOf([MUG], 2, 3750) });
    await submitWith(app);

    expect(await screen.findByRole('heading', { level: 1, name: 'Thank you for your order' })).toBeInTheDocument();
    expect(app.location()).toBe('/orders/42/confirmation');
    expect(app.navigations).toEqual([{ action: 'REPLACE', pathname: '/orders/42/confirmation', search: '' }]);
    expect(await within(banner()).findByRole('link', { name: 'Cart, 2 items' })).toBeInTheDocument();
    expect(server.count('GET', '/cart')).toBe(cartLoads + 1);
  });

  it('402: says the payment was declined, keeps the shipping details, clears and focuses the card', async () => {
    const server = checkoutServer();
    server.on('POST', '/checkout', { status: 402, body: errorBody('PAYMENT_DECLINED', 'The payment was declined.') });
    const app = renderApp('/checkout', { server });

    await submitWith(app, { postalCode: 'br4 2qq' });

    expect(await screen.findByRole('alert')).toHaveTextContent(DECLINED);
    expect(screen.getByLabelText('Full name')).toHaveValue('Robin Quill');
    expect(screen.getByLabelText('Address')).toHaveValue('9 Lantern Lane');
    expect(screen.getByLabelText('City')).toHaveValue('Bramble');
    expect(screen.getByLabelText('Postal code')).toHaveValue('br4 2qq');
    expect(screen.getByLabelText('Country')).toHaveValue('IE');
    const card = screen.getByLabelText('Card number');
    expect(card).toHaveValue('');
    expect(card).toHaveFocus();
    expect(app.location()).toBe('/checkout');

    server.on('POST', '/checkout', { status: 201, body: { order: order(43) } });
    await app.user.type(card, OTHER_CARD);
    await app.user.click(placeOrder());

    await waitFor(() => {
      expect(app.location()).toBe('/orders/43/confirmation');
    });
    expect(checkouts(server).map((r) => (r.body as { cardNumber: string }).cardNumber === OTHER_CARD)).toEqual([false, true]);
  });

  it.each([
    ['fullName', 'Full name', 'Full name is required.'],
    ['address', 'Address', 'Address must be at most 200 characters.'],
    ['city', 'City', 'City is required.'],
    ['postalCode', 'Postal code', 'Postal code may contain only letters, digits, spaces and hyphens.'],
    ['country', 'Country', 'Select a country from the list.'],
    ['cardNumber', 'Card number', 'This card number is not supported.'],
  ])('400 on %s: the message is attached to that field, which gets focus; everything typed is kept', async (field, label, text) => {
    const server = checkoutServer();
    server.on('POST', '/checkout', { status: 400, body: errorBody('VALIDATION_ERROR', `${field}: ${text}`) });
    const app = renderApp('/checkout', { server });

    await submitWith(app);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(`${field}:`);
    const control = screen.getByLabelText(label);
    expect(control).toHaveAttribute('aria-invalid', 'true');
    expect(control).toHaveAccessibleDescription(text);
    expect(control).toHaveFocus();
    for (const [, other] of TEXT_FIELDS.filter(([, l]) => l !== label)) {
      expect(screen.getByLabelText(other)).not.toHaveAttribute('aria-invalid');
    }
    expect(screen.getByLabelText('Card number')).toHaveValue(CARD);
    expect(screen.getByLabelText('Full name')).toHaveValue('Robin Quill');
    expect(placeOrder()).toBeEnabled();
  });

  it('400 that names no form field: the message is shown on the form', async () => {
    const server = checkoutServer();
    server.on('POST', '/checkout', { status: 400, body: errorBody('VALIDATION_ERROR', 'Request body: Unrecognized key: "x"') });
    const app = renderApp('/checkout', { server });

    await submitWith(app);

    expect(await screen.findByRole('alert')).toHaveTextContent('Request body: Unrecognized key: "x"');
    for (const [, label] of TEXT_FIELDS) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute('aria-invalid');
    }
  });

  it.each([
    ['CART_EMPTY', 'Your cart is empty.'],
    ['PRODUCT_UNAVAILABLE', 'One or more products in your cart are no longer available.'],
    ['INSUFFICIENT_STOCK', 'Requested quantity is not available.'],
  ])('409 %s: the API message, a link back to the cart, and a refreshed header', async (code, message) => {
    const server = checkoutServer();
    server.on('POST', '/checkout', { status: 409, body: errorBody(code, message) });
    const app = renderApp('/checkout', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 5 items' });

    server.on('GET', '/cart', { status: 200, body: cartOf([MUG], 3, 3750) });
    await submitWith(app);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(within(alert).getByRole('link', { name: 'Back to your cart' })).toHaveAttribute('href', '/cart');
    expect(await within(banner()).findByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
    expect(app.location()).toBe('/checkout');
  });

  it('409 CHECKOUT_IN_PROGRESS: says a checkout is already in progress, with a link to the orders', async () => {
    const server = checkoutServer();
    server.on('POST', '/checkout', {
      status: 409,
      body: errorBody('CHECKOUT_IN_PROGRESS', 'This cart is being checked out and cannot be changed right now.'),
    });
    const app = renderApp('/checkout', { server });

    await submitWith(app);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(IN_PROGRESS);
    expect(within(alert).getByRole('link', { name: 'View your orders' })).toHaveAttribute('href', '/orders');
    expect(alert).not.toHaveTextContent('cannot be changed');
  });

  it('500: the generic message, nothing internal, and the form can be submitted again', async () => {
    const server = checkoutServer();
    server.on('POST', '/checkout', { status: 500, body: errorBody('INTERNAL_ERROR', 'Error: provider at /srv/pay.ts') });
    const app = renderApp('/checkout', { server });

    await submitWith(app);

    expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(document.body.textContent).not.toMatch(/provider|srv|\.ts/);
    expect(screen.getByLabelText('Card number')).toHaveValue(CARD);
    expect(placeOrder()).toBeEnabled();
  });

  it.each([
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a 201 whose body cannot be read', () => ({ status: 201, raw: '{"order":', contentType: 'application/json' })],
  ])('%s: the outcome is unknown, so it sends the customer to the orders, not to try again', async (_label, handler) => {
    const server = checkoutServer();
    server.on('POST', '/checkout', handler);
    const app = renderApp('/checkout', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 5 items' });

    server.on('GET', '/cart', { status: 200, body: cartOf([], 0, 0) });
    await submitWith(app);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(UNCONFIRMED);
    expect(within(alert).getByRole('link', { name: 'View your orders' })).toHaveAttribute('href', '/orders');
    expect(await within(banner()).findByRole('link', { name: 'Cart, 0 items' })).toBeInTheDocument();
    expect(checkouts(server)).toHaveLength(1);
  });

  it('401: redirects to login with next=/checkout', async () => {
    const server = checkoutServer();
    server.on('POST', '/checkout', UNAUTHENTICATED);
    const app = renderApp('/checkout', { server });

    await submitWith(app);

    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Fcheckout');
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeInTheDocument();
  });

  it('never writes the card number to the console, storage or the URL', async () => {
    const calls: unknown[][] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        calls.push(args);
      });
    }
    const server = checkoutServer();
    server.on('POST', '/checkout', { status: 402, body: errorBody('PAYMENT_DECLINED', 'The payment was declined.') });
    const app = renderApp('/checkout', { server });

    await submitWith(app);
    await screen.findByRole('alert');

    const seen = [
      JSON.stringify(calls),
      storageText(sessionStorage),
      storageText(localStorage),
      app.location(),
      ...app.navigations.map((n) => n.pathname + n.search),
      ...server.requests.map((r) => r.rawUrl),
    ].join('\n');
    expect(seen.includes(CARD)).toBe(false);
  });
});

describe('late responses', () => {
  it('201 after leaving the page (same session): the header is refreshed, but nothing navigates', async () => {
    const server = checkoutServer();
    const pending = server.defer('POST', '/checkout');
    const app = renderApp('/checkout', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 5 items' });

    await submitWith(app);
    await pending.received;
    await app.user.click(within(banner()).getByRole('link', { name: 'Catalogue' }));
    await screen.findByRole('heading', { level: 1, name: 'Products' });

    server.on('GET', '/cart', { status: 200, body: cartOf([], 0, 0) });
    pending.respond({ status: 201, body: { order: order(42) } });

    expect(await within(banner()).findByRole('link', { name: 'Cart, 0 items' })).toBeInTheDocument();
    await settle();
    expect(app.location()).toBe('/');
  });

  it('201 after logout: no GET /cart is sent and the header does not change', async () => {
    const server = checkoutServer();
    server.on('POST', '/auth/logout', { status: 204 });
    const pending = server.defer('POST', '/checkout');
    const app = renderApp('/checkout', { server });

    await submitWith(app);
    await pending.received;
    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await within(banner()).findByRole('link', { name: 'Log in' });
    const cartLoads = server.count('GET', '/cart');

    pending.respond({ status: 201, body: { order: order(42) } });
    await settle();

    expect(server.count('GET', '/cart')).toBe(cartLoads);
    expect(within(banner()).getByRole('link', { name: 'Cart' })).toHaveTextContent(/^Cart$/);
    expect(app.location()).toBe('/');
  });

  it('201 after logout and a new login: no GET /cart is sent and the new session’s count stays', async () => {
    const server = checkoutServer();
    server.on('POST', '/auth/logout', { status: 204 });
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    const pending = server.defer('POST', '/checkout');
    const app = renderApp('/checkout', { server });

    await submitWith(app);
    await pending.received;
    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await app.user.click(await within(banner()).findByRole('link', { name: 'Log in' }));
    server.on('GET', '/cart', { status: 200, body: cartOf([MUG], 3, 3750) });
    await app.user.type(await screen.findByLabelText('Email'), ALICE.email);
    await app.user.type(screen.getByLabelText('Password'), 'pw-for-tests');
    await app.user.click(screen.getByRole('button', { name: 'Log in' }));
    await within(banner()).findByRole('link', { name: 'Cart, 3 items' });
    const cartLoads = server.count('GET', '/cart');
    const location = app.location();

    server.on('GET', '/cart', { status: 200, body: cartOf([], 0, 0) });
    pending.respond({ status: 201, body: { order: order(42) } });
    await settle();

    expect(server.count('GET', '/cart')).toBe(cartLoads);
    expect(within(banner()).getByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
    expect(app.location()).toBe(location);
  });

  it('a count refresh that returns after logout and a new login is not shown', async () => {
    const server = checkoutServer();
    server.on('POST', '/auth/logout', { status: 204 });
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    server.on('POST', '/checkout', { status: 201, body: { order: order(42) } });
    server.on('GET', '/orders/42', { status: 200, body: { order: order(42) } });
    const app = renderApp('/checkout', { server });
    await within(banner()).findByRole('link', { name: 'Cart, 5 items' });

    const refresh = server.defer('GET', '/cart');
    await submitWith(app);
    await refresh.received;
    await screen.findByRole('heading', { level: 1, name: 'Thank you for your order' });

    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await app.user.click(await within(banner()).findByRole('link', { name: 'Log in' }));
    server.on('GET', '/cart', { status: 200, body: cartOf([MUG], 3, 3750) });
    await app.user.type(await screen.findByLabelText('Email'), ALICE.email);
    await app.user.type(screen.getByLabelText('Password'), 'pw-for-tests');
    await app.user.click(screen.getByRole('button', { name: 'Log in' }));
    await within(banner()).findByRole('link', { name: 'Cart, 3 items' });

    refresh.respond({ status: 200, body: cartOf([], 0, 0) });
    await settle();

    expect(within(banner()).getByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
  });

  it.each([
    ['409 INSUFFICIENT_STOCK', { status: 409, body: errorBody('INSUFFICIENT_STOCK', 'Requested quantity is not available.') }],
    ['a network failure', null],
  ])('%s after logout: no GET /cart is sent', async (_label, response) => {
    const server = checkoutServer();
    server.on('POST', '/auth/logout', { status: 204 });
    const pending = server.defer('POST', '/checkout');
    const app = renderApp('/checkout', { server });

    await submitWith(app);
    await pending.received;
    await app.user.click(within(banner()).getByRole('button', { name: 'Log out' }));
    await within(banner()).findByRole('link', { name: 'Log in' });
    const cartLoads = server.count('GET', '/cart');

    if (response === null) {
      pending.fail(new TypeError('Failed to fetch'));
    } else {
      pending.respond(response);
    }
    await settle();

    expect(server.count('GET', '/cart')).toBe(cartLoads);
  });
});
