import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GENERIC_ERROR_MESSAGE } from '../../src/api/client.ts';
import type { Customer } from '../../src/api/types.ts';
import { ALICE, cartWith, createFakeServer, errorBody, type FakeHandler, type FakeResponse, type FakeServer } from '../helpers/fake-server.ts';
import { renderApp, type RenderedApp } from '../helpers/render-app.tsx';

/** Registration page (Build Specification §3.1, §3.6.2, §3.6.3). */

const PASSWORD = 'new-pa55word-for-tests';
const CAROL: Customer = { id: 7, email: 'carol@example.test', firstName: 'Carol', lastName: 'Cole' };

const banner = () => screen.getByRole('banner');

let consoleSpies: MockInstance[];

beforeEach(() => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
});

afterEach(() => {
  for (const spy of consoleSpies) {
    expect(JSON.stringify(spy.mock.calls)).not.toContain(PASSWORD);
    spy.mockRestore();
  }
});

function registerServer(response: FakeResponse | FakeHandler = { status: 201, body: { customer: CAROL } }): FakeServer {
  const server = createFakeServer();
  server.on('POST', '/auth/register', response);
  server.on('GET', '/cart', { status: 200, body: cartWith(0) });
  return server;
}

async function fillAndSubmit(app: RenderedApp, overrides: Partial<Record<string, string>> = {}): Promise<void> {
  const values = { 'First name': 'Carol', 'Last name': 'Cole', Email: CAROL.email, Password: PASSWORD, ...overrides };
  for (const [label, value] of Object.entries(values)) {
    const input = await screen.findByLabelText(label);
    if (value !== '') {
      await app.user.type(input, value);
    }
  }
  await app.user.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('registration form', () => {
  it.each([
    ['First name', 'text', 'given-name'],
    ['Last name', 'text', 'family-name'],
    ['Email', 'email', 'email'],
    ['Password', 'password', 'new-password'],
  ])('%s is labelled and required, type %s, autocomplete %s', async (label, type, autocomplete) => {
    renderApp('/register');

    const input = await screen.findByLabelText(label);
    expect(input).toHaveAttribute('type', type);
    expect(input).toHaveAttribute('autocomplete', autocomplete);
    expect(input).toBeRequired();
  });

  it('has no client-side copy of the server rules (no length limits or patterns)', async () => {
    renderApp('/register');

    for (const label of ['First name', 'Last name', 'Email', 'Password']) {
      const input = await screen.findByLabelText(label);
      expect(input).not.toHaveAttribute('maxlength');
      expect(input).not.toHaveAttribute('minlength');
      expect(input).not.toHaveAttribute('pattern');
    }
  });
});

describe('successful registration', () => {
  it('sends the fields as typed, signs in, loads the count and goes to next (replace)', async () => {
    const app = renderApp('/register?next=%2Fcart', { server: registerServer() });

    await fillAndSubmit(app);

    await waitFor(() => {
      expect(app.location()).toBe('/cart');
    });
    expect(app.server.requests.find((r) => r.path.endsWith('/auth/register'))?.body).toEqual({
      firstName: 'Carol',
      lastName: 'Cole',
      email: CAROL.email,
      password: PASSWORD,
    });
    expect(app.navigations).toEqual([{ action: 'REPLACE', pathname: '/cart', search: '' }]);
    expect(await within(banner()).findByText('Signed in as Carol')).toBeInTheDocument();
    expect(await within(banner()).findByRole('link', { name: 'Cart, 0 items' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Shopping cart' })).toBeInTheDocument();
  });

  it('sends names and the password exactly as typed: trimming is the server’s job', async () => {
    const app = renderApp('/register', { server: registerServer() });

    await fillAndSubmit(app, { 'First name': ' Carol ', 'Last name': ' Cole', Password: ' spaced pass ' });

    await waitFor(() => {
      expect(app.server.count('POST', '/auth/register')).toBe(1);
    });
    expect(app.server.requests.find((r) => r.path.endsWith('/auth/register'))?.body).toMatchObject({
      firstName: ' Carol ',
      lastName: ' Cole',
      password: ' spaced pass ',
    });
  });

  it.each([['//evil.com'], ['/\\evil.com'], ['/register'], ['https://evil.com']])(
    'an unsafe or looping next (%j) goes to the catalogue',
    async (next) => {
      const app = renderApp(`/register?next=${encodeURIComponent(next)}`, { server: registerServer() });

      await fillAndSubmit(app);

      await waitFor(() => {
        expect(app.location()).toBe('/');
      });
    },
  );
});

describe('failed registration', () => {
  it.each([
    ['firstName: First name is required.', 'First name', 'First name is required.'],
    ['lastName: Last name must be at most 50 characters.', 'Last name', 'Last name must be at most 50 characters.'],
    ['email: Enter a valid email address.', 'Email', 'Enter a valid email address.'],
    ['password: Password must be at least 8 characters.', 'Password', 'Password must be at least 8 characters.'],
  ])('"%s" is attached to %s and announced', async (message, label, text) => {
    const app = renderApp('/register', {
      server: registerServer({ status: 400, body: errorBody('VALIDATION_ERROR', message) }),
    });

    await fillAndSubmit(app);

    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    const input = screen.getByLabelText(label);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(text);
    for (const other of ['First name', 'Last name', 'Email', 'Password'].filter((l) => l !== label)) {
      expect(screen.getByLabelText(other)).not.toHaveAttribute('aria-invalid', 'true');
    }
    expect(app.location()).toBe('/register');
  });

  it('keeps every value after a validation error', async () => {
    const app = renderApp('/register', {
      server: registerServer({ status: 400, body: errorBody('VALIDATION_ERROR', 'lastName: Last name is required.') }),
    });

    await fillAndSubmit(app, { 'Last name': '' });
    await screen.findByRole('alert');

    expect(screen.getByLabelText('First name')).toHaveValue('Carol');
    expect(screen.getByLabelText('Email')).toHaveValue(CAROL.email);
    expect(screen.getByLabelText('Password')).toHaveValue(PASSWORD);
  });

  it('a duplicate email is attached to the email field, with a link to log in', async () => {
    const app = renderApp('/register?next=%2Fcart', {
      server: registerServer({
        status: 409,
        body: errorBody('EMAIL_ALREADY_REGISTERED', 'An account with this email address already exists.'),
      }),
    });

    await fillAndSubmit(app, { Email: ALICE.email });

    expect(await screen.findByRole('alert')).toHaveTextContent('An account with this email address already exists.');
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('An account with this email address already exists.');
    expect(screen.getByRole('link', { name: 'Log in instead' })).toHaveAttribute('href', '/login?next=%2Fcart');
    expect(within(banner()).getByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });

  it('a validation error for a field the form does not have stays at form level', async () => {
    const app = renderApp('/register', {
      server: registerServer({ status: 400, body: errorBody('VALIDATION_ERROR', 'Request body: Invalid input') }),
    });

    await fillAndSubmit(app);

    expect(await screen.findByRole('alert')).toHaveTextContent('Request body: Invalid input');
    for (const label of ['First name', 'Last name', 'Email', 'Password']) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute('aria-invalid', 'true');
    }
  });

  it('a 500 shows the generic message without server details', async () => {
    const app = renderApp('/register', {
      server: registerServer({ status: 500, body: errorBody('INTERNAL_ERROR', 'UNIQUE constraint failed: customers.email') }),
    });

    await fillAndSubmit(app);

    expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(document.body.textContent).not.toMatch(/UNIQUE|constraint/);
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it('the button is disabled while the request is pending: one request only', async () => {
    const server = registerServer();
    const register = server.defer('POST', '/auth/register');
    const app = renderApp('/register', { server });

    await fillAndSubmit(app);
    await register.received;
    const button = screen.getByRole('button', { name: 'Create account' });
    expect(button).toBeDisabled();
    await app.user.click(button);

    register.respond({ status: 201, body: { customer: CAROL } });
    await waitFor(() => {
      expect(app.location()).toBe('/');
    });
    expect(server.count('POST', '/auth/register')).toBe(1);
  });
});

describe('already signed in', () => {
  it.each([
    ['/register?next=%2Forders%2F7', '/orders/7'],
    ['/register', '/'],
    ['/register?next=%2F%2Fevil.com', '/'],
  ])('%s redirects to %s with replace, without showing the form', async (url, target) => {
    const server = createFakeServer();
    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
    const app = renderApp(url, { server });

    await waitFor(() => {
      expect(app.location()).toBe(target);
    });
    expect(app.navigations).toEqual([expect.objectContaining({ action: 'REPLACE', pathname: target })]);
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
  });
});

describe('links', () => {
  it('the login link keeps a safe next', async () => {
    renderApp('/register?next=%2Forders');

    expect(await screen.findByRole('link', { name: 'Log in instead' })).toHaveAttribute('href', '/login?next=%2Forders');
  });
});
