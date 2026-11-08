import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GENERIC_ERROR_MESSAGE, NETWORK_ERROR_MESSAGE } from '../../src/api/client.ts';
import { ALICE, cartWith, createFakeServer, errorBody, UNAUTHENTICATED, type FakeHandler, type FakeResponse, type FakeServer } from '../helpers/fake-server.ts';
import { renderApp, type RenderedApp } from '../helpers/render-app.tsx';

/** Login page (Build Specification §3.1, §3.6.2, §3.6.3). */

const PASSWORD = 'pa55-word-for-tests';
const INVALID = { status: 401, body: errorBody('UNAUTHENTICATED', 'Invalid email or password.') };

const banner = () => screen.getByRole('banner');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

let consoleSpies: MockInstance[];

beforeEach(() => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
});

afterEach(() => {
  // Passwords never reach any log output.
  for (const spy of consoleSpies) {
    expect(JSON.stringify(spy.mock.calls)).not.toContain(PASSWORD);
    spy.mockRestore();
  }
});

function loginServer(response: FakeResponse | FakeHandler = { status: 200, body: { customer: ALICE } }): FakeServer {
  const server = createFakeServer();
  server.on('POST', '/auth/login', response);
  server.on('GET', '/cart', { status: 200, body: cartWith(3) });
  return server;
}

async function fillAndSubmit(app: RenderedApp, email = ALICE.email, password = PASSWORD): Promise<void> {
  await app.user.type(await screen.findByLabelText('Email'), email);
  await app.user.type(screen.getByLabelText('Password'), password);
  await app.user.click(screen.getByRole('button', { name: 'Log in' }));
}

describe('login form', () => {
  it('has labelled, required fields with the right types and autocomplete', async () => {
    renderApp('/login');

    const email = await screen.findByLabelText('Email');
    const password = screen.getByLabelText('Password');
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('autocomplete', 'email');
    expect(email).toBeRequired();
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(password).toBeRequired();
    expect(screen.getByRole('heading', { level: 1, name: 'Log in' })).toBeInTheDocument();
  });

  it('leaves validation to the server: an empty form is still submitted', async () => {
    const app = renderApp('/login', {
      server: loginServer({ status: 400, body: errorBody('VALIDATION_ERROR', 'email: Enter a valid email address.') }),
    });
    await screen.findByLabelText('Email');

    await app.user.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => {
      expect(app.server.count('POST', '/auth/login')).toBe(1);
    });
    expect(app.server.requests.find((r) => r.method === 'POST')?.body).toEqual({ email: '', password: '' });
  });
});

