import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers/test-app.ts';

let t: TestApp;

beforeEach(() => {
  t = createTestApp();
});

afterEach(() => {
  t.close();
});

const createApp = () => t.app;

describe('GET /api/v1/health', () => {
  it('returns status ok', async () => {
    const res = await request(createApp()).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('requires no authentication and ignores an invalid session cookie', async () => {
    const res = await request(createApp()).get('/api/v1/health').set('Cookie', 'shoplite_session=bogus');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('does not expose the X-Powered-By header', async () => {
    const res = await request(createApp()).get('/api/v1/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('unregistered routes', () => {
  it.each(['/', '/api/v1', '/api/v1/unknown', '/api/v2/health', '/admin'])(
    'returns the standard 404 error for %s',
    async (path) => {
      const res = await request(createApp()).get(path);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: 'Resource not found.' },
      });
    },
  );
});

describe('malformed request bodies', () => {
  it('returns 400 VALIDATION_ERROR without internal details', async () => {
    const res = await request(createApp())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON.' },
    });
    expect(res.text).not.toMatch(/at\s|node_modules|\/Users\//);
  });
});
