import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SEED_CUSTOMER_A_ID } from '../../db/seed/seed-data.ts';
import { bodyOf, createTestApp, errorCode, type TestApp } from '../helpers/test-app.ts';
import { scalar } from '../helpers/test-db.ts';

const PASSWORD = 'correct-horse-1';
const NEW_CUSTOMER = { firstName: 'Carol', lastName: 'Cole', email: 'carol@example.test', password: PASSWORD };

let t: TestApp;

beforeEach(() => {
  t = createTestApp();
});

afterEach(() => {
  t.close();
});

function sessionCookie(res: request.Response): string {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = header?.find((c) => c.startsWith('shoplite_session='));
  if (cookie === undefined) {
    throw new Error('No session cookie set');
  }
  return cookie;
}

const cookieValue = (setCookie: string): string => setCookie.split(';')[0] ?? '';

async function register(body: object = NEW_CUSTOMER): Promise<request.Response> {
  return request(t.app).post('/api/v1/auth/register').send(body);
}

describe('POST /api/v1/auth/register', () => {
  it('creates the customer, starts a session and returns the public customer', async () => {
    const res = await register();

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      customer: { id: 3, email: 'carol@example.test', firstName: 'Carol', lastName: 'Cole' },
    });
    expect(scalar(db(), 'SELECT count(*) FROM sessions WHERE customer_id = 3')).toBe(1);
  });

  it('sets an HTTP-only, SameSite=Lax, Path=/ session cookie without Max-Age, Expires or Secure', async () => {
    const cookie = sessionCookie(await register());

    expect(cookie).toMatch(/^shoplite_session=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Lax/);
    expect(cookie).toMatch(/; Path=\//);
    expect(cookie).not.toMatch(/Max-Age|Expires|Secure/i);
  });

  it('marks the cookie Secure when configured', async () => {
    t.close();
    t = createTestApp({ cookieSecure: true });

    expect(sessionCookie(await register())).toMatch(/; Secure/);
  });

  it('stores an scrypt hash, never the password', async () => {
    await register();

    const stored = scalar(db(), 'SELECT password_hash FROM customers WHERE id = 3');
    expect(stored).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(stored).not.toContain(PASSWORD);
  });

  it('trims the email and stores it as entered; uniqueness uses the lowercase form', async () => {
    const res = await register({ ...NEW_CUSTOMER, email: '  Carol@Example.TEST ' });

    expect(bodyOf<{ customer: { email: string } }>(res).customer.email).toBe('Carol@Example.TEST');
    expect(scalar(db(), 'SELECT email_normalized FROM customers WHERE id = 3')).toBe('carol@example.test');
  });

  it.each(['alice@shoplite.test', 'ALICE@shoplite.test', ' Alice@Shoplite.Test '])(
    'rejects an existing email case-insensitively (%j)',
    async (email) => {
      const res = await register({ ...NEW_CUSTOMER, email });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: { code: 'EMAIL_ALREADY_REGISTERED', message: expect.any(String) as string },
      });
      expect(scalar(db(), 'SELECT count(*) FROM customers')).toBe(2);
    },
  );

  it('accepts boundary values', async () => {
    const local = 'a'.repeat(64);
    const email = `${local}@${'b'.repeat(254 - local.length - 1 - 5)}.test`;
    expect(email).toHaveLength(254);

    const res = await register({ firstName: 'F'.repeat(50), lastName: 'L', email, password: '12345678' });

    expect(res.status).toBe(201);
  });

  it('uses the password exactly as sent (no trimming)', async () => {
    await register({ ...NEW_CUSTOMER, password: '  spaced  ' });

    const exact = await request(t.app).post('/api/v1/auth/login').send({ email: NEW_CUSTOMER.email, password: '  spaced  ' });
    const trimmed = await request(t.app).post('/api/v1/auth/login').send({ email: NEW_CUSTOMER.email, password: 'spaced' });
    expect(exact.status).toBe(200);
    expect(trimmed.status).toBe(401);
  });

  it.each([
    ['missing firstName', { lastName: 'Cole', email: 'c@example.test', password: PASSWORD }],
    ['empty firstName', { ...NEW_CUSTOMER, firstName: '   ' }],
    ['firstName over 50', { ...NEW_CUSTOMER, firstName: 'F'.repeat(51) }],
    ['empty lastName', { ...NEW_CUSTOMER, lastName: '' }],
    ['lastName over 50', { ...NEW_CUSTOMER, lastName: 'L'.repeat(51) }],
    ['invalid email', { ...NEW_CUSTOMER, email: 'not-an-email' }],
    ['email over 254', { ...NEW_CUSTOMER, email: `${'a'.repeat(64)}@${'b'.repeat(186)}.test` }],
    ['password of 7 characters', { ...NEW_CUSTOMER, password: '1234567' }],
    ['non-string password', { ...NEW_CUSTOMER, password: 12345678 }],
    ['unknown field', { ...NEW_CUSTOMER, isAdmin: true }],
    ['array body', [NEW_CUSTOMER]],
  ])('rejects %s with 400 VALIDATION_ERROR', async (_label, body) => {
    const res = await request(t.app).post('/api/v1/auth/register').send(body);

    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
    expect(scalar(db(), 'SELECT count(*) FROM customers')).toBe(2);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it.each([
    [{ lastName: 'Cole', email: 'c@example.test', password: PASSWORD }, 'firstName: First name is required.'],
    [{ ...NEW_CUSTOMER, firstName: '   ' }, 'firstName: First name is required.'],
    [{ ...NEW_CUSTOMER, firstName: 'F'.repeat(51) }, 'firstName: First name must be at most 50 characters.'],
    [{ ...NEW_CUSTOMER, lastName: '' }, 'lastName: Last name is required.'],
    [{ ...NEW_CUSTOMER, lastName: 'L'.repeat(51) }, 'lastName: Last name must be at most 50 characters.'],
    [{ ...NEW_CUSTOMER, email: '' }, 'email: Enter a valid email address.'],
    [{ ...NEW_CUSTOMER, email: 'not-an-email' }, 'email: Enter a valid email address.'],
    [{ ...NEW_CUSTOMER, email: `${'a'.repeat(64)}@${'b'.repeat(186)}.test` }, 'email: Email must be at most 254 characters.'],
    [{ ...NEW_CUSTOMER, password: '1234567' }, 'password: Password must be at least 8 characters.'],
    [{ ...NEW_CUSTOMER, password: 12345678 }, 'password: Password must be at least 8 characters.'],
  ])('gives a readable message naming the field: %j', async (body, message) => {
    const res = await request(t.app).post('/api/v1/auth/register').send(body);

    expect(res.status).toBe(400);
    expect(bodyOf(res)).toEqual({ error: { code: 'VALIDATION_ERROR', message } });
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
  });

  it('rejects a missing body with 400', async () => {
    const res = await request(t.app).post('/api/v1/auth/register');

    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
  });

  it('replaces a session the request already carries', async () => {
    const existing = t.cookieFor(SEED_CUSTOMER_A_ID);

    const res = await request(t.app).post('/api/v1/auth/register').set('Cookie', existing).send(NEW_CUSTOMER);

    expect(res.status).toBe(201);
    expect(scalar(db(), 'SELECT count(*) FROM sessions WHERE customer_id = ?', SEED_CUSTOMER_A_ID)).toBe(0);
    expect((await me(existing)).status).toBe(401);
  });
});