describe('successful login', () => {
  it('sends the credentials as typed, signs in, loads the count and goes to next (replace)', async () => {
    const app = renderApp('/login?next=%2Forders%3Fpage%3D2', { server: loginServer() });

    // Browsers (and jsdom) strip surrounding spaces from type="email" values themselves.
    await fillAndSubmit(app, 'Alice@ShopLite.Test', ' spaced pass ');

    await waitFor(() => {
      expect(app.location()).toBe('/orders?page=2');
    });
    expect(app.server.requests.find((r) => r.path.endsWith('/auth/login'))?.body).toEqual({
      email: 'Alice@ShopLite.Test',
      password: ' spaced pass ',
    });
    expect(app.navigations).toEqual([{ action: 'REPLACE', pathname: '/orders', search: '?page=2' }]);
    expect(await within(banner()).findByText('Signed in as Alice')).toBeInTheDocument();
    expect(await within(banner()).findByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Order history' })).toBeInTheDocument();
  });

  it('goes to the catalogue without next', async () => {
    const app = renderApp('/login', { server: loginServer() });

    await fillAndSubmit(app);

    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
  });

  it.each([
    '//evil.com',
    'https://evil.com/',
    '/%5Cevil.com'.replace('%5C', '\\'),
    '/.//evil.com',
    'javascript:alert(1)',
    '/login',
    '/register?next=/cart',
  ])('an unsafe or looping next (%j) goes to the catalogue', async (next) => {
    const app = renderApp(`/login?next=${encodeURIComponent(next)}`, { server: loginServer() });

    await fillAndSubmit(app);

    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Products' })).toBeInTheDocument();
  });

  it('Back after login returns to the page before the login page', async () => {
    const app = renderApp('/', { server: loginServer() });
    await within(banner()).findByRole('link', { name: 'Log in' });
    await app.user.click(within(banner()).getByRole('link', { name: 'Log in' }));

    await fillAndSubmit(app);
    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    expect(app.navigations.map((n) => n.action)).toEqual(['PUSH', 'REPLACE']);
  });

  it('after an expired session, logging in returns to the intended page with a fresh count', async () => {
    const server = createFakeServer();
    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
    server.on('GET', '/cart', UNAUTHENTICATED);
    server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    const app = renderApp('/orders?page=2', { server });
    await waitFor(() => {
      expect(app.location()).toBe('/login?next=%2Forders%3Fpage%3D2');
    });

    server.on('GET', '/cart', { status: 200, body: cartWith(6) });
    await fillAndSubmit(app);

    await waitFor(() => {
      expect(app.location()).toBe('/orders?page=2');
    });
    expect(await within(banner()).findByRole('link', { name: 'Cart, 6 items' })).toBeInTheDocument();
  });

  it('does not show a count from before the login while the new one loads', async () => {
    const server = loginServer();
    const cart = server.defer('GET', '/cart');
    const app = renderApp('/login', { server });

    await fillAndSubmit(app);
    await cart.received;
    expect(within(banner()).getByRole('link', { name: 'Cart' })).toHaveTextContent(/^Cart$/);

    cart.respond({ status: 200, body: cartWith(2) });
    expect(await within(banner()).findByRole('link', { name: 'Cart, 2 items' })).toBeInTheDocument();
  });
});

describe('failed login', () => {
  it('401 stays on the login page with the generic message, keeps the email and clears the password', async () => {
    const app = renderApp('/login?next=%2Fcart', { server: loginServer(INVALID) });

    await fillAndSubmit(app);

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    expect(app.location()).toBe('/login?next=%2Fcart');
    expect(app.navigations).toEqual([]);
    expect(screen.getByLabelText('Email')).toHaveValue(ALICE.email);
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(within(banner()).getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it('a 401 does not mark a single field invalid (it does not say which one was wrong)', async () => {
    const app = renderApp('/login', { server: loginServer(INVALID) });

    await fillAndSubmit(app);
    await screen.findByRole('alert');

    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Password')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('a validation error is attached to its field and announced', async () => {
    const app = renderApp('/login', {
      server: loginServer({ status: 400, body: errorBody('VALIDATION_ERROR', 'email: Enter a valid email address.') }),
    });

    await fillAndSubmit(app, 'not-an-email');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Enter a valid email address.');
    expect(alert).not.toHaveTextContent('email:');
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription('Enter a valid email address.');
    expect(screen.getByLabelText('Password')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('a later successful login clears the error', async () => {
    const app = renderApp('/login', { server: loginServer(INVALID) });
    await fillAndSubmit(app);
    await screen.findByRole('alert');

    app.server.on('POST', '/auth/login', { status: 200, body: { customer: ALICE } });
    await app.user.type(screen.getByLabelText('Password'), PASSWORD);
    await app.user.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['500', { status: 500, body: errorBody('INTERNAL_ERROR', 'scrypt failed at /srv/auth.ts') }, GENERIC_ERROR_MESSAGE],
    ['network failure', () => Promise.reject(new TypeError('Failed to fetch')), NETWORK_ERROR_MESSAGE],
  ])('%s shows a safe message and stays on the page', async (_label, response, message) => {
    const server = createFakeServer();
    server.on('POST', '/auth/login', response);
    const app = renderApp('/login', { server });

    await fillAndSubmit(app);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(document.body.textContent).not.toMatch(/scrypt|srv/);
    expect(app.location()).toBe('/login');
  });

  it('the button is disabled while the request is pending: one request only', async () => {
    const server = loginServer();
    const login = server.defer('POST', '/auth/login');
    const app = renderApp('/login', { server });

    await fillAndSubmit(app);
    await login.received;
    const button = screen.getByRole('button', { name: 'Log in' });
    expect(button).toBeDisabled();
    await app.user.click(button);

    login.respond(INVALID);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(server.count('POST', '/auth/login')).toBe(1);
    expect(screen.getByRole('button', { name: 'Log in' })).toBeEnabled();
  });
});

describe('already signed in', () => {
  function signedIn(): FakeServer {
    const server = createFakeServer();
    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
    return server;
  }

  it.each([
    ['/login?next=%2Forders', '/orders'],
    ['/login', '/'],
    ['/login?next=%2F%2Fevil.com', '/'],
    ['/login?next=%2Flogin', '/'],
  ])('%s redirects to %s with replace, without showing the form', async (url, target) => {
    const app = renderApp(url, { server: signedIn() });

    await waitFor(() => {
      expect(app.location()).toBe(target);
    });
    expect(app.navigations).toEqual([expect.objectContaining({ action: 'REPLACE', pathname: target })]);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('shows a loading state, not the form, while the session check is pending', async () => {
    const server = createFakeServer();
    const me = server.defer('GET', '/auth/me');
    renderApp('/login', { server });
    await me.received;

    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();

    me.respond(UNAUTHENTICATED);
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });
});

describe('links', () => {
  it('the register link keeps a safe next', async () => {
    renderApp('/login?next=%2Fcheckout');

    expect(await screen.findByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/register?next=%2Fcheckout',
    );
  });

  it('the register link drops an unsafe next', async () => {
    renderApp('/login?next=%2F%2Fevil.com');

    expect(await screen.findByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/register');
  });
});

describe('robustness', () => {
  it('a login response after leaving the page still signs in, without navigating back', async () => {
    const server = loginServer();
    const login = server.defer('POST', '/auth/login');
    const app = renderApp('/login', { server });

    await fillAndSubmit(app);
    await login.received;
    await app.user.click(within(banner()).getByRole('link', { name: 'Catalogue' }));
    login.respond({ status: 200, body: { customer: ALICE } });

    expect(await within(banner()).findByText('Signed in as Alice')).toBeInTheDocument();
    await settle();
    expect(app.location()).toBe('/');
  });
});