describe('POST /api/v1/auth/login', () => {
  beforeEach(async () => {
    await register();
  });

  it('logs in and returns the customer with a new session cookie', async () => {
    const res = await request(t.app).post('/api/v1/auth/login').send({ email: NEW_CUSTOMER.email, password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ customer: { id: 3, email: 'carol@example.test', firstName: 'Carol', lastName: 'Cole' } });
    const cookie = cookieValue(sessionCookie(res));
    expect(bodyOf<{ customer: { id: number } }>(await me(cookie)).customer.id).toBe(3);
  });

  it('matches the email case-insensitively and ignores surrounding spaces', async () => {
    const res = await request(t.app).post('/api/v1/auth/login').send({ email: ' CAROL@example.test ', password: PASSWORD });

    expect(res.status).toBe(200);
  });

  it('returns the same 401 for a wrong password and an unknown email', async () => {
    const wrongPassword = await request(t.app).post('/api/v1/auth/login').send({ email: NEW_CUSTOMER.email, password: 'wrong-password' });
    const unknownEmail = await request(t.app).post('/api/v1/auth/login').send({ email: 'nobody@example.test', password: PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual({ error: { code: 'UNAUTHENTICATED', message: 'Invalid email or password.' } });
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(wrongPassword.headers['set-cookie']).toBeUndefined();
  });

  it.each([
    ['missing password', { email: NEW_CUSTOMER.email }],
    ['empty password', { email: NEW_CUSTOMER.email, password: '' }],
    ['invalid email', { email: 'carol', password: PASSWORD }],
    ['unknown field', { email: NEW_CUSTOMER.email, password: PASSWORD, remember: true }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await request(t.app).post('/api/v1/auth/login').send(body);

    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
  });

  it.each([
    [{ email: NEW_CUSTOMER.email }, 'password: Password is required.'],
    [{ email: NEW_CUSTOMER.email, password: '' }, 'password: Password is required.'],
    [{ email: 'carol', password: PASSWORD }, 'email: Enter a valid email address.'],
    [{ password: PASSWORD }, 'email: Enter a valid email address.'],
  ])('gives a readable message naming the field: %j', async (body, message) => {
    const res = await request(t.app).post('/api/v1/auth/login').send(body);

    expect(res.status).toBe(400);
    expect(bodyOf(res)).toEqual({ error: { code: 'VALIDATION_ERROR', message } });
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
  });

  it('returns 400 VALIDATION_ERROR for malformed JSON without internal details', async () => {
    const res = await request(t.app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON.' } });
    expect(res.text).not.toMatch(/at\s|node_modules|\/Users\//);
  });

  it('replaces an existing session on success and keeps it on failure', async () => {
    const existing = t.cookieFor(SEED_CUSTOMER_A_ID);

    const failed = await request(t.app).post('/api/v1/auth/login').set('Cookie', existing).send({ email: NEW_CUSTOMER.email, password: 'nope-nope' });
    expect(failed.status).toBe(401);
    expect((await me(existing)).status).toBe(200);

    const ok = await request(t.app).post('/api/v1/auth/login').set('Cookie', existing).send({ email: NEW_CUSTOMER.email, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect((await me(existing)).status).toBe(401);
  });

  it('never logs passwords', async () => {
    await request(t.app).post('/api/v1/auth/login').send({ email: NEW_CUSTOMER.email, password: 'wrong-password' });

    expect(t.logger.text()).not.toContain(PASSWORD);
    expect(t.logger.text()).not.toContain('wrong-password');
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('deletes the server-side session, clears the cookie and returns 204', async () => {
    const cookie = t.cookieFor(SEED_CUSTOMER_A_ID);

    const res = await request(t.app).post('/api/v1/auth/logout').set('Cookie', cookie);

    expect(res.status).toBe(204);
    expect(sessionCookie(res)).toMatch(/^shoplite_session=;.*Expires=Thu, 01 Jan 1970/);
    expect(scalar(db(), 'SELECT count(*) FROM sessions')).toBe(0);
    expect((await me(cookie)).status).toBe(401);
  });

  it('returns 401 without a session', async () => {
    const res = await request(t.app).post('/api/v1/auth/logout');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' } });
  });

  it('checks authentication before the body (malformed JSON still gets 401)', async () => {
    const res = await request(t.app).post('/api/v1/auth/logout').set('Content-Type', 'application/json').send('{"broken":');

    expect(res.status).toBe(401);
  });
});

describe('GET /api/v1/auth/me', () => {
  it('returns the current customer', async () => {
    const res = await me(t.cookieFor(SEED_CUSTOMER_A_ID));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ customer: { id: 1, email: 'alice@shoplite.test', firstName: 'Alice', lastName: 'Anders' } });
  });

  it('returns 401 without a cookie', async () => {
    expect((await me('')).status).toBe(401);
  });

  it('returns 401 for an unknown token and clears the cookie', async () => {
    const res = await me('shoplite_session=not-a-real-token');

    expect(res.status).toBe(401);
    expect(sessionCookie(res)).toMatch(/^shoplite_session=;/);
  });

  it('expires after 30 idle minutes (injected clock)', async () => {
    const cookie = t.cookieFor(SEED_CUSTOMER_A_ID);
    t.clock.advanceMs(29 * 60_000);
    expect((await me(cookie)).status).toBe(200);

    t.clock.advanceMs(30 * 60_000);
    expect((await me(cookie)).status).toBe(401);
  });
});

function db() {
  return t.db;
}

async function me(cookie: string): Promise<request.Response> {
  const req = request(t.app).get('/api/v1/auth/me');
  return cookie === '' ? req : req.set('Cookie', cookie);
}
